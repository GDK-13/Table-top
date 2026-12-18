// state.js — estado da campanha (mestre) e visão filtrada (jogador), mensagens, permissões
import { App, uid, uuid4, deepClone, now, rndColor, COLORS8 } from './util.js';
import { newTorch } from './tokens.js';

// a parede é a própria borda do polígono de visão: sonda também 3 px ao redor do ponto
const WALL_PROBES = [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]];
export const emptyGrid = () => ({ size: 100, offX: 0, offY: 0, unit: 'm', scale: 1.5 });
export const newScene = (name = 'Nova cena') => ({
  id: uid('scene'), name,
  mapAsset: null, mapW: 0, mapH: 0,
  grid: emptyGrid(),
  walls: [], tokens: [],
  fog: { mode: 'mixed', scope: 'shared', revealedMask: null },
  markers: [],
  initiative: { list: [], current: -1, round: 0 },
  notes: [],
  locks: { map: false, walls: false },
  doorApproval: false,
  wallStyle: 'lines',            // 'lines' | 'doors' (paredes visíveis ao jogador, por cena)
  soundFollowRotation: false,    // frente do som segue a rotação do token ouvinte
});
export const newCampaign = (name = 'Nova campanha') => ({
  v: 1, name, createdAt: now(), totalTimeMs: 0,
  scenes: [newScene('Cena 1')], activeSceneId: null,
  players: [],
  tokenLib: { folders: [], items: [] },
  settings: { blockMove: true, wallStyle: 'lines', backupEveryMin: 30, backupOn: true, pauseMusicOnBreak: false, radioBitrate: 96000, turnFreezeHint: '', warnDisconnect: true },
});
const newPlayerRec = (name) => ({ id: uid('pl'), name, color: COLORS8[(App.state?.campaign?.players.length || 0) % COLORS8.length] || rndColor(), iconHash: null, bars: [], linkIds: [], macros: [] });

export class State {
  constructor(isHost) {
    this.isHost = isHost;
    this.campaign = null;       // host: completo | cliente: null (usa view)
    this.view = null;           // cliente
    this.participants = new Map(); // host: connId -> meta
    this.seq = 0;
    this.rolls = [];            // histórico local (mestre vê tudo, jogador o que pode)
    this.pendingDoor = null;    // aprovação de porta
    this._lastReaction = new Map();
  }

  // ================= MESTRE =================
  async initHost(campaign) {
    this.campaign = campaign || (await App.storage.loadCampaign()) || newCampaign();
    if (!Array.isArray(this.campaign.scenes) || !this.campaign.scenes.length) this.campaign.scenes = [newScene('Cena 1')];
    if (!Array.isArray(this.campaign.players)) this.campaign.players = [];
    for (const s of this.campaign.scenes) if (s.fog) delete s.fog.explored; // campanhas antigas: a memória de exploração saiu
    // .vtt.zip antigos não têm tochas; um token 'torch' sem parâmetros (ou com valores fora da faixa) ganha os padrões
    for (const s of this.campaign.scenes) for (const t of s.tokens || []) if (t.type === 'torch') t.torch = newTorch(t.torch);
    for (const it of this.campaign.tokenLib?.items || []) if (it.type === 'torch') it.torch = newTorch(it.torch);
    // normaliza jogadores de campanhas importadas/antigas (evita travar o join)
    for (const p of this.campaign.players) {
      if (!Array.isArray(p.linkIds)) p.linkIds = [];
      if (!Array.isArray(p.bars)) p.bars = [];
      if (!Array.isArray(p.macros)) p.macros = [];
    }
    if (!this.campaign.activeSceneId || !this.scene()) this.campaign.activeSceneId = this.campaign.scenes[0].id;
    if (!this.campaign.tokenLib) this.campaign.tokenLib = { folders: [], items: [] };
    if (!this.campaign.handouts) this.campaign.handouts = [];
    if (!this.campaign.audio) this.campaign.audio = { tracks: [], sfx: [] };
    if (!this.campaign.settings) this.campaign.settings = newCampaign().settings;
  }
  scene() { return this.isHost ? this.campaign.scenes.find(s => s.id === this.campaign.activeSceneId) : null; }
  sceneById(id) { return this.campaign.scenes.find(s => s.id === id); }
  markDirty() { if (this.isHost) { App.storage.autosave(this.campaign); App.render?.dirty(); } }
  nextSeq() { return ++this.seq; }

  // ---------- participantes ----------
  part(connId) { return this.participants.get(connId); }
  joinParticipant(connId, { name, role = 'player', reconnectId, isMobile, iconHash, color }) {
    let rec = null, rejoined = false;
    if (role === 'player') {
      // reaproveita registro pelo id de reconexão
      for (const p of this.campaign.players) if ((p.linkIds || []).includes(reconnectId)) { rec = p; rejoined = true; }
      if (!rec) { rec = newPlayerRec(name); if (reconnectId) rec.linkIds.push(reconnectId); this.campaign.players.push(rec); }
      if (iconHash) rec.iconHash = iconHash;
    }
    // remove entrada antiga do mesmo jogador (reconexão com novo connId)
    if (rec) for (const [cid, p] of this.participants) if (p.playerId === rec.id && cid !== connId) this.participants.delete(cid);
    if (!rec && reconnectId) for (const [cid, p] of this.participants) if (p.role === role && p.reconnectId === reconnectId && cid !== connId) this.participants.delete(cid); // espectador que reconecta não conta duas vezes
    const part = { connId, name, role, playerId: rec?.id || null, reconnectId, connected: true, rtt: null, path: null, audioReady: false, isMobile: !!isMobile, joinedAt: now(), lastPong: now(), hasMap: false, hasSounds: new Set(), listenerToken: null, assets: new Set(), rejoined };
    this.participants.set(connId, part);
    this.markDirty();
    if (App.fog) App.fog._dirty = true; // quem entra pode ser dono de visão: o snapshot dele já sai com o cálculo novo
    App.spatial?.touch?.(); // sons ativos chegam a quem entrou
    return part;
  }
  linkDevice(connId, playerId) {
    const part = this.part(connId); const rec = this.campaign.players.find(p => p.id === playerId);
    if (!part || !rec) return;
    if (part.reconnectId && !rec.linkIds.includes(part.reconnectId)) rec.linkIds.push(part.reconnectId);
    const oldId = part.playerId;
    // o aparelho pertence só a este jogador: tira o vínculo dos outros (senão a reconexão cai no registro errado)
    for (const p of this.campaign.players) if (p.id !== playerId) p.linkIds = (p.linkIds || []).filter(id => id !== part.reconnectId);
    const owned = (id) => this.campaign.scenes.some(s => s.tokens.some(t => (t.owners || []).includes(id)));
    const stray = oldId && oldId !== playerId ? this.campaign.players.find(p => p.id === oldId) : null;
    if (stray && !stray.linkIds.length && !owned(stray.id) && !(stray.bars || []).length) this.campaign.players = this.campaign.players.filter(p => p !== stray); // registro automático vazio criado ao entrar
    part.playerId = playerId; part.name = rec.name;
    this.markDirty();
    App.fog?.invalidate?.(true); // a luz/visão do token vinculado precisa entrar no cálculo da névoa (cache antigo não tinha este jogador)
    App.net.send(connId, { k: 'player.link', playerId, name: rec.name });
    this.sendSnapshot(connId);
    this.broadcastPlayers();
  }
  removeParticipant(connId) { this.participants.delete(connId); App.net.drop(connId); this.broadcastPlayers(); App.fog?.invalidate?.(true); /* a luz de quem saiu some da névoa compartilhada */ App.ui?.refreshPlayers(); }
  regByPart(part) { return part?.playerId ? this.campaign.players.find(p => p.id === part.playerId) : null; }
  ownsToken(part, token) {
    if (!part) return false;
    if (part.role === 'spectator') return false;
    const rec = this.regByPart(part);
    return !!(rec && token.owners?.includes(rec.id));
  }

  // ---------- filtros de visibilidade ----------
  canSeeToken(part, token) {
    if (!part) return false;
    if (token.type === 'source') return false;
    if (this.ownsToken(part, token)) return true;
    if (token.visibility === 'hidden') return false;
    const fog = App.fog;
    if (!fog || !fog.ready) return token.visibility === 'visible';
    if (token.visibility === 'los') return fog.pointVisible(part, token.x, token.y);
    return fog.pointVisible(part, token.x, token.y) || fog.pointRevealed(token.x, token.y);
  }
  tokensFor(part) {
    const sc = this.scene(); if (!sc) return [];
    const out = [];
    for (const t of sc.tokens) {
      if (!this.canSeeToken(part, t)) continue;
      const c = deepClone(t);
      c.sounds = []; // definições de som nunca vão ao jogador
      c.bars = [];   // barras de token (monstros/NPCs) são só do mestre
      delete c.locked; // estado de trava não vai ao jogador; ele recebe action.reject
      c.auras = (c.auras || []).filter(a => a.view === 'all' || (a.view === 'owner' && this.ownsToken(part, t)));
      if (c.nameVisible === false) c.name = '?';
      out.push(c);
    }
    return out;
  }
  wallsFor(part) {
    const sc = this.scene(); if (!sc) return [];
    if (!part) return sc.walls;
    const fog = App.fog;
    const doorsOnly = (sc.wallStyle || this.campaign.settings.wallStyle) === 'doors';
    const open = (p) => !fog || !fog.ready ? true : WALL_PROBES.some(([dx, dy]) => fog.pointRevealed(p.x + dx, p.y + dy) || fog.pointVisible(part, p.x + dx, p.y + dy));
    const out = [];
    for (const w of sc.walls) {
      if (w.kind === 'secret' && !w.revealed) continue;
      if (doorsOnly && w.kind !== 'door') continue;
      const segs = [];
      for (const s of w.segs) {
        // amostra a cada ~1/4 de célula e divide onde muda a visibilidade
        const n = Math.min(64, Math.max(8, Math.ceil(Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) / (sc.grid.size / 4))));
        let prev = open(s.a);
        let curStart = s.a;
        for (let i = 1; i <= n; i++) {
          const p = { x: lerpPt(s.a.x, s.b.x, i / n), y: lerpPt(s.a.y, s.b.y, i / n) };
          const o = open(p);
          if (o !== prev) {
            if (prev) segs.push({ a: curStart, b: p });
            curStart = p; prev = o;
          }
        }
        if (prev) segs.push({ a: curStart, b: s.b });
      }
      if (!segs.length && w.kind === 'door') { /* porta fora da visão: não envia */ }
      if (segs.length) out.push({ id: w.id, kind: w.revealed && w.kind === 'secret' ? 'door' : w.kind, state: w.state, segs });
    }
    return out;
  }
  playersFor(part) {
    // part === null → visão do próprio mestre (vê todas as barras)
    const gmView = !part || part.role === 'gm';
    const out = [];
    for (const p of this.campaign.players) {
      const owner = part && part.playerId === p.id;
      out.push({
        id: p.id, name: p.name, color: p.color, iconHash: p.iconHash || null,
        bars: (p.bars || []).filter(b => gmView || owner || b.show),
        sheet: !!p.sheet, // só a existência: a ficha inteira só sai por sheet.data (dono) ou via mestre
        own: owner,
      });
    }
    return out;
  }

  // ---------- snapshot / eventos ----------
  sendSnapshot(connId) {
    const part = this.part(connId); const sc = this.scene();
    if (!part || !sc) return;
    const snap = {
      k: 'state.snapshot', seq: this.nextSeq(),
      roomName: this.campaign.name,
      scene: {
        id: sc.id, name: sc.name, mapAsset: part.isMobile && sc.mapAsset ? sc.mapAsset + '-s' : sc.mapAsset,
        mapW: sc.mapW, mapH: sc.mapH, grid: sc.grid, wallStyle: sc.wallStyle || this.campaign.settings.wallStyle || 'lines',
      },
      tokens: this.tokensFor(part),
      walls: this.wallsFor(part),
      fog: App.fog ? App.fog.fogPayload(part, true) : { polys: [] },
      players: this.playersFor(part),
      own: { playerId: part.playerId },
      blockMove: !!this.campaign.settings.blockMove, // o cliente já barra o arrasto na parede (o mestre continua validando)
      clock: App.clock ? App.clock.stateMsg() : null,
      // mesma filtragem do initiative.update: jogador não vê valores/nomes de tokens ocultos
      initiative: safeInitiative(sc.initiative, sc),
      audio: App.audio ? App.audio.stateMsg() : null,
      recent: this.rolls.filter(r => this.rollVisibleTo(r, part)).slice(-25),
      breakState: App.clock?.breakActive || false,
    };
    App.net.send(connId, snap);
  }
  broadcast(msg, filter = null) { if (App.net) App.net.broadcast(msg, filter); }


  broadcastWalls() {
    App.spatial?.touch?.(); // porta/parede mudou: recalcula os sons
    for (const [connId, part] of this.participants) {
      if (part.role === 'gm') continue;
      App.net.send(connId, { k: 'walls.update', walls: this.wallsFor(part), seq: this.nextSeq() });
    }
    App.fog?.invalidate();
  }
  broadcastPlayers() {
    for (const [connId, part] of this.participants) {
      if (part.role === 'gm') continue;
      App.net.send(connId, { k: 'players.update', players: this.playersFor(part), seq: this.nextSeq() });
    }
    App.ui?.refreshPlayers();
  }

  rollVisibleTo(roll, part) {
    if (!part) return false;
    if (part.role === 'gm') return true;
    if (roll.vis === 'public') return true;
    if (roll.vis === 'self') return roll.byConnId === part.connId;
    if (roll.vis === 'gm') return roll.byConnId === part.connId;
    if (roll.vis === 'secret') return false;
    return false;
  }

  // ---------- validações ----------
  reject(connId, reason) { App.net.send(connId, { k: 'action.reject', reason }); }
  validateMove(part, token, from, to) {
    if (part.role === 'spectator') return 'espectador não move tokens';
    if (token.locked) return 'token travado';
    if (!this.ownsToken(part, token)) return 'token não é seu';
    if (App.clock?.breakActive) return 'mesa em pausa';
    if (this.campaign.settings.blockMove) {
      const segs = App.walls.movementSegs(this.scene());
      const path = { a: from, b: to };
      for (const s of segs) {
        if (App.util.segSegIntersect(path.a, path.b, s.a, s.b, 1e-6)) return 'parede no caminho';
      }
    }
    return null;
  }

  // ---------- recepção (mestre) ----------
  broadcastGrid() { // grade mudou: reenvia o estado aos jogadores (com atraso, para não repetir a cada tecla)
    clearTimeout(this._gridT);
    this._gridT = setTimeout(() => { for (const [connId] of this.participants) this.sendSnapshot(connId); }, 400);
  }
  _rateOk(part) { // no máximo 150 mensagens por segundo por participante (arrastar token fica bem abaixo disso)
    const t = now();
    if (!part._rl || t - part._rl.t0 >= 1000) part._rl = { t0: t, n: 0 };
    return ++part._rl.n <= 150;
  }
  handleFromClient(connId, msg) {
    if (!msg || typeof msg.k !== 'string') return;
    // 'join' cria o participante; as demais mensagens exigem participante conhecido
    const part = msg.k === 'join' ? null : this.part(connId);
    if (msg.k !== 'join' && !part) return;
    if (part && !this._rateOk(part)) return; // inundação: descarta o excesso
    if (part && part.role === 'spectator' && !['join', 'hb', 'asset.have', 'asset.need', 'resync'].includes(msg.k)) return this.reject(connId, 'espectador só observa');
    if (part) part.lastPong = now();
    const sc = this.scene();
    switch (msg.k) {
      case 'join': {
        // o cliente nunca escolhe papel de mestre; nome e id de reconexão têm tamanho limitado
        msg = { ...msg, role: msg.role === 'spectator' ? 'spectator' : 'player', name: String(msg.name || '').trim().slice(0, 40) || 'Jogador', reconnectId: msg.reconnectId ? String(msg.reconnectId).slice(0, 64) : msg.reconnectId };
        const p = this.joinParticipant(connId, msg);
        p.audioReady = !!msg.audioReady;
        const c = App.net.conns.get(connId);
        if (c) c.meta.role = msg.role;
        this.sendSnapshot(connId);
        App.fog?.sendFogUpdates?.(true); // quem volta com token de visão muda a névoa compartilhada dos outros
        const verb = p.rejoined ? 'voltou à mesa' : 'entrou na mesa';
        this.broadcast({ k: 'sys', text: `${msg.name} ${verb}` }, (id) => id !== connId);
        App.ui?.toast(`${msg.name} ${verb}`, 'ok');
        App.ui?.refreshPlayers(); App.session?.refreshChecklist();
        break;
      }
      case 'asset.have': {
        for (const h of msg.hashes || []) { part.assets.add(h); if (App.audio) part.hasSounds.add(h); }
        part.hasMap = sc && (part.assets.has(sc.mapAsset) || part.assets.has(sc.mapAsset + '-s') || !sc.mapAsset);
        App.session?.onAssetArrived(connId, msg.hashes || []);
        break;
      }
      case 'asset.need': {
        for (const h of msg.hashes || []) App.assets?.sendAsset(connId, h);
        break;
      }
      case 'token.move': {
        const t = sc?.tokens.find(x => x.id === msg.id);
        if (!t) return;
        if (!Number.isFinite(msg.x) || !Number.isFinite(msg.y)) return this.reject(connId, 'posição inválida');
        { const g = sc.grid?.size || 100; if (sc.mapW && sc.mapH && (msg.x < -g || msg.y < -g || msg.x > sc.mapW + g || msg.y > sc.mapH + g)) return this.reject(connId, 'fora do mapa'); }
        // o trajeto validado parte da última posição ACEITA pelo mestre (nunca do "from" do cliente)
        const err = this.validateMove(part, t, { x: t.x, y: t.y }, { x: msg.x, y: msg.y });
        if (err) { this.reject(connId, err); const vis = this.tokensFor(part).find(x => x.id === t.id); if (vis) App.net.send(connId, { k: 'token.update', tokens: [vis], full: true }); return; } // só a versão que o jogador pode ver (sem sons, barras nem trava)
        t.x = msg.x; t.y = msg.y; part.lastMoved = t.id;
        App.render?.dirty();
        this.broadcastToken(t); // por participante: cada um só recebe o token se puder vê-lo
        App.fog?.onTokenMoved(t);
        this.markDirty();
        break;
      }
      case 'door.toggle': {
        const w = sc?.walls.find(x => x.id === msg.id);
        if (!w || (w.kind !== 'door' && !(w.kind === 'secret' && w.revealed))) return;
        if (w.state === 'locked') return this.reject(connId, 'porta trancada');
        if (App.clock?.breakActive) return this.reject(connId, 'mesa em pausa');
        if (part.role !== 'gm') {
          const own = sc.tokens.filter(t => this.ownsToken(part, t));
          const cell = sc.grid.size;
          const mid = { x: (w.pts[0].x + w.pts[1].x) / 2, y: (w.pts[0].y + w.pts[1].y) / 2 };
          // distância de até 1 célula da borda do token do jogador
          const ok = own.some(t => Math.hypot(t.x - mid.x, t.y - mid.y) - ((t.size || 1) * cell) / 2 <= cell);
          if (!ok) return this.reject(connId, 'muito longe da porta');
          if (sc.doorApproval) {
            App.ui?.askDoorApproval(part.name, w, () => this.toggleDoor(w, connId));
            return;
          }
        }
        this.toggleDoor(w, connId);
        break;
      }
      case 'roll.request': {
        if (App.clock?.breakActive) return this.reject(connId, 'mesa em pausa');
        if (part.role === 'spectator') return this.reject(connId, 'espectadores não rolam dados');
        const vis = ['public', 'gm', 'self'].includes(msg.vis) ? msg.vis : 'public';
        let r;
        try { r = App.dice.rollFor(String(msg.expr || '').slice(0, 200), part.name, connId, vis); }
        catch (e) { return this.reject(connId, e.message || 'expressão inválida'); }
        this.deliverRoll(r);
        break;
      }
      case 'resource.update': { this.applyResourceUpdate(connId, part, msg); break; }
      case 'sheet.sync': {
        if (part.role === 'spectator') return this.reject(connId, 'espectador não tem ficha');
        const rec = this.regByPart(part);
        if (!rec) return;
        if (!this.hostSheetSync(rec.id, msg.sheet)) this.reject(connId, 'ficha inválida ou grande demais');
        break;
      }
      case 'sheet.get': {
        const rec = this.regByPart(part);
        if (rec) App.net.send(connId, { k: 'sheet.data', sheet: rec.sheet || null });
        break;
      }
      case 'listener.set': {
        const t = sc?.tokens.find(x => x.id === msg.tokenId);
        if (t && this.ownsToken(part, t)) { part.listenerToken = t.id; App.spatial?.touch?.(); }
        break;
      }
      case 'reaction': {
        const last = this._lastReaction.get(connId) || 0;
        if (now() - last < 3000) return;
        this._lastReaction.set(connId, now());
        const key = ['ok', 'wait', 'confused', 'pause'].includes(msg.key) ? msg.key : 'ok';
        this.broadcast({ k: 'reaction', name: part.name, key, t: now() });
        if (key === 'pause') App.ui?.toast(`${part.name} pediu pausa!`, 'warn', 6000);
        break;
      }
      case 'ping': case 'ruler': case 'template.show': case 'camera.pull': {
        if (msg.k === 'camera.pull' && part.role !== 'gm') return this.reject(connId, 'só o mestre puxa a câmera');
        if (part.role === 'spectator') return; // espectador só observa
        if (App.clock?.breakActive && msg.k !== 'camera.pull') return this.reject(connId, 'mesa em pausa');
        const fwd = { ...msg, from: part.name };
        if (msg.k === 'template.show') { fwd.gm = false; fwd.pinned = false; fwd.by = part.name; } // jogador não faz gabarito de mestre nem fixo
        this.broadcast(fwd, (id) => id !== connId);
        App.ui?.handleRemoteOverlay(fwd);
        break;
      }
      case 'macro.save': {
        const rec = this.regByPart(part);
        if (rec && Array.isArray(msg.macros) && JSON.stringify(msg.macros).length < 8000) { rec.macros = msg.macros.filter(m => m && typeof m === 'object').slice(0, 20); this.markDirty(); }
        break;
      }
      case 'join.icon': {
        const rec = this.regByPart(part);
        if (rec && typeof msg.hash === 'string') { rec.iconHash = msg.hash; this.markDirty(); this.broadcastPlayers(); }
        break;
      }
      case 'resync': { this.sendSnapshot(connId); break; }
      case 'hb': { App.net.send(connId, { k: 'hb.echo', t0: msg.t0, sv: now() }); if (msg.rtt != null) part.rtt = msg.rtt; part.lastPong = now(); App.session?.refreshChecklist(); break; }
      default: break;
    }
  }

  deliverRoll(r) {
    this.rolls.push(r);
    if (this.rolls.length > 300) this.rolls.shift();
    App.ui?.onRoll(r);
    for (const [connId, part] of this.participants) {
      if (this.rollVisibleTo(r, part)) App.net.send(connId, { k: 'roll.result', roll: r });
    }
  }

  toggleDoor(w, byConnId = 'gm') {
    w.state = w.state === 'open' ? 'closed' : 'open';
    this.broadcastWalls();
    this.markDirty();
    App.fog?.invalidate(true);
  }

  applyResourceUpdate(connId, part, msg) {
    const rec = this.regByPart(part);
    if (!rec) return;
    if (part.role === 'spectator') return this.reject(connId, 'espectador');
    const isSelf = msg.playerId === rec.id;
    if (!isSelf && part.role !== 'gm') return this.reject(connId, 'só o dono ou o mestre edita barras');
    const target = isSelf ? rec : this.campaign.players.find(p => p.id === msg.playerId);
    if (!target) return;
    const { action, bar } = msg;
    if (action === 'create') {
      if ((target.bars || []).length >= 4) return this.reject(connId, 'limite de 4 barras');
      const nb = { id: uid('bar'), title: (bar?.title || '').slice(0, 16) || 'Barra', color: /^#[0-9a-f]{3,8}$/i.test(String(bar?.color || '')) ? bar.color : '#e74c3c', current: +bar?.current || 0, max: +bar?.max || 10, allowOver: !!bar?.allowOver, show: !!bar?.show };
      target.bars.push(nb);
    } else if (action === 'update') {
      const b = target.bars.find(x => x.id === bar.id); if (!b) return;
      if (bar.title != null) b.title = String(bar.title).slice(0, 16);
      if (bar.color != null && /^#[0-9a-f]{3,8}$/i.test(String(bar.color))) b.color = bar.color;
      if (bar.max != null) b.max = Math.round(+bar.max) || 1;
      if (bar.allowOver != null) b.allowOver = !!bar.allowOver;
      if (bar.show != null) b.show = !!bar.show;
      if (bar.current != null) b.current = Math.round(+bar.current) || 0;
      if (b.current > b.max && !b.allowOver) b.current = b.max;
    } else if (action === 'value') {
      const b = target.bars.find(x => x.id === bar.id); if (!b) return;
      let v = b.current;
      if (typeof bar.expr === 'number') v = b.current + bar.expr; // número = delta (botões ±1/±5)
      else if (typeof bar.expr === 'string') {
        const m = /^([+-]?\d+)$/.exec(bar.expr.trim()); if (m) v = b.current + (+m[1]);
        else { const e = /^=(\d+)$/.exec(bar.expr.trim()); if (e) v = +e[1]; }
      }
      v = Math.round(v);
      if (v > b.max && !b.allowOver) v = b.max;
      b.current = v;
    } else if (action === 'delete') {
      target.bars = target.bars.filter(x => x.id !== bar.id);
    } else if (action === 'reorder') {
      const ids = msg.ids || [];
      target.bars.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    }
    this.markDirty();
    this.broadcastPlayers();
  }

  // ---------- ficha de personagem (Ordem Paranormal; ver ficha/index.html) ----------
  hostSheetSync(playerId, sheet) {
    const rec = this.campaign.players.find(p => p.id === playerId);
    if (!rec) return false;
    const data = sanitizeSheet(sheet);
    if (!data) return false;
    const first = !rec.sheet;
    rec.sheet = data;
    this.applySheetBars(rec, data);
    this.markDirty();
    this.broadcastPlayers();
    if (first) App.ui?.toast(`Ficha de ${rec.name} carregada — PV/PD das barras passam a seguir a ficha.`, 'ok', 6000);
    return true;
  }
  applySheetBars(rec, sheet) {
    const norm = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, '');
    const sync = (key, cur, max, color) => {
      if (!max && !cur) return; // ficha sem o valor: não cria barra
      let b = (rec.bars || []).find(x => norm(x.title) === key);
      if (!b) {
        if ((rec.bars || []).length >= 4) { App.ui?.toast(`Limite de 4 barras: renomeie uma para "${key.toUpperCase()}" ou remova uma para a ficha de ${rec.name} sincronizar.`, 'warn', 9000); return; }
        b = { id: uid('bar'), title: key.toUpperCase(), color, current: 0, max: 10, allowOver: false, show: true };
        rec.bars.push(b);
      }
      b.max = Math.max(1, Math.round(+max || 10) || 10);
      b.current = Math.max(0, Math.min(Math.round(+cur || 0), b.allowOver ? Infinity : b.max));
    };
    sync('pv', sheet.pv?.cur, sheet.pv?.max, '#e74c3c');
    sync('pd', sheet.pd?.cur, sheet.pd?.max, '#3498db');
  }

  // ---------- ações do mestre (UI) ----------
  hostAddToken(token) {
    const sc = this.scene(); sc.tokens.push(token); this.markDirty();
    this.broadcastToken(token); // envia a cada participante só o que ele pode ver
    App.fog?.invalidate();
  }
  hostUpdateTokens(tokens, opts = {}) {
    const sc = this.scene();
    for (const t of tokens) { const i = sc.tokens.findIndex(x => x.id === t.id); if (i >= 0) sc.tokens[i] = t; }
    this.markDirty();
    if (!opts.silent) for (const t of tokens) this.broadcastToken(t);
    App.fog?.invalidate();
    App.ui?.refreshSelection?.();
  }
  broadcastToken(t) {
    for (const [, part] of this.participants) {
      if (part.role === 'gm') continue;
      const vis = this.tokensFor(part).find(x => x.id === t.id);
      if (vis) App.net.send(part.connId, { k: 'token.update', tokens: [vis], full: true }); // full: também cria o token que acabou de ficar visível
      else App.net.send(part.connId, { k: 'token.delete', ids: [t.id] });
    }
    App.spatial?.touch?.(); // token mudou/andou: recalcula os sons
  }
  // reenvia a lista completa de tokens visíveis a cada participante (ex.: após restaurar a névoa)
  refreshTokensToAll() {
    for (const [, part] of this.participants) {
      if (part.role === 'gm') continue;
      const list = this.tokensFor(part);
      App.net.send(part.connId, { k: 'token.create', tokens: list, full: true });
    }
  }
  hostDeleteTokens(ids) {
    const sc = this.scene();
    sc.tokens = sc.tokens.filter(t => !ids.includes(t.id));
    if (sc.initiative?.list?.some(e => ids.includes(e.tokenId))) App.initiative?.gmRemove?.(ids); // sai da iniciativa junto
    for (const id of ids) App.spatial?.stopToken?.(id); // token excluído para de emitir som
    this.markDirty();
    this.broadcast({ k: 'token.delete', ids });
    App.fog?.invalidate();
  }
  hostAddWall(w) { const sc = this.scene(); sc.walls.push(w); this.markDirty(); this.broadcastWalls(); }
  hostDeleteWalls(ids) { const sc = this.scene(); sc.walls = sc.walls.filter(w => !ids.includes(w.id)); this.markDirty(); this.broadcastWalls(); }
  hostUpdateWall(w) { this.markDirty(); this.broadcastWalls(); }
  hostPrepareScene(id) {
    const sc = this.sceneById(id); if (!sc) return;
    for (const [, part] of this.participants) {
      if (part.role === 'gm') continue;
      App.net.send(part.connId, { k: 'scene.prepare', scene: { id: sc.id, name: sc.name, mapAsset: part.isMobile && sc.mapAsset ? sc.mapAsset + '-s' : sc.mapAsset, mapW: sc.mapW, mapH: sc.mapH, grid: sc.grid } });
    }
  }
  hostActivateScene(id) {
    const target = this.sceneById(id);
    this.campaign.activeSceneId = id;
    this.markDirty();
    App.fog?.resetMasks();
    // aviso se ativar antes de todos terem o mapa
    if (target?.mapAsset) {
      let missing = 0, connected = 0;
      for (const [, part] of this.participants) {
        if (part.role === 'gm' || !part.connected) continue;
        connected++;
        if (!(part.assets.has(target.mapAsset) || part.assets.has(target.mapAsset + '-s'))) missing++;
      }
      if (missing > 0) App.ui?.toast(`${missing}/${connected} jogador(es) ainda não receberam o mapa de "${target.name}".`, 'warn', 6000);
    }
    for (const [connId, part] of this.participants) {
      if (part.role === 'gm') continue;
      part.hasMap = false;
      this.sendSnapshot(connId);
    }
    App.spatial?.onSceneChange();
    App.spatial?.autoSync?.(); // emissores automáticos da cena nova começam sozinhos
    App.audio?.onSceneChange();
    App.ui?.refreshScenes();
  }

  // ================= CLIENTE =================
  initClient() {
    this.view = {
      roomName: '', sceneId: null, mapAsset: null, mapW: 0, mapH: 0, grid: emptyGrid(), wallStyle: 'lines',
      tokens: new Map(), walls: [], fog: { polys: [], mask: null, seq: 0, lights: [] },
      players: [], ownPlayerId: null, clock: null, initiative: null, audio: null,
      handout: null, breakActive: false, prepared: new Map(), blockMove: true,
    };
    this._reconnectId = null;
  }
  async clientReconnectId() {
    if (!this._reconnectId) {
      this._reconnectId = await App.storage.kvGet('reconnectId');
      if (!this._reconnectId) { this._reconnectId = uuid4(); await App.storage.kvSet('reconnectId', this._reconnectId); }
    }
    return this._reconnectId;
  }

  requiredHashes() {
    const v = this.view; const set = new Set();
    if (v.mapAsset) set.add(v.mapAsset);
    for (const s of v.prepared.values()) if (s.mapAsset) set.add(s.mapAsset); // cenas pré-carregadas ("Preparar")
    for (const t of v.tokens.values()) if (t.img) set.add(t.img);
    for (const p of v.players) if (p.iconHash) set.add(p.iconHash);
    return set;
  }

  apply(msg) {
    if (!this.isHost) return this.applyClient(msg);
    return null;
  }

  applyClient(msg) {
    const v = this.view;
    switch (msg.k) {
      case 'state.snapshot': {
        v.roomName = msg.roomName;
        const newScene = v.sceneId !== msg.scene.id; // primeira conexão ou troca de cena
        v.sceneId = msg.scene.id; v.mapAsset = msg.scene.mapAsset; v.mapW = msg.scene.mapW; v.mapH = msg.scene.mapH;
        v.grid = msg.scene.grid; v.wallStyle = msg.scene.wallStyle || 'lines';
        v.tokens = new Map(msg.tokens.map(t => [t.id, t]));
        v.walls = msg.walls;
        v.fog = { ...v.fog, ...msg.fog, seq: msg.fog?.seq || 0 };
        v.players = msg.players; v.ownPlayerId = msg.own?.playerId || null;
        v.blockMove = msg.blockMove !== false;
        v.clock = msg.clock; v.initiative = msg.initiative; v.audio = msg.audio;
        v.breakActive = !!msg.breakState;
        this.rolls = (msg.recent || []).slice();
        if (newScene) App.render?.fitMap(); // sem isso a câmera do jogador ficava em (0,0) e o mapa fora da tela
        App.fog?.clientApply(v.fog);
        App.assets?.onSnapshot?.(); // re-pede o que faltar (conexão pode ter caído no meio)
        App.render?.dirty(); App.ui?.onSnapshot(); App.clock?.onState(v.clock); App.ui?.refreshPlayers();
        break;
      }
      case 'scene.prepare': { v.prepared.set(msg.scene.id, msg.scene); App.assets?.requestNeeded(); break; }
      case 'walls.update': v.walls = msg.walls; App.render?.dirty(); break;
      case 'token.create': {
        if (msg.full) { const keep = new Set(msg.tokens.map(t => t.id)); for (const id of [...v.tokens.keys()]) if (!keep.has(id)) v.tokens.delete(id); }
        for (const t of msg.tokens) { v.tokens.set(t.id, t); App.render?.setTokenTarget(t.id, t.x, t.y); }
        App.render?.dirty(); break;
      }
      case 'token.update': for (const t of msg.tokens) {
        if (v.tokens.has(t.id) || msg.full) { v.tokens.set(t.id, t); App.render?.setTokenTarget(t.id, t.x, t.y); }
        const dr = App.input?._drag; // arraste em andamento recusado pelo mestre: recomeça da posição que ele aceitou
        if (dr && dr.id === t.id && dr.last === null) { dr.last = { x: t.x, y: t.y }; dr.srv = { x: t.x, y: t.y }; }
      } App.render?.dirty(); break;
      case 'settings.update': v.blockMove = msg.blockMove !== false; break;
      case 'token.delete': for (const id of msg.ids) v.tokens.delete(id); App.render?.dirty(); break;
      case 'players.update': v.players = msg.players; App.ui?.refreshPlayers(); App.render?.dirty(); break;
      case 'fog.update': v.fog = { ...v.fog, ...msg, seq: msg.seq || v.fog.seq + 1 }; App.fog?.clientApply(v.fog); App.render?.dirty(); break;
      case 'roll.result': this.rolls.push(msg.roll); if (this.rolls.length > 300) this.rolls.shift(); App.ui?.onRoll(msg.roll); break;
      case 'initiative.update': v.initiative = msg.initiative; App.ui?.refreshInitiative(); break;
      case 'audio.state': v.audio = msg; App.ui?.refreshAudioState(); break;
      case 'clock.state': v.clock = msg; App.clock?.onState(msg); break;
      case 'camera.pull': App.render?.panTo(msg.x, msg.y, msg.zoom); break;
      case 'ping': App.ui?.showPing(msg); break;
      case 'ruler': App.ui?.showRuler(msg); break;
      case 'template.show': App.templates?.remoteShow(msg); break;
      case 'template.clear': App.templates?.remoteClear(msg.id); break;
      case 'handout.show': App.handouts?.remoteShow(msg); break;
      case 'handout.close': App.handouts?.remoteClose(); break;
      case 'player.link': v.ownPlayerId = msg.playerId; break;
      case 'sheet.data': App.ficha?.onHostSheet(msg.sheet); break;
      case 'action.reject': {
        // recusa por parede (inclusive a que o jogador não conhece): o token só volta à última posição aceita, sem aviso —
        // arrastar contra a parede não pode virar enxurrada de toasts
        const wallBlock = msg.reason.includes('parede');
        if (!wallBlock) {
          const tn = Date.now(); // a mesma recusa em sequência vira um aviso só
          if (!(this._lastReject && this._lastReject.r === msg.reason && tn - this._lastReject.t < 2000)) App.ui?.toast(`Ação negada: ${msg.reason}`, 'warn');
          this._lastReject = { r: msg.reason, t: tn };
        }
        if (wallBlock && App.input?._drag) { App.input._drag.last = null; App.input._drag.srv = null; } // espera o mestre devolver a posição aceita
        if (msg.reason.includes('token') || wallBlock) App.ui?.resyncTokens();
        break;
      }
      case 'sys': App.ui?.toast(msg.text, 'info'); break;
      case 'reaction': App.ui?.showReaction(msg); break;
      case 'sound.play': App.spatial?.clientPlay(msg); break;
      case 'sound.update': App.spatial?.clientUpdate(msg); break;
      case 'sound.stop': App.spatial?.clientStop(msg); break;
      case 'hb.echo': { App.clock?.onHbEcho(msg); break; }
      default: break;
    }
  }
}

const lerpPt = (a, b, t) => a + (b - a) * t;

// ---------- ficha de personagem ----------
// valida/normaliza a ficha que chega (janela do jogador ou arquivo .json exportado):
// recusa acima de 256 KB; entre 64 e 256 KB o retrato (base64 pesado) sai da cópia
// sincronizada — ele continua no navegador de quem preencheu
export function sanitizeSheet(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  let s;
  try { s = JSON.parse(JSON.stringify(data)); } catch (e) { return null; }
  const size = () => JSON.stringify(s).length;
  if (size() > 262144) return null;
  if (size() > 65536) { s.portrait = ''; if (size() > 262144) return null; }
  const num = (v) => { const n = Math.round(+v); return Number.isFinite(n) && n > 0 ? n : 0; };
  s.pv = { cur: num(s.pv?.cur), max: num(s.pv?.max) };
  s.pd = { cur: num(s.pd?.cur), max: num(s.pd?.max) };
  if (s.name != null) s.name = String(s.name).slice(0, 60);
  return s;
}

// visão de iniciativa segura para jogadores (espelha o filtro de Initiative.push)
// o jogador vê a ordem, mas não nome, valor nem id de token que não seja plenamente visível (calculado na hora, não na inclusão)
export function safeInitiative(ini, sc) {
  if (!ini) return null;
  const toks = new Map((sc?.tokens || []).map(t => [t.id, t]));
  return {
    list: (ini.list || []).map(e => {
      const t = toks.get(e.tokenId);
      const hidden = t ? (t.visibility !== 'visible' || t.type === 'source') : !!e.hidden;
      const name = t ? (t.nameVisible === false ? '?' : t.name) : e.name;
      return { tokenId: hidden ? null : e.tokenId, name: hidden ? '?' : name, value: hidden ? null : e.value, hidden };
    }),
    current: ini.current, round: ini.round,
  };
}
