// Ambiente simulado para rodar o VTT sem navegador: DOM mínimo, Web Audio falso (registra tudo) e storage em memória.
export const noop = () => {};
export const noopProxy = (base = {}) => new Proxy(Object.assign(function () {}, base), { get: (t, k) => (k in t ? t[k] : k === 'then' ? undefined : noopProxy()), apply: () => undefined });

class Param {
  constructor(v = 0) { this.value = v; }
  setTargetAtTime(v) { this.value = v; }
  setValueAtTime(v) { this.value = v; }
  linearRampToValueAtTime(v) { this.value = v; }
  cancelScheduledValues() {}
}
class Node { connect(n) { return n; } disconnect() {} }
export class FakeCtx {
  constructor(log) {
    this.log = log; this.state = 'running'; this.destination = new Node(); this.sources = [];
    this.t0 = performance.now();
  }
  get currentTime() { return (performance.now() - this.t0) / 1000; }
  resume() { return Promise.resolve(); }
  createGain() { const n = new Node(); n.gain = new Param(1); return n; }
  createBiquadFilter() { const n = new Node(); n.frequency = new Param(18000); n.type = ''; return n; }
  createStereoPanner() { const n = new Node(); n.pan = new Param(0); return n; }
  createPanner() { const n = new Node(); n.positionX = new Param(); n.positionY = new Param(); n.positionZ = new Param(); return n; }
  createAnalyser() { return new Node(); }
  createMediaStreamDestination() { return new Node(); }
  decodeAudioData(ab) {
    // "duração" = bytes / 1000 s (arquivo de 1500 bytes = 1,5 s)
    if (ab.byteLength < 4) return Promise.reject(new Error('inválido'));
    return Promise.resolve({ duration: ab.byteLength / 1000, length: ab.byteLength });
  }
  createBufferSource() {
    const ctx = this, s = new Node();
    s.loop = false; s.buffer = null; s.started = false; s.stopped = false; s.id = ctx.sources.length;
    s.start = () => {
      s.started = true; ctx.log.push({ ev: 'start', src: s.id, loop: s.loop, dur: s.buffer?.duration });
      if (!s.loop) s._end = setTimeout(() => { if (!s.stopped) { s.stopped = true; ctx.log.push({ ev: 'ended', src: s.id }); s.onended?.(); } }, s.buffer.duration * 1000);
    };
    s.stop = () => {
      if (s.stopped) return; s.stopped = true; clearTimeout(s._end);
      ctx.log.push({ ev: 'stop', src: s.id }); setTimeout(() => s.onended?.(), 0);
    };
    ctx.sources.push(s);
    return s;
  }
}

export class MemStorage {
  constructor() { this.assets = new Map(); this.kv = new Map(); }
  async hash(blob) {
    const h = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
    return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 20);
  }
  async putAsset(blob, kind = 'audio', meta = {}) { const hash = await this.hash(blob); const rec = { hash, kind, blob, name: meta.name || '' }; this.assets.set(hash, rec); return rec; }
  async putAssetRaw(hash, blob, kind) { this.assets.set(hash, { hash, kind, blob }); }
  async getAsset(h) { return this.assets.get(h) || null; }
  async kvGet(k) { return this.kv.get(k) ?? null; }
  async kvSet(k, v) { this.kv.set(k, v); }
  autosave() {}
  async loadCampaign() { return null; }
  async backupNow() {}
  requestPersist() {}
}

export function installEnv() {
  const log = [];
  const g = globalThis;
  g.window = g;
  g.document = { createElement() { return { getContext() { return null; }, style: {} }; }, addEventListener: noop, getElementById: () => null, visibilityState: 'visible', body: { appendChild: noop } };
  g.localStorage = { getItem: () => null, setItem: noop };
  g.matchMedia = () => ({ matches: false });
  g.addEventListener = noop;
  g.URL.createObjectURL = () => 'blob:fake';
  g.AudioContext = class extends FakeCtx { constructor() { super(log); } };
  g.Image = class {};
  g.FileReader = class { // só o necessário: readAsDataURL
    readAsDataURL(blob) { blob.arrayBuffer().then(ab => { this.result = 'data:' + (blob.type || 'application/octet-stream') + ';base64,' + Buffer.from(ab).toString('base64'); this.onload?.(); }, e => this.onerror?.(e)); }
  };
  try { Object.defineProperty(g, 'navigator', { value: { wakeLock: null, userAgent: 'node' }, configurable: true }); } catch (e) {}
  return { log };
}
