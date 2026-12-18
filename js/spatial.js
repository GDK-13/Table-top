// spatial.js — sons de token: distância, paredes, portas e direção; o mestre envia só o resultado
import { App, uid, dist, segSegIntersect } from './util.js';
import { ISO_LEVELS } from './walls.js';

const PAN_MAX = 0.55; // pan estéreo limitado a ±0,55 (som a leste/oeste não sai quase só de um lado — cansa o ouvido)
// 3D (HRTF): comprime o ângulo lateral. Com a posição crua (seno/cosseno) um som a 90° sai ~4× mais alto num ouvido
// que no outro; aqui ele fica "à frente e um pouco de lado" (≈45°), ainda com direção clara mas sem desequilibrar.
const hrtfX = (dir) => Math.sin(dir || 0) * 0.65;
const hrtfZ = (dir) => -(Math.cos(dir || 0) + 0.6);

const DB_FLOOR = -45;

export class Spatial {
  constructor(isHost) {
    this.isHost = isHost;
    this.active = new Map();     // instId -> {id, tokenId, hash, vol, range, loop, spatial, throughWalls, pos}
    this._lastCalc = 0;
    this._dirty = true;
    this.master = 1;             // volume geral dos sons de token (0–1; salvo na campanha)
    this._breakP = false; this._silencedP = false; // pausa do intervalo / "silenciar tudo" do painel
    this.lastAudit = new Map();  // instId -> Map(connId -> {vol, cutoff, dir, audible})  (painel de audibilidade)
    // cliente
    this.client = new Map();     // instId -> {nodes...}
    this._pend = new Map();      // instId -> {cancel, last}  (construções assíncronas em andamento)
    this._wanted = new Map();    // instId -> últimos parâmetros do mestre (religa após mudo/troca de modo)
    this._done = new Set();      // sons de uma vez que já terminaram aqui
    this.settings = { mode: matchMedia('(pointer: coarse)').matches ? 'stereo' : 'hrtf', volume: 0.9, muted: false, indicator: false };
    if (isHost) setInterval(() => this.recalcAll(), 260);
  }

  scene() { return App.state.isHost ? App.state.scene() : null; }
  cell() { return this.scene()?.grid.size || 100; }

  // ================= MESTRE =================
  play(token, soundIdx, opts = {}) {
    const s = token.sounds?.[soundIdx];
    if (!s || !s.hash) return null;
    const inst = { id: uid('snd'), tokenId: token.id, hash: s.hash, vol: s.volume ?? 1, range: s.range ?? 12, loop: !!s.loop, spatial: s.spatial !== false, throughWalls: !!s.throughWalls, pos: { x: token.x, y: token.y },
      slot: soundIdx, autoKey: opts.autoKey || null, autoSig: opts.autoSig || null, repeat: s.repeat || null };
    this.active.set(inst.id, inst);
    this._dirty = true;
    this.gmLocalPlay(inst);
    this.recalcAll(true);
    if (this._gmListening) this._buildGmListen([inst]);
    if (!inst.loop) { inst._timeout = setTimeout(() => this.stop(inst.id, 'end'), 60000); this._scheduleEnd(inst); } // reserva de 60 s até saber a duração real
    return inst;
  }

  // ---------- áudio local do mestre (sem espacialização; ou a mistura do jogador no modo Ver como…) ----------
  async gmLocalPlay(inst) {
    if (this._gmListening) return; // no modo Ver como… a mistura é a do jogador
    try {
      const ctx = await App.audio.ensureCtx();
      const rec = await App.storage.getAsset(inst.hash); if (!rec) return;
      const buf = await ctx.decodeAudioData(await rec.blob.arrayBuffer());
      if (!this.active.has(inst.id) || this._gmListening) return; // parado (ou trocou de modo) enquanto decodificava
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = inst.loop;
      const gain = ctx.createGain(); gain.gain.value = this._paused ? 0 : this._gmBase(inst);
      src.connect(gain); gain.connect(ctx.destination);
      src.start();
      this._gmLocal = this._gmLocal || new Map();
      this._gmLocal.set(inst.id, { src, gain, base: this._gmBase(inst) });
      src.onended = () => this._gmLocal?.delete(inst.id);
    } catch (e) {}
  }
  gmLocalStop(instId) {
    const c = this._gmLocal?.get(instId);
    if (c) { try { c.gain.gain.setTargetAtTime(0.0001, App.audio.ctx.currentTime, 0.1); c.src.stop(App.audio.ctx.currentTime + 0.4); } catch (e) {} this._gmLocal.delete(instId); }
  }
  // modo Ver como…: mestre ouve a mistura espacial daquele jogador
  setGmListen(target) {
    for (const id of [...(this._gmLocal?.keys() || [])]) this.gmLocalStop(id);
    for (const id of [...(this._gmListen?.keys() || [])]) this._stopGmListen(id);
    this._gmListen = new Map();
    this._gmDone = new Set();
    this._gmListening = !!target && this.isHost;
    this._gmListenAs = target ? (target === 'group' ? null : App.state.part(target)) : null;
    if (!this._gmListening) { // saiu do modo: volta a ouvir os sons ativos sem espacialização
      if (this.isHost) for (const [, inst] of this.active) this.gmLocalPlay(inst);
      return;
    }
    this.recalcAll(true);
    this._buildGmListen();
  }
  _stopGmListen(id) {
    const c = this._gmListen?.get(id);
    if (c) { try { c.gain.gain.value = 0; c.src.stop(); } catch (e) {} this._gmListen.delete(id); }
  }
  async _buildGmListen(insts) {
    const part = this._gmListenAs;
    try {
      const ctx = await App.audio.ensureCtx();
      const list = insts ? insts.map(i => [i.id, i]) : [...this.active];
      for (const [id, inst] of list) {
        if (this._gmListen.has(id)) continue;
        const r = part ? this.computeFor(part, inst) : { audible: true, vol: Math.min(1, inst.vol * this.master), cutoff: 18000, dir: 0 };
        if (!r?.audible) continue;
        const rec = await App.storage.getAsset(inst.hash); if (!rec) continue;
        const buf = await ctx.decodeAudioData(await rec.blob.arrayBuffer());
        if (!this._gmListening || !this.active.has(id) || this._gmListen.has(id)) continue; // parou/mudou enquanto decodificava
        const src = ctx.createBufferSource(); src.buffer = buf; src.loop = inst.loop;
        const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = r.cutoff || 18000;
        const gain = ctx.createGain(); gain.gain.value = Math.max(0.001, r.vol * 0.8);
        const pan = ctx.createStereoPanner(); pan.pan.value = Math.sin(r.dir || 0) * PAN_MAX;
        src.connect(filter); filter.connect(gain); gain.connect(pan); pan.connect(ctx.destination);
        src.start();
        src.onended = () => { if (this._gmListen.get(id)?.src === src) { this._gmListen.delete(id); if (!inst.loop) this._gmDone.add(id); } };
        this._gmListen.set(id, { src, gain, filter, pan });
      }
    } catch (e) {}
  }
  // Ver como…: acompanha o movimento (volume, abafamento e direção)
  _updateGmListen() {
    if (!this._gmListening || !this._gmListen) return;
    const part = this._gmListenAs;
    for (const [id, inst] of this.active) {
      const r = this._paused ? { audible: false } : part ? this.computeFor(part, inst) : { audible: true, vol: Math.min(1, inst.vol * this.master), cutoff: 18000, dir: 0 };
      const c = this._gmListen.get(id);
      if (!c) { if (r?.audible && !this._gmDone.has(id)) this._buildGmListen([inst]); continue; }
      c.gain.gain.value = r?.audible ? r.vol * 0.8 : 0; // inaudível: fica mudo, sem reiniciar o som depois
      if (r?.audible) { c.filter.frequency.value = r.cutoff || 18000; c.pan.pan.value = Math.sin(r.dir || 0) * PAN_MAX; }
    }
  }
  async _scheduleEnd(inst) { // som de uma vez: sai da lista quando termina (não toca de novo para quem chegar depois)
    try {
      this._dur = this._dur || new Map();
      let d = this._dur.get(inst.hash);
      if (d == null) {
        const ctx = await App.audio.ensureCtx();
        const rec = await App.storage.getAsset(inst.hash); if (!rec) return;
        const buf = await ctx.decodeAudioData(await rec.blob.arrayBuffer());
        d = buf.duration; this._dur.set(inst.hash, d);
      }
      if (this.active.has(inst.id)) { clearTimeout(inst._timeout); inst._timeout = setTimeout(() => this.stop(inst.id, 'end'), d * 1000 + 400); }
    } catch (e) {}
  }
  // why: 'manual' (padrão: o mestre parou), 'end' (terminou sozinho), 'auto' (a sincronização do emissor trocou/desligou)
  stop(instId, why = 'manual') {
    const inst = this.active.get(instId);
    if (!inst) return;
    this.active.delete(instId);
    clearTimeout(inst._timeout);
    if (inst.autoKey && why !== 'auto') this._autoAfterStop(inst, why);
    this.gmLocalStop(instId);
    this._stopGmListen(instId);
    for (const [connId, part] of App.state.participants) {
      if (part.role === 'gm') continue;
      App.net.send(connId, { k: 'sound.stop', id: instId });
    }
    this.lastAudit.delete(instId);
    App.ui?.refreshAudibility();
  }
  stopToken(tokenId) { for (const [id, i] of this.active) if (i.tokenId === tokenId) this.stop(id); }
  stopSlot(tokenId, slot) { for (const [id, i] of this.active) if (i.tokenId === tokenId && i.slot === slot) this.stop(id); }

  // ---------- emissores automáticos ----------
  // som com "automático" marcado (em qualquer token; o tipo Emissor de som é só o caso típico) toca sozinho:
  //   com loop → constante; sem loop → uma vez, ou repetindo a cada min–max s (sorteado) se "repetir" estiver preenchido.
  // O token ligado/desligado é token.emitOn (padrão ligado). Parar à mão um som automático o mantém parado até desligar/ligar o emissor.
  _autoKey(tok, i) { return tok.id + ':' + i; }
  _autoSig(s) { return [s.hash, !!s.loop, s.spatial !== false, !!s.throughWalls, s.repeat ? s.repeat.min + '-' + s.repeat.max : ''].join('|'); }
  autoSyncSoon() { if (!this.isHost) return; clearTimeout(this._autoSoon); this._autoSoon = setTimeout(() => this.autoSync(), 250); }
  autoSync() {
    if (!this.isHost || !App.net) return;
    const sc = this.scene(); if (!sc) return;
    const timers = (this._autoTimers ||= new Map()), done = (this._autoDone ||= new Map());
    const want = new Map();
    for (const tok of sc.tokens) {
      if (tok.emitOn === false) continue;
      (tok.sounds || []).forEach((s, i) => { if (s && s.auto && s.hash) want.set(this._autoKey(tok, i), { tok, i, sig: this._autoSig(s) }); });
    }
    // para o que saiu da lista (token apagado, emissor desligado, som removido) ou mudou de parâmetros (será recriado abaixo)
    for (const [id, inst] of [...this.active]) {
      if (!inst.autoKey) continue;
      const w = want.get(inst.autoKey);
      if (!w || w.sig !== inst.autoSig) { this.stop(id, 'auto'); continue; }
      // volume e alcance mudam ao vivo, sem reiniciar o som
      const s = w.tok.sounds[w.i]; inst.vol = s.volume ?? 1; inst.range = s.range ?? 12;
    }
    this._refreshGmGain();
    for (const [k, tm] of [...timers]) { const w = want.get(k); if (!w || w.sig !== tm.sig) { clearTimeout(tm.h); timers.delete(k); } }
    for (const [k, sig] of [...done]) { const w = want.get(k); if (!w || w.sig !== sig) done.delete(k); }
    const running = new Set([...this.active.values()].map(x => x.autoKey).filter(Boolean));
    for (const [key, w] of want) {
      if (running.has(key) || timers.has(key) || done.has(key)) continue;
      this.play(w.tok, w.i, { autoKey: key, autoSig: w.sig });
    }
  }
  _autoAfterStop(inst, why) {
    const timers = (this._autoTimers ||= new Map()), done = (this._autoDone ||= new Map());
    if (why === 'end' && inst.repeat && inst.repeat.min > 0) { // sorteia o intervalo até a próxima
      const mn = inst.repeat.min, mx = Math.max(mn, inst.repeat.max || mn);
      const delay = (mn + Math.random() * (mx - mn)) * 1000;
      clearTimeout(timers.get(inst.autoKey)?.h);
      timers.set(inst.autoKey, { sig: inst.autoSig, h: setTimeout(() => { timers.delete(inst.autoKey); this.autoSync(); }, delay) });
    } else done.set(inst.autoKey, inst.autoSig); // tocou até o fim (uma vez) ou foi parado à mão: não recomeça sozinho
  }
  stopAll() { for (const id of [...this.active.keys()]) this.stop(id); }
  onSceneChange() { // para tudo ao trocar a cena (inclusive o áudio local do mestre)
    for (const tm of this._autoTimers?.values() || []) clearTimeout(tm.h);
    this._autoTimers?.clear(); this._autoDone?.clear();
    for (const [connId, part] of App.state.participants) if (part.role !== 'gm') App.net.send(connId, { k: 'sound.stop', id: '*' });
    for (const [id, inst] of this.active) { clearTimeout(inst._timeout); this.gmLocalStop(id); this._stopGmListen(id); }
    this.active.clear();
    this.lastAudit.clear();
    App.ui?.refreshAudibility();
  }

  listenerOf(part) {
    const sc = this.scene(); if (!sc) return null;
    if (part.listenerToken) {
      const t = sc.tokens.find(x => x.id === part.listenerToken);
      if (t && App.state.ownsToken(part, t)) return t;
    }
    if (part.lastMoved) { // sem seleção: o último token que o jogador moveu
      const t = sc.tokens.find(x => x.id === part.lastMoved);
      if (t && App.state.ownsToken(part, t)) return t;
    }
    const own = sc.tokens.filter(t => App.state.ownsToken(part, t));
    return own[own.length - 1] || null;
  }

  openDoorPoints(sc) {
    const out = [];
    for (const w of sc.walls) {
      if ((w.kind === 'door' || (w.kind === 'secret' && w.revealed)) && w.state === 'open') {
        const mid = w.arc ? w.arc.m : // porta em arco: o meio da curva, não da corda
           { x: (w.pts[0].x + w.pts[1].x) / 2, y: (w.pts[0].y + w.pts[1].y) / 2 };
        out.push({ wall: w, p: mid });
      }
    }
    return out;
  }

  // caminho reto entre dois pontos: {dCells, db, cutoff, segsCrossed}
  pathEffect(sc, from, to, ignoreIso, excludeWalls = new Set()) {
    const cell = sc.grid.size;
    const dCells = dist(from.x, from.y, to.x, to.y) / cell;
    let db = 0, cutoff = Infinity;
    if (!ignoreIso) {
      for (const w of sc.walls) {
        if (excludeWalls.has(w.id)) continue;
        const iso = ISO_LEVELS[App.walls.isoOf(w)] || ISO_LEVELS.none;
        if (iso.db === 0 && iso.hz >= 20000) continue;
        for (const s of w.segs) {
          if (segSegIntersect(from, to, s.a, s.b, 1e-9)) {
            db += iso.db;
            cutoff = Math.min(cutoff, iso.hz);
            break; // cada parede conta uma vez
          }
        }
      }
    }
    return { dCells, db, cutoff };
  }

  computeFor(part, inst) {
    const sc = this.scene(); if (!sc) return null;
    if (part.role === 'spectator') { // espectador não tem token: ouve do ponto de cada token de jogador e fica com o som mais alto
      let best = null;
      for (const t of sc.tokens) {
        if (t.type === 'source' || !(t.owners || []).length) continue;
        const r = this._computeFrom(sc, t, inst);
        if (r && (!best || (r.audible && (!best.audible || r.volDb > best.volDb)))) best = r;
      }
      return best;
    }
    const listener = this.listenerOf(part);
    if (!listener) return null;
    return this._computeFrom(sc, listener, inst);
  }

  _computeFrom(sc, listener, inst) {
    const tk = sc.tokens.find(x => x.id === inst.tokenId); // o som segue o token
    if (tk) inst.pos = { x: tk.x, y: tk.y };
    const em = inst.pos;
    const range = inst.range;
    // 1) linha reta
    const direct = this.pathEffect(sc, { x: listener.x, y: listener.y }, em, inst.throughWalls);
    const dFactor = Math.max(0, 1 - direct.dCells / range);
    let volDb = 20 * Math.log10(Math.max(1e-4, dFactor * dFactor)) + direct.db;
    let cutoff = Math.min(3000 + 15000 * dFactor, direct.cutoff);
    let dirFrom = em;
    let best = { volDb, cutoff, dir: angleFrom(em, listener), dCells: direct.dCells };
    // 2) caminhos por portas abertas (até 2)
    if (!inst.throughWalls) {
      const doors = this.openDoorPoints(sc);
      const L = { x: listener.x, y: listener.y };
      for (let i = 0; i < doors.length; i++) {
        const cands = [[doors[i]]];
        for (let j = 0; j < doors.length; j++) if (j !== i) cands.push([doors[i], doors[j]]);
        for (const path of cands) {
          const pts = [L, ...path.map(d => d.p), em];
          let db = 0, cut = Infinity, dTot = 0;
          const exclude = new Set(path.map(d => d.wall.id));
          for (let k = 0; k < pts.length - 1; k++) {
            const seg = this.pathEffect(sc, pts[k], pts[k + 1], false, exclude);
            dTot += seg.dCells; db += seg.db; cut = Math.min(cut, seg.cutoff);
          }
          const f = Math.max(0, 1 - dTot / range);
          const vDb = 20 * Math.log10(Math.max(1e-4, f * f)) + db;
          if (vDb > best.volDb) best = { volDb: vDb, cutoff: Math.min(3000 + 15000 * f, cut), dir: angleFrom(path[0].p, listener), dCells: dTot };
        }
      }
    }
    if (best.volDb < DB_FLOOR || direct.dCells > range && best.dCells > range) return { audible: false, volDb: best.volDb };
    // opção da cena: a frente do ouvinte segue a rotação do token (padrão: topo do mapa)
    if (sc.soundFollowRotation && listener.rotation) best.dir = best.dir - (listener.rotation * Math.PI / 180);
    // volume do som (campo "vol%") e volume geral dos sons de token valem também para quem ouve pela rede
    const vol = Math.min(1, Math.pow(10, best.volDb / 20) * Math.max(0, inst.vol ?? 1) * this.master);
    return { audible: vol > 0.004, vol, cutoff: Math.max(200, best.cutoff), dir: best.dir, volDb: best.volDb };
  }

  recalcAll(force = false) {
    if (!this.isHost || !App.net) return;
    const t = performance.now();
    if (!force && (!this._dirty || t - this._lastCalc < 250)) return;
    this._dirty = false; this._lastCalc = t;
    if (!this.active.size) { this.lastAudit.clear(); return; }
    this._updateGmListen();
    for (const [connId, part] of App.state.participants) {
      if (part.role === 'gm') continue;
      for (const [instId, inst] of this.active) {
        const r = this._paused ? null : this.computeFor(part, inst); // intervalo: sons silenciados
        if (!this.lastAudit.has(instId)) this.lastAudit.set(instId, new Map());
        this.lastAudit.get(instId).set(connId, r || { audible: false });
        if (!r || !r.audible) {
          if (inst._sentTo?.has(connId)) { App.net.send(connId, { k: 'sound.stop', id: instId }); inst._sentTo.delete(connId); }
          continue;
        }
        const msg = { k: inst._sentTo?.has(connId) ? 'sound.update' : 'sound.play', id: instId, hash: inst.hash, vol: r.vol, cutoff: r.cutoff, dir: r.dir, loop: inst.loop };
        if (!inst._sentTo?.has(connId)) {
          // arquivo necessário: envia antes, e o som dispara quando confirmar
          (inst._sentTo ||= new Set());
          if (!part.assets.has(inst.hash)) {
            (inst._pending ||= new Map()).set(connId, msg);
            App.assets.sendAsset(connId, inst.hash, () => {
              const p = inst._pending.get(connId);
              if (p && this.active.has(instId)) { p.k = 'sound.play'; App.net.send(connId, p); inst._sentTo.add(connId); inst._pending.delete(connId); }
            });
            continue;
          }
          App.net.send(connId, msg);
          inst._sentTo.add(connId);
        } else {
          App.net.send(connId, msg);
        }
      }
    }
    App.ui?.refreshAudibility();
    App.render?.dirty();
  }
  touch() { this._dirty = true; this.autoSyncSoon(); } // algo mudou (token/porta/parede)
  setPaused(p) { this._breakP = !!p; this._syncPaused(); } // intervalo com "pausar música" ligado: silencia os sons de token
  setSilenced(b) { this._silencedP = !!b; this._syncPaused(); } // "silenciar tudo" do painel (os loops continuam, só mudos)
  get silenced() { return this._silencedP; }
  _syncPaused() {
    this._paused = this._breakP || this._silencedP;
    for (const [, c] of this._gmLocal || []) { try { c.gain.gain.value = this._paused ? 0 : c.base; } catch (e) {} }
    this._dirty = true; this.recalcAll(true);
    App.ui?.refreshAudibility?.();
  }
  _gmBase(inst) { return Math.min(1.4, inst.vol * this.master) * 0.7; }
  // volume geral dos sons de token: vale na hora para jogadores e para o monitor do mestre, e fica salvo na campanha
  setMaster(v) {
    this.master = Math.min(1, Math.max(0, +v || 0));
    if (App.state?.campaign?.settings) { App.state.campaign.settings.tokenSoundVol = this.master; App.state.markDirty?.(); }
    this._refreshGmGain();
    this._dirty = true; this.recalcAll(true);
  }
  _refreshGmGain() {
    for (const [id, c] of this._gmLocal || []) { const inst = this.active.get(id); if (!inst) continue; c.base = this._gmBase(inst); try { c.gain.gain.value = this._paused ? 0 : c.base; } catch (e) {} }
  }
  // volume de UM som de token, ao vivo (sem reiniciar): atualiza o token (salvo na campanha) e a instância que estiver tocando
  setSoundVol(tok, idx, v) {
    const s = tok?.sounds?.[idx]; if (!s) return;
    s.volume = Math.min(1.4, Math.max(0, +v || 0));
    for (const inst of this.active.values()) if (inst.tokenId === tok.id && inst.slot === idx) inst.vol = s.volume;
    App.state?.markDirty?.();
    this._refreshGmGain();
    this._dirty = true; this.recalcAll(true);
  }

  // ================= CLIENTE =================
  clientPlay(msg) {
    this._wanted.set(msg.id, msg);
    this._done.delete(msg.id);
    if (this.settings.muted) return;
    // limite de 8 simultâneos: derruba o mais baixo
    if (this.client.size >= 8) {
      let lowId = null, lowV = Infinity;
      for (const [id, c] of this.client) if (c.vol < lowV) { lowV = c.vol; lowId = id; }
      if (lowId) this._silence(lowId);
    }
    this._build(msg, true);
  }
  clientUpdate(msg) {
    this._wanted.set(msg.id, msg);
    if (this.settings.muted || this._done.has(msg.id)) return;
    const c = this.client.get(msg.id);
    if (c) this._applyParams(c, msg, true);
    else this._build(msg, false);
  }
  async _build(msg, isNew) {
    const pd = this._pend.get(msg.id);
    if (pd) { pd.last = msg; if (isNew) pd.cancel = false; return; } // já construindo: guarda só os parâmetros mais novos
    if (this.client.has(msg.id)) { if (!isNew) return; this._silence(msg.id); }
    const mine = { cancel: false, last: msg };
    this._pend.set(msg.id, mine);
    try {
      const ctx = this.spatialCtx();
      const rec = await App.storage.getAsset(msg.hash);
      if (!rec) {
        const R = App.assets?._requested; // pede o arquivo uma vez só (evita enxurrada a cada atualização)
        if (!R || !R.has(msg.hash)) { R?.add(msg.hash); App.net.send({ k: 'asset.need', hashes: [msg.hash] }); }
        return;
      }
      let buf;
      try { buf = await ctx.decodeAudioData(await rec.blob.arrayBuffer()); } catch (e) { return; }
      if (mine.cancel) return; // parou (ou mudou o modo) enquanto decodificava
      const last = mine.last;
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = !!last.loop;
      const filter = ctx.createBiquadFilter(); filter.type = 'lowpass';
      const gain = ctx.createGain(); gain.gain.value = 0;
      let tail;
      if (this.settings.mode === 'mono') { tail = gain; }
      else if (this.settings.mode === 'stereo') {
        const pan = ctx.createStereoPanner(); gain.connect(pan); tail = pan;
      } else {
        const panner = ctx.createPanner();
        panner.panningModel = 'HRTF'; panner.distanceModel = 'linear'; panner.refDistance = 1; panner.maxDistance = 1e6;
        gain.connect(panner); tail = panner;
      }
      src.connect(filter); filter.connect(gain); tail.connect(ctx.destination);
      const c = { id: msg.id, src, filter, gain, panner: tail, vol: last.vol, ctx };
      this.client.set(msg.id, c);
      this._applyParams(c, last, true);
      src.start();
      src.onended = () => { if (!last.loop && this.client.get(msg.id) === c) { this._done.add(msg.id); this._wanted.delete(msg.id); this._silence(msg.id); } };
      this._refreshIndicator();
    } finally { this._pend.delete(msg.id); }
  }
  _applyParams(c, msg, ramp) {
    c.vol = msg.vol;
    const t = c.ctx.currentTime;
    const target = msg.vol * this.settings.volume;
    c.gain.gain.setTargetAtTime(Math.max(0.0001, target), t, ramp ? 0.15 : 0.02); // suaviza ~150 ms
    c.filter.frequency.setTargetAtTime(msg.cutoff || 18000, t, 0.15);
    if (this.settings.mode === 'stereo' && c.panner.pan) c.panner.pan.setTargetAtTime(Math.sin(msg.dir || 0) * PAN_MAX, t, 0.15);
    if (this.settings.mode === 'hrtf' && c.panner.positionX) {
      c.panner.positionX.setTargetAtTime(hrtfX(msg.dir), t, 0.15);
      c.panner.positionZ.setTargetAtTime(hrtfZ(msg.dir), t, 0.15);
    }
    c.dir = msg.dir || 0;
    this._refreshIndicator();
  }
  clientStop(msg) { // ordem do mestre (ou queda da conexão): esquece o som
    if (msg.id === '*') this._wanted.clear(); else this._wanted.delete(msg.id);
    this._silence(msg.id);
  }
  _silence(id) { // cala localmente sem esquecer
    const msg = { id };
    if (msg.id === '*') for (const pd of this._pend.values()) pd.cancel = true;
    else if (this._pend.has(msg.id)) this._pend.get(msg.id).cancel = true;
    const ids = msg.id === '*' ? [...this.client.keys()] : [msg.id];
    for (const id of ids) {
      const c = this.client.get(id); if (!c) continue;
      const t = c.ctx.currentTime;
      c.gain.gain.setTargetAtTime(0.0001, t, 0.12);
      setTimeout(() => { try { c.src.stop(); } catch (e) {} }, 500);
      this.client.delete(id);
    }
    this._refreshIndicator();
  }
  spatialCtx() {
    if (!this._ctx) this._ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (this._ctx.state === 'suspended') this._ctx.resume().catch(() => {});
    return this._ctx;
  }
  setMode(m) { this.settings.mode = m; this._silence('*'); this._resume(); }
  _resume() { // recria os loops ativos (sons de uma vez não recomeçam do início)
    if (this.settings.muted) return;
    for (const msg of this._wanted.values()) if (msg.loop) this._build(msg, true);
  }
  setVolume(v) { this.settings.volume = v; for (const [, c] of this.client) c.gain.gain.setTargetAtTime(c.vol * v, c.ctx.currentTime, 0.05); }
  setMuted(m) { this.settings.muted = m; if (m) this._silence('*'); else this._resume(); }
  _refreshIndicator() {
    if (this.settings.indicator) App.ui?.refreshSoundIndicator([...this.client.values()].map(c => ({ dir: c.dir || 0, vol: c.vol })));
    else App.ui?.refreshSoundIndicator([]);
  }
}

// ângulo a partir do "norte" (topo do mapa) do ponto `from` — quem ouve está em from
function angleFrom(target, from) {
  return Math.atan2(target.x - from.x, from.y - target.y);
}
