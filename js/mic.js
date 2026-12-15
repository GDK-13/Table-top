// mic.js — microfone do mestre: captura com escolha de dispositivo (p.ex. "VoiceMeeter
// Output" ou o microfone virtual do Voicemod, que aparecem como entrada depois da
// permissão) e transmissão aos jogadores numa stream própria (separada da rádio —
// cada lado controla o volume). Efeitos de voz ficam POR FORA do VTT: use o app que
// preferir e aponte a entrada aqui para o microfone virtual dele — o áudio chega
// pronto e é repassado puro. Os filtros do navegador (eco/ruído/AGC) ficam
// DESLIGADOS por padrão: captura pura é o certo para áudio já processado; quem usa
// fone comum pode ligar.
import { App } from './util.js';

export class MicEngine {
  constructor() {
    this.on = false;
    this.gain = 1;          // 0–2 (200%)
    this.muted = false;
    this.monitor = 0;       // 0–1 ouvir a si mesmo (cuidado com microfonia)
    this.opts = { ec: false, ns: false, agc: false };
    this.deviceId = null;   // null = padrão do sistema
    this.devices = [];      // [{deviceId,label}] — populado após a 1ª permissão
    this.error = null;
    this._stream = null; this._src = null;
    // grafo fixo (criado no 1º enable e mantido: a track do msd nunca muda → sem renegociação)
    this._in = null; this._out = null; this._msd = null; this._an = null; this._mon = null;
    this._data = null;
    this._pttHeld = false;
    this._busy = false;
    this._loadPrefs();
  }

  async _loadPrefs() {
    try {
      const p = await App.storage.kvGet('micPrefs');
      if (p) {
        this.gain = typeof p.gain === 'number' ? p.gain : 1;
        this.muted = !!p.muted;
        this.monitor = typeof p.monitor === 'number' ? p.monitor : 0;
        this.opts = { ec: !!p.ec, ns: !!p.ns, agc: !!p.agc };
        this.deviceId = p.deviceId || null;
      }
    } catch (e) {}
  }
  _savePrefs() {
    try {
      App.storage.kvSet('micPrefs', { gain: this.gain, muted: this.muted, monitor: this.monitor, ec: this.opts.ec, ns: this.opts.ns, agc: this.opts.agc, deviceId: this.deviceId });
    } catch (e) {}
  }

  get ctx() { return App.audio?.ctx || null; }

  // lista de entradas (labels só aparecem depois da permissão de microfone)
  async listDevices() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      this.devices = all.filter((d) => d.kind === 'audioinput').map((d) => ({ deviceId: d.deviceId, label: d.label || 'Entrada de áudio' }));
    } catch (e) { this.devices = []; }
    return this.devices;
  }

  async toggle() { return this.on ? this.disable() : this.enable(); }

  async enable() {
    if (this.on || this._busy) return true;
    this._busy = true; this.error = null;
    try {
      const ctx = await App.audio.ensureCtx();
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
      if (!this._msd) this._buildGraph(ctx);
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: this._constraints() }); }
      catch (e) {
        // entrada salva (USB, mesa virtual…) não está mais disponível: cai para o padrão em vez de travar
        if (!this.deviceId || !['OverconstrainedError', 'NotFoundError'].includes(e?.name)) throw e;
        this.deviceId = null; this._savePrefs();
        stream = await navigator.mediaDevices.getUserMedia({ audio: this._constraints() });
        App.ui?.toast('A entrada de microfone salva não está disponível — usando o padrão do sistema.', 'warn', 4200);
      }
      this._attachStream(stream);
      this.on = true;
      await this.listDevices();
      // preferência salva não existe mais? volta para o padrão e avisa
      if (this.deviceId && this.deviceId !== 'default' && !this.devices.some((d) => d.deviceId === this.deviceId)) {
        this.deviceId = this._stream.getAudioTracks()[0]?.getSettings?.().deviceId || null;
      }
      this._applyOutGain(0.04); // abre com fade curto
      App.net?.setVoiceStream?.(this._msd.stream, 48000); // idempotente: só cria as chamadas 1ª vez
      this._broadcast();
      App.ui?.syncAudioUI();
      return true;
    } catch (e) {
      this.error = e?.name === 'NotAllowedError' ? 'Permissão negada — libere o microfone no cadeado da barra de endereço.' : `Não foi possível abrir o microfone (${e?.name || e}).`;
      App.ui?.toast(this.error, 'err', 5200);
      return false;
    } finally { this._busy = false; }
  }

  disable() {
    if (!this.on) return;
    const src = this._src, stream = this._stream; // o que ESTA desativação encerra (ligar logo em seguida cria outro)
    this.on = false; // antes do fade: _applyOutGain só silencia a saída quando on é false (antes cortava seco e estalava)
    this._applyOutGain(0.06).then(() => {
      try { src?.disconnect(); } catch (e) {}
      stream?.getTracks().forEach((t) => t.stop());
      if (this._src === src) this._src = null;
      if (this._stream === stream) this._stream = null;
    });
    this._broadcast();
    App.ui?.syncAudioUI();
  }

  _buildGraph(ctx) {
    this._in = ctx.createGain(); this._in.gain.value = this.gain;
    // voz sempre mono centrada: interfaces/mics estéreo costumam ter sinal só no canal esquerdo (ou direito);
    // fixar 1 canal faz a mixagem (L+R)/2 e o destino duplica igual nos dois lados
    this._in.channelCount = 1; this._in.channelCountMode = 'explicit'; this._in.channelInterpretation = 'speakers';
    this._out = ctx.createGain(); this._out.gain.value = 0;
    this._msd = ctx.createMediaStreamDestination();
    this._an = ctx.createAnalyser(); this._an.fftSize = 256;
    this._data = new Uint8Array(this._an.frequencyBinCount);
    this._mon = ctx.createGain(); this._mon.gain.value = this.monitor;
    this._in.connect(this._out);         // captura → saída (pura, sem efeitos)
    this._out.connect(this._msd);        // o que sai vai para os jogadores
    this._out.connect(this._an);         // e para o medidor/monitor
    this._an.connect(this._mon);
    this._mon.connect(ctx.destination);
  }

  _attachStream(stream) {
    const ctx = this.ctx;
    if (this._src) { try { this._src.disconnect(); } catch (e) {} }
    this._stream?.getTracks().forEach((t) => t.stop());
    this._stream = stream;
    for (const tr of stream.getAudioTracks?.() || []) {
      tr.onended = () => { // dispositivo desconectado no meio da sessão
        if (this._stream !== stream || !this.on) return;
        App.ui?.toast('O microfone foi desconectado.', 'warn', 4200);
        this.disable();
      };
    }
    this._src = ctx.createMediaStreamSource(stream);
    this._src.connect(this._in);
  }

  _constraints() {
    const c = { echoCancellation: this.opts.ec, noiseSuppression: this.opts.ns, autoGainControl: this.opts.agc, channelCount: { ideal: 1 } };
    if (this.deviceId && this.deviceId !== 'default') c.deviceId = { exact: this.deviceId };
    return c;
  }

  // troca de dispositivo/filtros: recaptura mantendo o mesmo grafo (track do msd não muda)
  async _recapture() {
    if (!this.on || this._busy) return;
    this._busy = true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: this._constraints() });
      this._attachStream(stream);
      await this.listDevices();
      App.ui?.syncAudioUI();
    } catch (e) {
      this.error = `Não foi possível abrir o microfone (${e?.name || e}).`;
      App.ui?.toast(this.error, 'err', 4200);
    } finally { this._busy = false; }
  }

  // ---------- controles ----------
  setGain(v) { this.gain = v; this._savePrefs(); if (this._in && this.ctx) this._in.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  setMute(b) {
    this.muted = !!b; this._savePrefs();
    this._applyOutGain(0.04);
    App.ui?.syncAudioUI();
  }
  setMonitor(v) { this.monitor = v; this._savePrefs(); if (this._mon && this.ctx) this._mon.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05); }
  setOpt(key, b) { // eco/ruído/AGC: mudou → recaptura (o navegador aplica na captura)
    if (!(key in this.opts)) return;
    this.opts[key] = !!b; this._savePrefs();
    if (this.on) this._recapture();
    App.ui?.syncAudioUI();
  }
  setDevice(id) {
    if (id === this.deviceId) return;
    this.deviceId = id || null; this._savePrefs();
    if (this.on) this._recapture();
    App.ui?.syncAudioUI();
  }
  // "segurar para falar": com o mic no mudo, segurar abre e soltar fecha
  pttDown() { if (!this.on || !this.muted || this._pttHeld) return; this._pttHeld = true; this._applyOutGain(0.03); }
  pttUp() { if (!this._pttHeld) return; this._pttHeld = false; if (this.muted) this._applyOutGain(0.05); }

  _applyOutGain(tau = 0.04) {
    if (!this._out || !this.ctx) return Promise.resolve();
    const t = this.ctx.currentTime;
    const target = (this.muted && !this._pttHeld) || !this.on ? 0 : 1;
    this._out.gain.cancelScheduledValues(t);
    this._out.gain.setTargetAtTime(target, t, tau);
    return new Promise((r) => setTimeout(r, tau * 1000 + 60));
  }

  level() {
    if (!this._an) return 0;
    this._an.getByteFrequencyData(this._data);
    let sum = 0; for (const v of this._data) sum += v;
    return (this._data.length ? sum / this._data.length : 0) / 255;
  }

  deviceLabel() { return this.devices.find((d) => d.deviceId === this.deviceId)?.label || 'Padrão do sistema'; }

  // estado para o painel remoto (janela separada)
  state() {
    return {
      on: this.on, gain: this.gain, muted: this.muted,
      monitor: this.monitor, opts: { ...this.opts }, deviceId: this.deviceId,
      devices: this.devices, error: this.error,
    };
  }
  _broadcast() { App.audio?.broadcastState(); } // mic.on viaja no audio.state
}
