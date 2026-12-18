// audio.js — rádio do mestre: arquivos locais, captura de aba, efeitos, mixagem e transmissão
import { App, uid } from './util.js';

// modos de escolha dos sons de um grupo ambiente
export const AMB_MODES = {
  norepeat: 'Sem repetir',
  random: 'Aleatório',
  sequence: 'Sequência',
};
const AMB_TIPS = {
  norepeat: 'Sorteia um som diferente do último tocado — bom para trovões variados',
  random: 'Sorteia qualquer som do grupo (pode repetir em sequência)',
  sequence: 'Toca na ordem da lista e recomeça — bom para padrões regulares',
};
export const ambModeTip = (m) => AMB_TIPS[m] || '';

export class AudioEngine {
  constructor(isHost) {
    this.isHost = isHost;
    this.ctx = null;
    this.transmitOn = true;
    this.tracks = [];          // [{id,name,hash,loopEl}]
    this.sfx = [];             // [{id,name,hash,buf}]
    this.ambient = [];         // grupos ambiente: [{id,name,sfxIds,minSec,maxSec,mode,on,volMin,volMax}]
    this._ambTimers = new Map(); // groupId -> timeout (main thread; aba ociosa pode atrasar ~1 min — aceitável p/ ambiente)
    this._ambLast = new Map();  // groupId -> último sfxId (modo sem repetir)
    this._ambSeq = new Map();   // groupId -> próximo índice (modo sequência)
    this.current = -1;
    this.repeat = false;
    this.shuffle = false;
    this.volumes = { master: 0.9, music: 0.9, sfx: 0.9, monitor: 0.35 };
    this.mutes = { master: false, music: false, sfx: false, monitor: false };
    this._els = [null, null];  // dois <audio> para crossfade
    this._activeEl = 0;
    this._capture = null;
    this._meter = null;
    this._rafMeter = null;
    // cliente
    this.radioEl = null;
    this.radioVol = 0.9;
    this.radioMuted = false;
    this.voiceEl = null;   // voz do mestre (mic) — elemento próprio, volume independente
    this.voiceVol = 1;
    this.voiceMuted = false;
    this.voicePresent = false;
  }

  async ensureCtx() {
    if (!this.isHost) return null;
    if (this.ctx) return this.ctx;
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.musicGain = ctx.createGain();
    this.sfxGain = ctx.createGain();
    this.captureGain = ctx.createGain();
    this.monitorGain = ctx.createGain();
    this.msd = ctx.createMediaStreamDestination();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.musicGain.connect(this.master);
    this.sfxGain.connect(this.master);
    this.captureGain.connect(this.master);
    this.master.connect(this.analyser);
    this.master.connect(this.msd);
    this.monitorGain.gain.value = this.volumes.monitor;
    this.analyser.connect(this.monitorGain);
    this.monitorGain.connect(ctx.destination);
    this.applyVolumes();
    if (this.transmitOn) App.net?.setRadioStream?.(this.msd.stream, App.state.campaign?.settings?.radioBitrate || 96000);
    this._meterData = new Uint8Array(this.analyser.frequencyBinCount);
    // medidores por canal (o que sai no master + o que cada barramento está produzindo)
    const mkMeter = (node) => { const an = ctx.createAnalyser(); an.fftSize = 256; node.connect(an); return { an, data: new Uint8Array(an.frequencyBinCount) }; };
    this._meters = { master: { an: this.analyser, data: this._meterData }, music: mkMeter(this.musicGain), sfx: mkMeter(this.sfxGain) };
    return ctx;
  }

  applyVolumes() {
    if (!this.ctx) return;
    this.master.gain.value = this.mutes.master ? 0 : this.volumes.master;
    this.musicGain.gain.value = this.mutes.music ? 0 : this.volumes.music;
    this.sfxGain.gain.value = this.mutes.sfx ? 0 : this.volumes.sfx;
    this.monitorGain.gain.value = this.mutes.monitor ? 0 : this.volumes.monitor;
  }
  setVolume(kind, v) {
    this.volumes[kind] = v;
    this.applyVolumes();
    App.ui?.refreshAudioState();
  }
  setMute(kind, on) {
    this.mutes[kind] = !!on;
    this.applyVolumes();
    App.ui?.syncAudioUI();
  }
  toggleMute(kind) { this.setMute(kind, !this.mutes[kind]); return this.mutes[kind]; }
  resetMix() { // mixagem de fábrica
    this.volumes = { master: 0.9, music: 0.9, sfx: 0.9, monitor: 0.35 };
    this.mutes = { master: false, music: false, sfx: false, monitor: false };
    this.applyVolumes();
    App.ui?.syncAudioUI();
  }

  // ---------- faixas (arquivos locais) ----------
  async addTrack(file) {
    const rec = await App.storage.putAsset(file, 'audio', { name: file.name });
    this.addTrackRef({ id: uid('tr'), name: file.name.replace(/\.[^.]+$/, ''), hash: rec.hash, vol: 1 });
  }
  // referência já gravada no IndexedDB (usada pelo painel em janela separada,
  // que grava o asset pela própria conexão e manda só o registro)
  addTrackRef(ref) {
    this.tracks.push({ id: ref.id, name: ref.name, hash: ref.hash, vol: ref.vol ?? 1 });
    this._persistAudio();
    App.ui?.rebuildAudioList('tracks');
  }
  _persistAudio() { // lista de faixas, efeitos e grupos ambiente salva na campanha (excluir antes só valia até recarregar)
    App.state.campaign.audio = App.state.campaign.audio || { tracks: [], sfx: [] };
    App.state.campaign.audio.tracks = this.tracks.map(t => ({ id: t.id, name: t.name, hash: t.hash, vol: t.vol ?? 1 }));
    App.state.campaign.audio.sfx = this.sfx.map(s => ({ id: s.id, name: s.name, hash: s.hash, vol: s.vol ?? 1 }));
    App.state.campaign.audio.ambient = this.ambient.map(g => ({ id: g.id, name: g.name, sfxIds: [...g.sfxIds], minSec: g.minSec, maxSec: g.maxSec, mode: g.mode, on: g.on, volMin: g.volMin, volMax: g.volMax }));
    App.state.markDirty();
  }
  removeTrack(i) {
    if (i < 0 || i >= this.tracks.length) return;
    this.tracks.splice(i, 1);
    if (this.current === i) this.current = -1; else if (this.current > i) this.current--; // o índice da faixa tocando acompanha a lista
    this._persistAudio();
  }
  removeSfx(id) {
    this.sfx = this.sfx.filter(x => x.id !== id);
    let pruned = false; // som saiu da lista → sai também dos grupos ambiente
    for (const g of this.ambient) if (g.sfxIds.includes(id)) { g.sfxIds = g.sfxIds.filter(x => x !== id); pruned = true; }
    this._persistAudio();
    if (pruned) App.ui?.rebuildAudioList('ambient');
  }
  trackUrl(i) { return App.assets.getUrlSync(this.tracks[i].hash); }
  setTrackVol(i, v) { // volume individual da faixa (se for a que está tocando, ajusta na hora)
    const t = this.tracks[i]; if (!t) return;
    t.vol = v;
    this._persistAudio();
    const elx = this._els[this._activeEl];
    if (this.current === i && elx?._gain && this.ctx) {
      elx._gain.gain.cancelScheduledValues(this.ctx.currentTime);
      elx._gain.gain.setTargetAtTime(Math.max(0.0001, v), this.ctx.currentTime, 0.25);
    }
    App.ui?.syncAudioUI();
  }

  async play(i) {
    const seq = this._playSeq = (this._playSeq || 0) + 1; // só o pedido mais recente conclui a troca
    const ctx = await this.ensureCtx();
    if (ctx.state === 'suspended') await ctx.resume();
    if (i < 0 || i >= this.tracks.length) return;
    const url = await App.assets.getUrl(this.tracks[i].hash);
    if (seq !== this._playSeq) return;
    const idx = 1 - this._activeEl;
    const prev = this._els[this._activeEl];
    const nextEl = this._els[idx];
    if (!nextEl) {
      const a = new Audio(); a.crossOrigin = 'anonymous';
      this._els[idx] = a;
    }
    const el = this._els[idx];
    el.src = url;
    el.loop = this.repeat && this.tracks.length === 1;
    el.onended = () => { if (this.repeat || this.shuffle) this.next(); else this.broadcastState(); };
    const src = el._src || (el._src = this.ctx.createMediaElementSource(el));
    const tv = Math.max(0.0001, this.tracks[i].vol ?? 1); // alvo do crossfade = volume da faixa
    if (!el._gain) { // a cadeia nasce com ganho (sem "estalo" de volume cheio no início)
      el._gain = this.ctx.createGain(); el._gain.gain.value = 0.0001;
      src.connect(el._gain); el._gain.connect(this.musicGain);
    }
    clearTimeout(el._pauseT); // um pause agendado de uma troca anterior não pode calar esta faixa
    el._gain.gain.cancelScheduledValues(this.ctx.currentTime);
    el._gain.gain.setValueAtTime(0.0001, this.ctx.currentTime);
    el.volume = 1;
    try { await el.play(); } catch (e) {}
    if (seq !== this._playSeq) return;
    const t = this.ctx.currentTime;
    el._gain.gain.setValueAtTime(0.0001, t);
    el._gain.gain.linearRampToValueAtTime(tv, t + 2); // fade in / crossfade 2 s
    if (prev && !prev.paused) {
      if (prev._gain) { prev._gain.gain.cancelScheduledValues(t); prev._gain.gain.setValueAtTime(prev._gain.gain.value, t); prev._gain.gain.linearRampToValueAtTime(0.0001, t + 2); }
      clearTimeout(prev._pauseT);
      prev._pauseT = setTimeout(() => { prev.pause(); }, 2100);
    }
    this._activeEl = idx;
    this.current = i;
    this.broadcastState();
    App.ui?.syncAudioUI();
  }
  pause() { const el = this._els[this._activeEl]; if (el) el.pause(); this.broadcastState(); App.ui?.syncAudioUI(); }
  resume() { const el = this._els[this._activeEl]; if (el) el.play().catch(() => {}); this.broadcastState(); App.ui?.syncAudioUI(); }
  playing() { const el = this._els[this._activeEl]; return !!(el && !el.paused); }
  setRepeat(b) { this.repeat = !!b; const elx = this._els[this._activeEl]; if (elx) elx.loop = this.repeat && this.tracks.length === 1; }
  setShuffle(b) { this.shuffle = !!b; }
  // progresso da faixa atual (para o painel em janela separada)
  progress() {
    const elx = this._els[this._activeEl];
    if (!elx || !elx.src || !isFinite(elx.duration) || elx.duration <= 0) return null;
    return { pos: elx.currentTime, dur: elx.duration };
  }
  levels() { return { master: this.levelOf('master'), music: this.levelOf('music'), sfx: this.levelOf('sfx') }; }
  pauseMusic() { if (this.playing()) { this._pausedByBreak = true; this.pause(); } } // usado pela pausa do intervalo
  resumeMusic() { if (this._pausedByBreak) { this._pausedByBreak = false; this.resume(); } } // só retoma o que o intervalo pausou
  next() {
    if (!this.tracks.length) return;
    let i;
    if (this.shuffle) i = Math.floor(Math.random() * this.tracks.length);
    else i = (this.current + 1) % this.tracks.length;
    this.play(i);
  }
  prevTrack() { if (this.tracks.length) this.play((this.current - 1 + this.tracks.length) % this.tracks.length); }

  // ---------- efeitos ----------
  async addSfx(file) {
    const rec = await App.storage.putAsset(file, 'audio', { name: file.name });
    this.addSfxRef({ id: uid('sfx'), name: file.name.replace(/\.[^.]+$/, ''), hash: rec.hash });
  }
  addSfxRef(ref) { // idem addTrackRef: registro de asset já gravado
    this.sfx.push({ id: ref.id, name: ref.name, hash: ref.hash, vol: ref.vol ?? 1 });
    this._persistAudio();
    App.ui?.rebuildAudioList('sfx');
  }
  async playSfx(id, vol) { // vol: multiplicador opcional 0–1 (variação de volume dos sons ambiente)
    const ctx = await this.ensureCtx();
    if (ctx.state === 'suspended') await ctx.resume();
    const s = this.sfx.find(x => x.id === id); if (!s) return;
    if (!s.buf) {
      const rec = await App.storage.getAsset(s.hash);
      if (!rec) return;
      s.buf = await ctx.decodeAudioData(await rec.blob.arrayBuffer());
    }
    const src = ctx.createBufferSource();
    src.buffer = s.buf;
    const g = ctx.createGain(); // ganho da fonte: 1 normal, menor quando o ambiente sorteia volume baixo
    const own = Math.min(1.4, Math.max(0, s.vol ?? 1)); // volume do próprio efeito (chip de volume no cartão)
    g.gain.value = own * ((vol === undefined || vol === null) ? 1 : Math.min(1, Math.max(0, +vol || 0)));
    src.connect(g); g.connect(this.sfxGain);
    (this._sfxSrc ||= new Set()).add(src);
    src.onended = () => this._sfxSrc.delete(src);
    src.start();
  }
  setSfxVol(id, v) { const s = this.sfx.find(x => x.id === id); if (!s) return; s.vol = Math.min(1.4, Math.max(0.1, +v || 1)); this._persistAudio(); }
  stopAllSfx() { for (const src of [...(this._sfxSrc || [])]) { try { src.stop(); } catch (e) {} } this._sfxSrc?.clear(); }
  // mover uma faixa na lista (a faixa que está tocando continua marcada)
  moveTrack(i, dir) {
    const j = i + dir;
    if (i < 0 || j < 0 || i >= this.tracks.length || j >= this.tracks.length) return false;
    [this.tracks[i], this.tracks[j]] = [this.tracks[j], this.tracks[i]];
    if (this.current === i) this.current = j; else if (this.current === j) this.current = i;
    this._persistAudio();
    return true;
  }
  // SILÊNCIO TOTAL: some com tudo em ~0,6 s (a rádio também, pois sai do mesmo barramento) — música pausada, efeitos e
  // grupos ambiente parados, sons de token parados. O volume volta ao normal logo depois, sem estourar o próximo som.
  panic() {
    const ctx = this.ctx;
    if (ctx && this.master) { try { this.master.gain.cancelScheduledValues(ctx.currentTime); this.master.gain.setTargetAtTime(0, ctx.currentTime, 0.15); } catch (e) {} }
    this.ambientStopAll();
    clearTimeout(this._panicT);
    this._panicT = setTimeout(() => {
      if (this.playing()) this.pause();
      this.stopAllSfx();
      App.spatial?.stopAll?.();
      try { this.master?.gain.cancelScheduledValues(this.ctx.currentTime); } catch (e) {}
      this.applyVolumes();
      App.ui?.syncAudioUI?.();
    }, ctx ? 650 : 0);
  }

  // ---------- sons ambiente (tocam sozinhos em intervalos sorteados) ----------
  // Cada grupo tem um conjunto de efeitos do soundboard, um intervalo min–max em
  // segundos, um modo de escolha e uma faixa de volume em %. Ao ligar, espera o
  // 1º intervalo sorteado, toca um som, sorteia o volume e o próximo intervalo —
  // e assim vai (tudo pelo barramento de efeitos: se a transmissão estiver
  // ligada, os jogadores ouvem junto).
  _ambSanitize(g) {
    let min = Math.max(1, Math.round(+g.minSec || 40));
    let max = Math.max(1, Math.round(+g.maxSec || 60));
    if (min > max) [min, max] = [max, min];
    let vmin = Math.min(100, Math.max(1, Math.round(+g.volMin || 70))); // faixa de volume: variação a cada tocar
    let vmax = Math.min(100, Math.max(1, Math.round(+g.volMax || 100)));
    if (vmin > vmax) [vmin, vmax] = [vmax, vmin];
    return {
      id: g.id || uid('amb'),
      name: String(g.name || 'Ambiente').slice(0, 40),
      sfxIds: (Array.isArray(g.sfxIds) ? g.sfxIds : []).filter((x) => typeof x === 'string'),
      minSec: Math.min(min, 3600), maxSec: Math.min(max, 3600),
      mode: g.mode in AMB_MODES ? g.mode : 'norepeat',
      on: !!g.on,
      volMin: vmin, volMax: vmax,
    };
  }
  // troca a lista inteira (carga da campanha / importação): para todos os timers
  // e NÃO auto-toca — o mestre religa o que quiser (evita som surpresa no reload)
  setAmbientList(list) {
    for (const t of this._ambTimers.values()) clearTimeout(t);
    this._ambTimers.clear(); this._ambLast.clear(); this._ambSeq.clear();
    this.ambient = (list || []).map((g) => ({ ...this._ambSanitize(g), on: false }));
    this._persistAudio();
    App.ui?.rebuildAudioList('ambient');
  }
  ambientAdd(g) {
    const grp = this._ambSanitize({ ...g, on: false });
    this.ambient.push(grp);
    this._persistAudio();
    App.ui?.rebuildAudioList('ambient');
    return grp;
  }
  ambientUpdate(id, patch) {
    const g = this.ambient.find((x) => x.id === id); if (!g) return;
    Object.assign(g, this._ambSanitize({ ...g, ...patch, id }));
    this._persistAudio();
    if (g.on) this._ambSchedule(g); // grupo ligado: reinicia o intervalo com os valores novos
    App.ui?.rebuildAudioList('ambient');
    return g;
  }
  ambientRemove(id) {
    this._ambStopTimer(id);
    this.ambient = this.ambient.filter((g) => g.id !== id);
    this._persistAudio();
    App.ui?.rebuildAudioList('ambient');
  }
  ambientToggle(id, on) {
    const g = this.ambient.find((x) => x.id === id); if (!g) return;
    g.on = on === undefined ? !g.on : !!on;
    if (g.on) {
      if (!g.sfxIds.length) {
        g.on = false;
        App.ui?.toast('Este grupo não tem sons — edite-o e escolha quais efeitos ele toca.', 'warn', 4200);
        App.ui?.rebuildAudioList('ambient');
        return;
      }
      this._ambSchedule(g);
    } else this._ambStopTimer(id);
    this._persistAudio();
    App.ui?.rebuildAudioList('ambient');
  }
  ambientStopAll() {
    for (const g of this.ambient) { g.on = false; this._ambStopTimer(g.id); }
    this._persistAudio();
    App.ui?.rebuildAudioList('ambient');
  }
  _ambStopTimer(id) { const t = this._ambTimers.get(id); if (t) clearTimeout(t); this._ambTimers.delete(id); }
  _ambSchedule(g) { // próxima tocada após um intervalo sorteado entre min e max
    this._ambStopTimer(g.id);
    const ms = (g.minSec + Math.random() * (g.maxSec - g.minSec)) * 1000;
    this._ambTimers.set(g.id, setTimeout(() => this._ambFire(g.id), ms));
  }
  _ambPick(g) {
    const ids = g.sfxIds.filter((id) => this.sfx.some((s) => s.id === id)); // só ids que ainda existem
    if (!ids.length) return null;
    if (ids.length === 1) return ids[0];
    if (g.mode === 'sequence') {
      const i = ((this._ambSeq.get(g.id) ?? -1) + 1) % ids.length;
      this._ambSeq.set(g.id, i);
      return ids[i];
    }
    if (g.mode === 'random') return ids[Math.floor(Math.random() * ids.length)];
    // sem repetir: sorteia evitando o último tocado
    const last = this._ambLast.get(g.id);
    let pool = ids.filter((id) => id !== last);
    if (!pool.length) pool = ids;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  _ambFire(id) {
    const g = this.ambient.find((x) => x.id === id);
    if (!g || !g.on) return;
    const sfxId = this._ambPick(g);
    if (!sfxId) { // ficou sem sons válidos: pausa o grupo e avisa
      g.on = false; this._ambStopTimer(g.id); this._persistAudio();
      App.ui?.toast(`Grupo "${g.name}" pausado: os sons dele saíram da lista de efeitos.`, 'warn', 5000);
      App.ui?.rebuildAudioList('ambient');
      return;
    }
    this._ambLast.set(g.id, sfxId);
    // volume sorteado na faixa do grupo: cada tocar soa mais alto ou mais baixo
    // (trovão perto, trovão longe) — evita a monotonia do mesmo nível sempre
    this.playSfx(sfxId, (g.volMin + Math.random() * (g.volMax - g.volMin)) / 100);
    this._ambSchedule(g);
  }

  // ---------- captura de aba/sistema ----------
  async captureTab() {
    const ctx = await this.ensureCtx();
    if (this._capture) { this.stopCapture(); return; }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      stream.getVideoTracks().forEach(t => t.stop());
      if (!stream.getAudioTracks().length) { App.ui?.toast('Nenhum áudio na captura — marque "compartilhar áudio da aba" (Chrome/Edge).', 'warn', 5000); stream.getTracks().forEach(t => t.stop()); return; }
      this._capture = stream;
      this._captureSrc = ctx.createMediaStreamSource(stream);
      this._captureSrc.connect(this.captureGain);
      App.ui?.toast('Captura de aba ativa.', 'ok');
      App.ui?.syncAudioUI();
    } catch (e) { App.ui?.toast('Captura cancelada ou não suportada neste navegador.', 'warn'); }
  }
  stopCapture() {
    if (this._capture) { this._capture.getTracks().forEach(t => t.stop()); this._capture = null; this._captureSrc?.disconnect(); App.ui?.syncAudioUI(); }
  }

  // ---------- transmissão ----------
  setTransmit(on) {
    this.transmitOn = on;
    this.ensureCtx().then(() => {
      try {
        if (on) this.master.connect(this.msd);
        else this.master.disconnect(this.msd);
      } catch (e) {}
      this.broadcastState();
      App.ui?.syncAudioUI();
    });
  }
  setBitrate(b) {
    App.state.campaign.settings.radioBitrate = b;
    App.state.markDirty();
    App.net?.setBitrate?.(b);
    App.ui?.toast(`Rádio a ${b / 1000} kbps por jogador.`, 'info');
  }
  broadcastState() { if (App.state.isHost) App.state.broadcast(this.stateMsg()); }
  stateMsg() {
    const mic = App.mic ? { on: App.mic.on } : null;
    return { k: 'audio.state', transmit: this.transmitOn && this.playing(), track: this.tracks[this.current]?.name || null, capturing: !!this._capture, mic };
  }
  level() {
    return this.levelOf('master');
  }
  levelOf(kind) { // medidor por canal: master = o que sai; music/sfx = produção do barramento
    const m = this._meters?.[kind];
    if (!m || !m.an || typeof m.an.getByteFrequencyData !== 'function') return 0;
    m.an.getByteFrequencyData(m.data);
    let sum = 0; for (const v of m.data) sum += v;
    return (m.data.length ? sum / m.data.length : 0) / 255;
  }
  onSceneChange() { /* a rádio continua entre cenas */ }

  // ---------- cliente ----------
  // toca; se o navegador bloquear (autoplay), tenta de novo no próximo toque/tecla
  _playWhenAllowed(a) {
    a.play().catch(() => {
      if (a._retry) return;
      a._retry = () => { a.play().then(() => { for (const ev of ['pointerdown', 'keydown']) document.removeEventListener(ev, a._retry, true); a._retry = null; }).catch(() => {}); };
      for (const ev of ['pointerdown', 'keydown']) document.addEventListener(ev, a._retry, true);
    });
  }
  setRadioStream(stream) {
    if (this.radioEl) { this.radioEl.srcObject = stream; this._playWhenAllowed(this.radioEl); return; }
    const a = new Audio();
    a.srcObject = stream; a.volume = this.radioVol; a.muted = this.radioMuted; a.autoplay = true;
    this._playWhenAllowed(a);
    this.radioEl = a;
  }
  setRadioVolume(v) { this.radioVol = v; if (this.radioEl) this.radioEl.volume = v; }
  setRadioMuted(m) { this.radioMuted = m; if (this.radioEl) this.radioEl.muted = m; }
  // voz do mestre (stream separada da rádio — volume próprio)
  setVoiceStream(stream) {
    this.voicePresent = true;
    if (this.voiceEl) { this.voiceEl.srcObject = stream; this._playWhenAllowed(this.voiceEl); return; }
    const a = new Audio();
    a.srcObject = stream; a.volume = this.voiceVol; a.muted = this.voiceMuted; a.autoplay = true;
    this._playWhenAllowed(a);
    this.voiceEl = a;
  }
  setVoiceVolume(v) { this.voiceVol = v; if (this.voiceEl) this.voiceEl.volume = v; }
  setVoiceMuted(m) { this.voiceMuted = m; if (this.voiceEl) this.voiceEl.muted = m; }
  playLocalWarn() {
    try {
      const ctx = this._warnCtx || (this._warnCtx = new (window.AudioContext || window.webkitAudioContext)());
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.15;
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + 0.18);
      setTimeout(() => { const o2 = ctx.createOscillator(); o2.frequency.value = 660; o2.connect(g); o2.start(); o2.stop(ctx.currentTime + 0.18); }, 220);
    } catch (e) {}
  }
}
