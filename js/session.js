// session.js — checklist de conexão, queda/reconexão, espectador, reações, backup,
// transferência de assets (asset.*) e modo "Ver como…"
import { App, now, blobToB64, b64ToBlob, throttle } from './util.js';

const CHUNK = 16 * 1024;

// ================= transferência de assets =================
class Assets {
  constructor(isHost) {
    this.isHost = isHost;
    this._imgCache = new Map();  // hash -> HTMLImageElement
    this._urlCache = new Map();  // hash -> objectURL
    this._inflight = new Map();  // hash -> {chunks:[], n, resolve[]}
    this._waiters = new Map();   // hash -> [cb]
    this._requested = new Set();
    this._sendQueue = [];
    this._sending = false;
    this._keys = new Map();     // "connId|hash" -> [onDone] (dedupe de transferências)
  }

  // ---------- imagens (render) ----------
  async getImage(hash) {
    if (!hash) return null;
    if (this._imgCache.has(hash)) return this._imgCache.get(hash);
    const rec = await App.storage.getAsset(hash);
    if (!rec) return null;
    const img = new Image();
    img.src = URL.createObjectURL(rec.blob);
    await img.decode?.().catch?.(() => {}) || new Promise(r => { img.onload = r; img.onerror = r; });
    this._imgCache.set(hash, img);
    App.render?.dirty();
    return img;
  }
  imageSync(hash) { return this._imgCache.get(hash) || null; }
  async getUrl(hash) {
    if (!hash) return '';
    if (this._urlCache.has(hash)) return this._urlCache.get(hash);
    const rec = await App.storage.getAsset(hash);
    if (!rec) return '';
    const u = URL.createObjectURL(rec.blob);
    this._urlCache.set(hash, u);
    return u;
  }
  getUrlSync(hash) { return this._urlCache.get(hash) || ''; }
  async waitAsset(hash, cb) {
    const rec = await App.storage.getAsset(hash);
    if (rec) { cb && cb(); return; }
    if (!this._waiters.has(hash)) this._waiters.set(hash, []);
    this._waiters.get(hash).push(() => cb && cb());
  }

  // ---------- cliente: pede o que falta ----------
  async requestNeeded() {
    if (this.isHost) return;
    const need = [];
    for (const h of App.state.requiredHashes()) {
      if (this._requested.has(h)) continue;
      const rec = await App.storage.getAsset(h);
      if (!rec) { need.push(h); this._requested.add(h); }
      else this._have([h]);
    }
    // variante de mapa pequena também conta como o mesmo hash no cache do cliente
    if (need.length) App.net.send({ k: 'asset.need', hashes: need });
  }
  async _have(hashes) { App.net.send({ k: 'asset.have', hashes }); }

  // ---------- host: envio em blocos com prioridade baixa ----------
  sendAsset(connId, hash, onDone) {
    const key = connId + '|' + hash;
    if (this._keys.has(key)) { if (onDone) this._keys.get(key).push(onDone); return; } // já na fila ou em andamento
    this._keys.set(key, onDone ? [onDone] : []);
    this._sendQueue.push({ connId, hash, key });
    this._pump();
  }
  // snapshot novo chegou: esquece o que foi pedido e não veio (a conexão pode
  // ter caído no meio) e pede de novo tudo o que ainda falta
  onSnapshot() { this._requested.clear(); this.requestNeeded(); }
  async _pump() {
    if (this._sending) return;
    this._sending = true;
    while (this._sendQueue.length) {
      const job = this._sendQueue.shift();
      try { await this._sendOne(job); } catch (e) {}
      const cbs = this._keys.get(job.key) || [];
      this._keys.delete(job.key);
      for (const cb of cbs) { try { cb && cb(); } catch (e) {} }
      await new Promise(r => setTimeout(r, 30)); // prioridade baixa: não atrapalha áudio/movimento
    }
    this._sending = false;
  }
  async _sendOne({ connId, hash }) {
    let rec = await App.storage.getAsset(hash);
    if (!rec && hash.endsWith('-s')) {
      // variante pequena ausente: envia o conteúdo da imagem original com o hash pedido
      const orig = await App.storage.getAsset(hash.slice(0, -2));
      if (orig) rec = { ...orig, hash };
    }
    if (!rec) return;
    const part = App.state.part(connId);
    if (part?.assets.has(hash)) return; // jogador já tem
    const b64 = await blobToB64(rec.blob);
    const raw = b64.split(',')[1];
    const n = Math.ceil(raw.length / CHUNK);
    for (let i = 0; i < n; i++) {
      App.net.send(connId, { k: 'asset.chunk', hash, i, n, d: raw.substr(i * CHUNK, CHUNK) });
      await new Promise(r => setTimeout(r, 12));
    }
  }

  // ---------- cliente: recebe blocos ----------
  async onChunk(msg) {
    let f = this._inflight.get(msg.hash);
    if (!f) { f = { chunks: new Array(msg.n).fill(null), n: msg.n }; this._inflight.set(msg.hash, f); }
    f.chunks[msg.i] = msg.d;
    const done = f.chunks.every(c => c != null);
    const progress = f.chunks.filter(c => c != null).length / f.n;
    App.ui?.setAssetProgress(msg.hash, progress);
    if (!done) return;
    this._inflight.delete(msg.hash);
    const raw = f.chunks.join('');
    const rec = await App.storage.getAsset(msg.hash);
    if (!rec) {
      const bin = b64ToBlob('data:application/octet-stream;base64,' + raw);
      // tipo pela assinatura (primeiros bytes), não pelo hash
      const h = new Uint8Array(await bin.slice(0, 12).arrayBuffer());
      const str = (a, b) => String.fromCharCode(...h.slice(a, b));
      let type = 'application/octet-stream', kind = 'image';
      if (str(0, 3) === 'ID3' || (h[0] === 0xFF && (h[1] & 0xE0) === 0xE0)) { type = 'audio/mpeg'; kind = 'audio'; }
      else if (str(0, 4) === 'OggS') { type = 'audio/ogg'; kind = 'audio'; }
      else if (str(0, 4) === 'RIFF' && str(8, 12) === 'WAVE') { type = 'audio/wav'; kind = 'audio'; }
      else if (str(1, 4) === 'PNG') type = 'image/png';
      else if (h[0] === 0xFF && h[1] === 0xD8) type = 'image/jpeg';
      else if (str(0, 4) === 'RIFF' && str(8, 12) === 'WEBP') type = 'image/webp';
      const blob = new Blob([bin], { type });
      await App.storage.putAssetRaw(msg.hash, blob, kind);
    }
    this._have([msg.hash]);
    for (const cb of this._waiters.get(msg.hash) || []) cb();
    this._waiters.delete(msg.hash);
    App.ui?.setAssetProgress(msg.hash, null);
  }
}

// ================= sessão =================
export class Session {
  constructor(isHost) {
    this.isHost = isHost;
    this._hbTimer = setInterval(() => this.heartbeat(), 5000);
    this._backupTimer = setInterval(() => this.autoBackup(), 60000);
    this._lastBackup = now();
    this._wakeLock = null;
    this.viewAs = null;        // connId | 'group' | null (mestre)
    this.lastSentLog = new Map(); // connId -> {tokens:[], walls:[]} (painel Comparar)
    this._spectatorCount = 0;
    // listener único de visibilidade (re-adquirir wake lock e avisar queda de conexão)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (!this.isHost && App.net && !App.net.conn) {
        App.ui?.toast('Conexão perdida enquanto a tela estava bloqueada — reconectando…', 'warn');
      }
      this.keepAwake();
    });
  }

  // ---------- heartbeat (mestre vigia; cliente manda) ----------
  heartbeat() {
    if (this.isHost && App.net) {
      for (const [connId, part] of App.state.participants) {
        if (now() - part.lastPong > 15000) {
          if (part.connected) {
            part.connected = false;
            App.ui?.toast(`${part.name} desconectou`, 'warn');
            if (App.state.campaign?.settings?.warnDisconnect !== false) App.audio?.playLocalWarn?.();
            App.ui?.refreshPlayers();
            this.refreshChecklist();
          }
        }
      }
    } else if (!this.isHost && App.net?.conn) {
      App.net.send({ k: 'hb', t0: now(), rtt: App.clock?._rtt ?? null });
    }
  }
  onAnyMessage(connId) {
    const p = App.state.part(connId);
    if (!p) return;
    p.lastPong = now();
    // mensagens voltaram a chegar: marca como conectado de novo (aba pode ter sido travada pelo navegador)
    if (!p.connected) {
      p.connected = true;
      App.ui?.refreshPlayers();
      this.refreshChecklist();
    }
  }

  // ---------- espectadores ----------
  canSpectatorJoin() {
    let n = 0;
    for (const [, p] of App.state.participants) if (p.role === 'spectator' && p.connected) n++;
    return n < 4;
  }

  // ---------- checklist ----------
  refreshChecklist() { App.ui?.refreshChecklist?.(); }
  onAssetArrived(connId, hashes) {
    const sc = App.state.scene();
    const part = App.state.part(connId);
    if (part && sc) part.hasMap = part.assets.has(sc.mapAsset) || part.assets.has(sc.mapAsset + '-s') || !sc.mapAsset;
    this.refreshChecklist();
    App.spatial?.touch?.();
  }

  // ---------- backup ----------
  autoBackup() {
    if (!this.isHost || !App.state.campaign) return;
    const st = App.state.campaign.settings;
    if (!st.backupOn) return;
    if (now() - this._lastBackup >= (st.backupEveryMin || 30) * 60000) {
      this._lastBackup = now();
      App.storage.backupNow('auto');
    }
  }
  markBackupDone() { this._lastBackup = now(); }

  // ---------- wake lock ----------
  async keepAwake() {
    try {
      if ('wakeLock' in navigator) {
        this._wakeLock = await navigator.wakeLock.request('screen');
        this._wakeLock.addEventListener?.('release', () => {});
      }
    } catch (e) {}
  }

  // ---------- modo Ver como… ----------
  setViewAs(target) { // null | 'group' | connId
    this.viewAs = target;
    App.ui?.refreshViewAs();
    App.render?.dirty();
    App.spatial?.setGmListen?.(target);
  }
  viewAsPart() {
    if (!this.viewAs || this.viewAs === 'group') return null;
    return App.state.part(this.viewAs);
  }
  logSent(connId, tokens, walls) { this.lastSentLog.set(connId, { tokens, walls, t: now() }); }
}

export { Assets };
