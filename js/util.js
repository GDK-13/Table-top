// util.js — helpers compartilhados + registro global App
export const App = {}; // populado por main.js: App.net, App.state, App.render, ...

let _uid = 0;
export const uid = (p = 'id') => `${p}-${Date.now().toString(36)}-${(_uid++).toString(36)}`;
export const uuid4 = () => (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = crypto.getRandomValues(new Uint8Array(1))[0] % 16; return (c === 'x' ? r : (r & 3) | 8).toString(16); }));

export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
export const deepClone = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

export const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const throttle = (fn, ms) => { let last = 0, t; return (...a) => { const now = Date.now(); if (now - last >= ms) { last = now; fn(...a); } else { clearTimeout(t); t = setTimeout(() => { last = Date.now(); fn(...a); }, ms - (now - last)); } }; };

export const isTouch = () => matchMedia('(pointer: coarse)').matches;
export const isSmall = () => innerWidth <= 700;

// ---------- geometria ----------
export function segSegIntersect(p1, p2, p3, p4, eps = 1e-9) {
  const d1x = p2.x - p1.x, d1y = p2.y - p1.y, d2x = p4.x - p3.x, d2y = p4.y - p3.y;
  const denom = d1x * d2y - d1y * d2x;
  if (Math.abs(denom) < eps) return null;
  const t = ((p3.x - p1.x) * d2y - (p3.y - p1.y) * d2x) / denom;
  const u = ((p3.x - p1.x) * d1y - (p3.y - p1.y) * d1x) / denom;
  if (t >= -eps && t <= 1 + eps && u >= -eps && u <= 1 + eps) return { x: p1.x + t * d1x, y: p1.y + t * d1y, t, u };
  return null;
}
export function ptSegDist(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return dist(p.x, p.y, a.x, a.y);
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2;
  t = clamp(t, 0, 1);
  return dist(p.x, p.y, a.x + t * dx, a.y + t * dy);
}
export function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
    if (((yi > p.y) !== (yj > p.y)) && (p.x < (xj - xi) * (p.y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
export function rayHit(origin, dir, segs, maxR) {
  // primeiro segmento atingido pelo raio (origem + dir normalizado), limitado a maxR
  let best = null, bestT = maxR;
  for (const s of segs) {
    const h = segSegIntersect(origin, { x: origin.x + dir.x * maxR * 1.001, y: origin.y + dir.y * maxR * 1.001 }, s.a, s.b);
    if (h && h.t >= 0 && h.t * maxR < bestT) { bestT = h.t * maxR; best = h; }
  }
  return best ? { x: best.x, y: best.y, d: bestT } : { x: origin.x + dir.x * maxR, y: origin.y + dir.y * maxR, d: maxR };
}

// ---------- assets / bytes ----------
export async function hashBlob(blob) {
  const buf = await blob.arrayBuffer();
  const h = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 20);
}
export function blobToB64(blob) {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
}
export function b64ToBlob(b64, type = 'application/octet-stream') {
  const [meta, data] = b64.split(',');
  const m = /data:([^;]+)/.exec(meta); if (m) type = m[1];
  const bin = atob(data); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type });
}
export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
export async function resizeImageBlob(blob, maxSide, type = 'image/webp', q = 0.85) {
  const img = await blobToImage(blob);
  if (Math.max(img.width, img.height) <= maxSide) return { blob: await reEncode(blob, img, type, q), w: img.width, h: img.height };
  const sc = maxSide / Math.max(img.width, img.height);
  const w = Math.round(img.width * sc), h = Math.round(img.height * sc);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d').drawImage(img, 0, 0, w, h);
  // toBlob é assíncrono e devolve undefined: a resolução SEMPRE vem pelo callback
  let out = await new Promise((res) => { c.toBlob((b) => res(b), type, q); });
  if (!out) out = b64ToBlob(c.toDataURL(type, q)); // reserva rara (toBlob indisponível)
  return { blob: out, w, h };
}
export function reEncode(blob, img, type, q) {
  return new Promise(res => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; c.getContext('2d').drawImage(img, 0, 0); c.toBlob(b => res(b || blob), type, q); });
}
export function blobToImage(blob) {
  return new Promise((res, rej) => { const u = URL.createObjectURL(blob); const i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = rej; i.src = u; });
}

// ---------- misc ----------
export function formatClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const mm = String(m).padStart(2, '0'), ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}
export const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'html') n.innerHTML = v;
    else if (k === 'draggable') n.setAttribute(k, v ? 'true' : 'false'); // enumerado: draggable="" valeria "auto" (div não arrasta)
    else if (v === true) n.setAttribute(k, '');
    else if (v !== false) n.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c == null) continue;
    n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); // números (valor da iniciativa, contadores) também viram texto
  }
  return n;
}
export const COLORS8 = ['#e74c3c', '#3498db', '#9b59b6', '#2ecc71', '#f1c40f', '#e67e22', '#1abc9c', '#95a5a6'];
export const rndColor = () => COLORS8[Math.floor(Math.random() * COLORS8.length)];
export const now = () => Date.now();
