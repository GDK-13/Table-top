// audiobridge.js — ponte na janela principal para o painel de áudio em janela separada
// (audio.html). O motor de áudio continua aqui; a janela separada é um controle
// remoto que envia comandos e recebe snapshots + ticks (progresso/medidores).
import { App } from './util.js';
import { RBus } from './rbus.js';

const LOOP_MS = 350;      // um laço: tick + varredura de mudanças
const PEER_TIMEOUT = 5000; // sem ping do painel remoto por 5 s → descarta

export class AudioBridge {
  constructor() {
    this.bus = new RBus(App.main.winId);
    this.peers = new Map();  // popId -> lastSeen
    this._lastSig = null;
    this._timer = null;
    this._origToast = null;
    this.CMDS = {
      // ----- mestre: faixas -----
      play: (i) => App.audio.play(i),
      pause: () => App.audio.pause(),
      resume: () => App.audio.resume(),
      next: () => App.audio.next(),
      prevTrack: () => App.audio.prevTrack(),
      setRepeat: (b) => App.audio.setRepeat(!!b),
      setShuffle: (b) => App.audio.setShuffle(!!b),
      setVolume: (kind, v) => App.audio.setVolume(kind, v),
      setMute: (kind, b) => App.audio.setMute(kind, !!b),
      resetMix: () => App.audio.resetMix(),
      setTrackVol: (i, v) => App.audio.setTrackVol(i, v),
      removeTrack: (i) => { App.audio.removeTrack(i); App.ui?.rebuildAudioList('tracks'); App.ui?.syncAudioUI(); },
      removeSfx: (id) => { App.audio.removeSfx(id); App.ui?.rebuildAudioList('sfx'); },
      playSfx: (id) => App.audio.playSfx(id),
      ambientAdd: (g) => App.audio.ambientAdd(g),
      ambientUpdate: (id, patch) => App.audio.ambientUpdate(id, patch),
      ambientRemove: (id) => App.audio.ambientRemove(id),
      ambientToggle: (id, on) => App.audio.ambientToggle(id, !!on),
      addTrackRef: (ref) => App.audio.addTrackRef(ref),
      addSfxRef: (ref) => App.audio.addSfxRef(ref),
      // ----- mestre: transmissão -----
      setTransmit: (b) => App.audio.setTransmit(!!b),
      setBitrate: (b) => App.audio.setBitrate(b),
      captureTab: () => App.audio.captureTab(),
      spatialStop: (id) => App.spatial.stop(id),
      spatialStopAll: () => App.spatial.stopAll(),
      // ----- mestre: microfone -----
      micToggle: () => App.mic?.toggle(),
      micSetGain: (v) => App.mic?.setGain(+v),
      micSetMute: (b) => App.mic?.setMute(!!b),
      micSetMonitor: (v) => App.mic?.setMonitor(+v),
      micSetOpt: (k, b) => App.mic?.setOpt(k, !!b),
      micSetDevice: (id) => App.mic?.setDevice(id || null),
      micPTT: (down) => (down ? App.mic?.pttDown() : App.mic?.pttUp()),
      // ----- jogador -----
      setRadioVolume: (v) => App.audio.setRadioVolume(v),
      setRadioMuted: (m) => App.audio.setRadioMuted(!!m),
      setVoiceVolume: (v) => App.audio.setVoiceVolume(+v),
      setVoiceMuted: (m) => App.audio.setVoiceMuted(!!m),
      spatialSetVolume: (v) => App.spatial.setVolume(v),
      spatialSetMuted: (m) => App.spatial.setMuted(!!m),
      spatialSetMode: (m) => App.spatial.setMode(m),
      spatialIndicator: (b) => { App.spatial.settings.indicator = !!b; App.spatial._refreshIndicator(); },
    };
  }

  start() {
    this.bus.on((m) => this._onMsg(m));
    this._timer = setInterval(() => this._loop(), LOOP_MS);
    // avisos da janela principal (captura, bitrate…) reaparecem no painel remoto
    if (App.ui && !this._origToast) {
      this._origToast = App.ui.toast.bind(App.ui);
      App.ui.toast = (msg, type = 'info', ms = 2600) => { this._origToast(msg, type, ms); this.toast(msg, type, ms); };
    }
  }
  stop() { clearInterval(this._timer); this._timer = null; }

  // abre o painel em janela separada (popup no desktop, aba no celular)
  openPop() {
    const role = App.state.isHost ? 'host' : 'client';
    const url = new URL('audio.html', location.href);
    url.searchParams.set('win', App.main.winId);
    url.searchParams.set('role', role);
    // nome fixo por papel: abrir de novo foca a janela existente (e renavega com o win atual)
    const w = window.open(url.href, 'vtt-audio-pop-' + role, 'popup=yes,width=430,height=780');
    if (!w) App.ui?.toast('O navegador bloqueou a janela separada — permita pop-ups e tente de novo.', 'warn', 4200);
    return w;
  }

  toast(msg, type = 'info', ms = 2600) { for (const id of this.peers.keys()) this.bus.send(id, { t: 'toast', msg, type, ms }); }

  _onMsg(m) {
    switch (m.t) {
      case 'hello':
        this.peers.set(m.from, Date.now());
        this._lastSig = null; // força snapshot completo
        this._pushAll(m.from);
        break;
      case 'ping': this.peers.set(m.from, Date.now()); break;
      case 'bye': this.peers.delete(m.from); break;
      case 'cmd': {
        const fn = this.CMDS[m.fn];
        if (typeof fn === 'function') {
          try { fn(...(m.args || [])); } catch (e) { console.warn('audiobridge cmd', m.fn, e); }
        }
        this.peers.set(m.from, Date.now());
        this._pushAll(m.from); // resposta imediata (o laço cobre o resto)
        break;
      }
    }
  }

  _pushAll(to) {
    const snap = this.snapshot();
    this._lastSig = JSON.stringify(snap);
    this.bus.send(to, { t: 'snap', s: snap });
    this.bus.send(to, this.tick());
  }

  _loop() {
    if (!this.peers.size) return;
    const now = Date.now();
    for (const [id, last] of this.peers) if (now - last > PEER_TIMEOUT) this.peers.delete(id);
    if (!this.peers.size) { this._lastSig = null; return; }
    const tick = this.tick();
    let snap = null;
    const sig = JSON.stringify(this.snapshot());
    if (sig !== this._lastSig) { this._lastSig = sig; snap = this.snapshot(); }
    for (const id of this.peers.keys()) {
      this.bus.send(id, tick);
      if (snap) this.bus.send(id, { t: 'snap', s: snap });
    }
  }

  // ---------- estado serializável ----------
  snapshot() {
    if (!App.state.isHost) {
      const v = App.state.view?.audio;
      return {
        role: 'client',
        radio: { vol: App.audio.radioVol, muted: App.audio.radioMuted, track: v?.track || null, transmit: !!v?.transmit, mic: v?.mic || null },
        voice: { vol: App.audio.voiceVol, muted: App.audio.voiceMuted, present: !!App.audio.voicePresent },
        spatial: { ...App.spatial.settings },
      };
    }
    const A = App.audio;
    return {
      role: 'host',
      tracks: A.tracks.map(t => ({ id: t.id, name: t.name, hash: t.hash, vol: t.vol ?? 1 })),
      sfx: A.sfx.map(s => ({ id: s.id, name: s.name, hash: s.hash })),
      ambient: (A.ambient || []).map(g => ({ id: g.id, name: g.name, sfxIds: [...(g.sfxIds || [])], minSec: g.minSec, maxSec: g.maxSec, mode: g.mode, on: !!g.on, volMin: g.volMin, volMax: g.volMax })),
      current: A.current, repeat: !!A.repeat, shuffle: !!A.shuffle,
      volumes: { ...A.volumes }, mutes: { ...A.mutes },
      transmitOn: !!A.transmitOn, capturing: !!A._capture,
      bitrate: App.state.campaign.settings.radioBitrate,
      playing: A.playing(),
      mic: App.mic ? { ...App.mic.state() } : null,
      spatial: this.spatialSnap(),
    };
  }

  spatialSnap() {
    if (!App.state.isHost || !App.spatial) return [];
    const tokens = App.state.scene()?.tokens || [];
    const out = [];
    for (const [instId, inst] of App.spatial.active) {
      const tk = tokens.find(t => t.id === inst.tokenId);
      const rows = [];
      for (const [connId, r] of (App.spatial.lastAudit.get(instId) || new Map())) {
        rows.push({ connId, name: App.state.part(connId)?.name || 'Jogador', audible: !!r.audible, vol: r.vol || 0, cutoff: r.cutoff || 0 });
      }
      out.push({ id: instId, tokenId: inst.tokenId, tokenName: tk?.name || 'Som', loop: !!inst.loop, rows });
    }
    return out;
  }

  // tick: progresso, medidores e heartbeat para cada painel remoto
  tick() {
    if (!App.state.isHost) return { t: 'tick' };
    const A = App.audio;
    const p = A.progress?.() || null;
    return {
      t: 'tick',
      playing: A.playing(),
      pos: p ? +p.pos.toFixed(2) : null,
      dur: p ? +p.dur.toFixed(2) : 0,
      levels: { ...(A.levels?.() || { master: 0, music: 0, sfx: 0 }), mic: App.mic?.level() || 0 },
    };
  }
}
