// clock.js — relógio de sessão, intervalo e sincronização por carimbo de hora
import { App, formatClock, now } from './util.js';

export class Clock {
  constructor(isHost) {
    this.isHost = isHost;
    this.running = false;
    this.elapsedMs = 0;      // tempo de jogo acumulado
    this._startAt = 0;       // quando o relógio atual começou/continuou
    // intervalo
    this.breakActive = false;
    this.breakEndAt = 0;     // epoch ms (servidor)
    this.breakCountdown = false;
    // cliente
    this._offset = 0;        // serverTime - localTime (aprox.)
    this._rtt = null;
    this._baseMs = 0;        // tempo de jogo recebido do mestre
    this._localStart = 0;   // performance.now() quando o relógio estava rodando
    this._timer = setInterval(() => this._tick(), 500);
    this._zeroWarned = false;
    this._lastState = null;
  }

  // ---------- mestre ----------
  start() { if (!this.running) { this.running = true; this._startAt = now(); this.push(); } }
  stop() { if (this.running) { this.elapsedMs += now() - this._startAt; this.running = false; this.push(); } }
  reset() {
    this.stop();
    const total = this.elapsedMs;
    App.state.campaign.totalTimeMs = (App.state.campaign.totalTimeMs || 0) + total;
    this.elapsedMs = 0; this._startAt = 0;
    App.state.markDirty();
    this.push();
    if (total > 60000) {
      App.ui?.toast('Relógio zerado — bom momento para exportar o backup da campanha.', 'info', 6000);
      if (App.state.campaign.settings.backupOn) App.storage.backupNow('reset');
    }
  }
  elapsed() { return this.elapsedMs + (this.running ? now() - this._startAt : 0); }

  startBreak(minutes) {
    if (!this.breakActive) this._runBeforeBreak = this.running; // lembra se o relógio estava rodando
    this.stop();
    this.breakActive = true;
    this.breakCountdown = minutes > 0;
    this.breakEndAt = minutes > 0 ? now() + minutes * 60000 : 0;
    this._zeroWarned = false;
    if (App.state.campaign.settings.pauseMusicOnBreak) { App.audio?.pauseMusic?.(); App.spatial?.setPaused?.(true); }
    this.push();
    App.ui?.toast(`Mesa em pausa${minutes > 0 ? ` (${minutes} min)` : ''}`, 'info');
  }
  endBreak() {
    this.breakActive = false; this.breakCountdown = false;
    if (this._runBeforeBreak) { this._runBeforeBreak = false; this.start(); } // o relógio volta sozinho se estava rodando
    if (App.state.campaign.settings.pauseMusicOnBreak) { App.audio?.resumeMusic?.(); App.spatial?.setPaused?.(false); }
    this.push();
  }
  breakRemaining() {
    if (!this.breakCountdown) return Infinity;
    return Math.max(0, this.breakEndAt - now());
  }

  stateMsg() {
    return {
      k: 'clock.state', running: this.running,
      elapsedMs: this.elapsed(), serverNow: now(),
      breakActive: this.breakActive, breakEndAt: this.breakEndAt, breakCountdown: this.breakCountdown,
    };
  }
  push() {
    // o tempo da sessão entra no autosave e no .vtt.zip
    if (this.isHost && App.state.campaign) {
      App.state.campaign.sessionMs = this.elapsed();
      App.state.markDirty();
    }
    App.state.broadcast({ ...this.stateMsg() }); App.ui?.refreshClock();
  }

  // ---------- cliente ----------
  onState(msg) {
    if (this.isHost) return;
    this._lastState = msg;
    this.running = msg.running;
    this.elapsedMs = msg.elapsedMs;
    // extrapolação local: sem isso o relógio do jogador congela entre ações do mestre
    this._baseMs = msg.elapsedMs || 0;
    this._localStart = msg.running ? performance.now() : 0;
    this.breakActive = msg.breakActive;
    this.breakEndAt = msg.breakEndAt;
    this.breakCountdown = msg.breakCountdown;
    this._serverNow = msg.serverNow;
    App.ui?.refreshClock();
    App.ui?.refreshBreakBanner();
  }
  onHbEcho(msg) {
    if (this.isHost) return;
    const rtt = now() - msg.t0;
    this._rtt = rtt;
    this._offset = (msg.sv + rtt / 2) - now();
  }
  serverNow() { return this.isHost ? now() : now() + (this._offset || 0); }
  breakRemainingClient() {
    if (!this.breakCountdown) return Infinity;
    return Math.max(0, this.breakEndAt - this.serverNow());
  }

  _tick() {
    // grava o tempo de tempos em tempos: fechar a aba não perde horas de sessão
    if (this.isHost && this.running && App.state.campaign && now() - (this._savedAt || 0) >= 60000) {
      this._savedAt = now();
      App.state.campaign.sessionMs = this.elapsed();
      App.state.markDirty();
    }
    if (this.breakCountdown) {
      const rem = this.isHost ? this.breakRemaining() : this.breakRemainingClient();
      if (rem <= 0 && !this._zeroWarned) {
        this._zeroWarned = true;
        if (!this.isHost) App.audio?.playLocalWarn?.();
        App.ui?.refreshBreakBanner(true);
      }
      App.ui?.refreshBreakBanner();
    }
    if (App.ui) App.ui.refreshClockText();
  }

  display() {
    if (this.breakActive) {
      if (this.breakCountdown) {
        const rem = this.isHost ? this.breakRemaining() : this.breakRemainingClient();
        const m = Math.floor(rem / 60000), s = Math.floor((rem % 60000) / 1000);
        return `${m}:${String(s).padStart(2, '0')}`;
      }
      return 'pausa';
    }
    if (this.isHost) return formatClock(this.elapsed());
    return formatClock(this._baseMs + (this._localStart ? performance.now() - this._localStart : 0));
  }
}
