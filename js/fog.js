// fog.js — névoa de guerra: manual/automática/mista, escopo compartilhado/individual,
// visão atual (sem memória), polígonos de visão e modo "Ver como…"
import { App, uid, pointInPoly, segSegIntersect, dist, clamp } from './util.js';

const EPS_ANG = 0.0009;
const FADE_MS = 130; // transição entre duas atualizações de névoa no jogador
const FOG_MAX_PX = 1400; // lado maior da máscara de névoa em px (era 2048): recompor é ~2× mais leve e a borda já é esmaecida

export class Fog {
  constructor() {
    this.ready = false;
    this.maskW = 0; this.maskH = 0; this.scale = 1;
    this.revealedCanvas = null;     // áreas pintadas (mestre)
    this.vis = new Map();           // scopeKey -> {polys, stamp}
    this._dirty = true;
    this._lastCalc = 0;
    this._lastSend = 0;
    this._sending = false;
    this.paintSeq = 0;
    this.clientFog = null;          // canvas no cliente
  }

  scene() { return App.state.isHost ? App.state.scene() : null; }

  // ---------- polígonos de visibilidade ----------
  static visPolygon(origin, segs, R) {
    const pts = [];
    for (const s of segs) { pts.push(s.a, s.b); }
    const angles = [];
    for (const p of pts) {
      const a = Math.atan2(p.y - origin.y, p.x - origin.x);
      angles.push(a - EPS_ANG, a, a + EPS_ANG);
    }
    // onde uma parede cruza o limite do alcance também precisa de raio (senão o polígono corta área visível)
    for (const s of segs) {
      const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, fx = s.a.x - origin.x, fy = s.a.y - origin.y;
      const A = dx * dx + dy * dy, B = 2 * (fx * dx + fy * dy), disc = B * B - 4 * A * (fx * fx + fy * fy - R * R);
      if (!A || disc <= 0) continue;
      for (const u of [(-B - Math.sqrt(disc)) / (2 * A), (-B + Math.sqrt(disc)) / (2 * A)]) {
        if (u < 0 || u > 1) continue;
        const a = Math.atan2(fy + u * dy, fx + u * dx);
        angles.push(a - EPS_ANG, a, a + EPS_ANG);
      }
    }
    for (let i = 0; i < 24; i++) angles.push((i / 24) * Math.PI * 2);
    // mesma faixa [0, 2π) para todos: misturar (-π, π] com [0, 2π) sobrepunha o polígono
    for (let i = 0; i < angles.length; i++) angles[i] = (angles[i] + Math.PI * 2) % (Math.PI * 2);
    angles.sort((x, y) => x - y);
    const poly = [];
    for (const ang of angles) {
      const dir = { x: Math.cos(ang), y: Math.sin(ang) };
      let bestT = R, hit = null;
      const far = { x: origin.x + dir.x * R, y: origin.y + dir.y * R };
      for (const s of segs) {
        const h = segSegIntersect(origin, far, s.a, s.b, 1e-9);
        if (h) { const d = Math.hypot(h.x - origin.x, h.y - origin.y); if (d < bestT - 0.01) { bestT = d; hit = h; } }
      }
      const p = hit || far;
      poly.push({ x: p.x, y: p.y });
    }
    return poly;
  }

  static extendSegs(segs, eps) {
    return segs.map(s => {
      const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y, l = Math.hypot(dx, dy) || 1;
      return { a: { x: s.a.x - (dx / l) * eps, y: s.a.y - (dy / l) * eps }, b: { x: s.b.x + (dx / l) * eps, y: s.b.y + (dy / l) * eps } };
    });
  }

  scopeKey(part) {
    const sc = this.scene();
    if (!part || part.role === 'spectator') return sc.fog.scope === 'shared' ? 'shared' : 'gmview';
    if (sc.fog.scope === 'shared') return 'shared';
    return part.playerId || 'shared';
  }

  visionTokens(scopeKey) {
    const sc = this.scene();
    const owners = new Set();
    if (sc.fog.scope === 'shared' || scopeKey === 'gmview' || scopeKey === 'shared') {
      for (const [, part] of App.state.participants) if (part.role === 'player' && part.playerId) owners.add(part.playerId);
    } else owners.add(scopeKey);
    return sc.tokens.filter(t => (t.vision > 0) && (t.owners || []).some(o => owners.has(o)));
  }

  computeVis(force = false) {
    const sc = this.scene(); if (!sc) return;
    const t = performance.now();
    if (!force && !this._dirty && t - this._lastCalc < 100) return;
    this._dirty = false; this._lastCalc = t;
    const segs = Fog.extendSegs(App.walls.visionSegs(sc), 0.5);
    const keys = new Set(['shared', 'gmview']);
    if (sc.fog.scope === 'individual') for (const [, p] of App.state.participants) if (p.playerId) keys.add(p.playerId);
    const stamp = uid('st');
    const cache = new Map();
    const poly = (tok, R) => { // o polígono de um token/raio é calculado uma vez, mesmo usado em várias chaves
      const ck = tok.id + '|' + tok.x + '|' + tok.y + '|' + R;
      let pl = cache.get(ck);
      if (!pl) { pl = Fog.visPolygon({ x: tok.x, y: tok.y }, segs, R); pl.o = { x: tok.x, y: tok.y }; pl.R = R; cache.set(ck, pl); }
      return pl;
    };
    for (const key of keys) {
      const polys = [], dim = [], srcs = [];
      for (const tok of this.visionTokens(key)) {
        const pi = polys.push(poly(tok, tok.vision * sc.grid.size)) - 1;
        let di = -1;
        if (tok.visionDim > 0) di = dim.push(poly(tok, (tok.vision + tok.visionDim) * sc.grid.size)) - 1; // penumbra: alcance extra com luz fraca
        // srcs: centro e raios de cada fonte, para o esmaecimento radial suave (polys/dim continuam sendo o recorte pelas paredes)
        srcs.push({ x: tok.x, y: tok.y, R: tok.vision * sc.grid.size, D: Math.max(0, tok.visionDim || 0) * sc.grid.size, pi, di });
      }
      this.vis.set(key, { polys, dim, srcs, stamp });
    }
    // tochas acesas: luz da cena, igual para todos os jogadores (compartilhada ou individual), cortada pelas paredes
    const lights = [];
    for (const tok of sc.tokens) {
      const T = tok.type === 'torch' ? tok.torch : null;
      if (!T || T.on === false) continue;
      const R = Math.max(0, +T.radius || 0) * sc.grid.size, D = Math.max(0, +T.dim || 0) * sc.grid.size;
      if (R <= 0 && D <= 0) continue;
      lights.push({
        id: tok.id, x: tok.x, y: tok.y, R, D,
        c: T.color || '#ff9a3c', i: clamp(+T.intensity || 1, 0.1, 1), f: clamp(+T.flicker || 0, 0, 1),
        poly: R > 0 ? poly(tok, R) : null,
        dpoly: D > 0 ? poly(tok, R + D) : null,
      });
    }
    this.lights = lights;
  }
  // luzes atuais da cena (mestre): usadas pelo desenho do brilho da tocha
  lightsNow() { if (!App.state.isHost) return []; this.computeVis(); return this.lights || []; }

  // ---------- máscaras ----------
  ensureCanvases() {
    const sc = this.scene(); if (!sc || !sc.mapW) { this.ready = false; return; }
    if (sc.fog.explored) delete sc.fog.explored; // campanhas antigas guardavam a área explorada
    const scale = Math.min(0.5, FOG_MAX_PX / Math.max(sc.mapW, sc.mapH));
    const w = Math.max(1, Math.round(sc.mapW * scale)), h = Math.max(1, Math.round(sc.mapH * scale));
    if (this.maskW !== w || this.maskH !== h) {
      this.maskW = w; this.maskH = h; this.scale = scale;
      this.revealedCanvas = mkCanvas(w, h);
      this.renderPainted(sc);
    }
    this.ready = true;
  }
  _paintOp(ctx, op) { // revelar acende; cobrir apaga (máscara de alfa do revelado)
    ctx.save();
    ctx.fillStyle = ctx.strokeStyle = '#fff';
    ctx.globalCompositeOperation = op.reveal ? 'source-over' : 'destination-out';
    drawPaintOp(ctx, op, this.scale);
    ctx.restore();
  }
  renderPainted(sc) {
    if (!this.revealedCanvas) return;
    const ctx = this.revealedCanvas.getContext('2d');
    ctx.clearRect(0, 0, this.maskW, this.maskH);
    for (const op of sc.fog.painted || []) this._paintOp(ctx, op);
  }

  // ---------- API do mestre ----------
  invalidate(force = false) {
    if (!App.state.isHost) return;
    this._dirty = true;
    this.ensureCanvases();
    this.sendFogUpdates(force);
  }
  onTokenMoved() {
    this._dirty = true;
    this.sendFogUpdates(false, true);
    // envio final: sem ele a última posição de um arrasto podia cair no intervalo descartado
    clearTimeout(this._trail);
    this._trail = setTimeout(() => this.sendFogUpdates(true), 300);
  }
  resetMasks() { this.vis.clear(); this.revealedCanvas = null; this.maskW = 0; this.ensureCanvases(); this.invalidate(true); }

  paint(op) {
    const sc = this.scene(); if (!sc) return;
    if (!sc.fog.painted) sc.fog.painted = [];
    const full = { id: uid('op'), ...op };
    sc.fog.painted.push(full);
    this.paintSeq++;
    this.ensureCanvases();
    this._paintOp(this.revealedCanvas.getContext('2d'), full);
    this.invalidate(true);
    App.state.markDirty();
    return full;
  }
  revealAll() { return this.paint({ shape: 'rect', a: { x: 0, y: 0 }, b: { x: this.scene().mapW, y: this.scene().mapH }, reveal: true }); }
  coverAll() { return this.paint({ shape: 'rect', a: { x: 0, y: 0 }, b: { x: this.scene().mapW, y: this.scene().mapH }, reveal: false }); }
  pointVisible(part, x, y) {
    this.computeVis();
    const key = this.scopeKey(part);
    const v = this.vis.get(key);
    if (!v) return false;
    const inside = (poly) => (!poly.o || Math.hypot(x - poly.o.x, y - poly.o.y) <= poly.R) && pointInPoly({ x, y }, poly);
    for (const poly of v.polys) if (inside(poly)) return true;
    for (const poly of v.dim || []) if (inside(poly)) return true; // na penumbra ainda se vê (com luz fraca)
    for (const L of this.lights || []) if ((L.poly && inside(L.poly)) || (L.dpoly && inside(L.dpoly))) return true; // iluminado por tocha
    return false;
  }
  // ponto revelado à mão pelo mestre (revelar/cobrir); não há memória do que o jogador já viu
  pointRevealed(x, y) {
    this.ensureCanvases();
    const c = this.revealedCanvas;
    if (!c || !this.ready) return false;
    const px = clamp(Math.floor(x * this.scale), 0, this.maskW - 1), py = clamp(Math.floor(y * this.scale), 0, this.maskH - 1);
    try { return c.getContext('2d', { willReadFrequently: true }).getImageData(px, py, 1, 1).data[3] > 40; } catch (e) { return false; }
  }

  fogPayload(part) {
    this.ensureCanvases();
    this.computeVis(); // os chamadores que precisam de força chamam computeVis(true) antes
    const sc = this.scene();
    const v = this.vis.get(this.scopeKey(part)) || { polys: [] };
    return { mode: sc.fog.mode, scope: sc.fog.scope, soft: sc.fog.soft !== false, polys: v.polys, dim: v.dim || [],
      srcs: (v.srcs || []).map(r => ({ x: Math.round(r.x), y: Math.round(r.y), R: Math.round(r.R), D: Math.round(r.D), pi: r.pi, di: r.di })),
      lights: (this.lights || []).map(L => ({ id: L.id, x: Math.round(L.x), y: Math.round(L.y), R: Math.round(L.R), D: Math.round(L.D), c: L.c, i: L.i, f: L.f, poly: L.poly, dpoly: L.dpoly })),
      painted: sc.fog.painted || [], seq: App.state.nextSeq() };
  }

  sendFogUpdates(force = false, throttled = false) {
    if (!App.net || this._sending) return;
    const nowT = performance.now();
    // arrastando: a névoa vai a cada ~100 ms (só o polígono de visão, sem repetir pintura/tokens/paredes);
    // o pacote completo continua a cada 250 ms e no envio final — a névoa anda "colada" no token
    let light = false;
    if (throttled && !force) {
      if (nowT - this._lastSend < 100) return;
      light = nowT - (this._lastFull || 0) < 250;
    }
    this._lastSend = nowT;
    if (!light) this._lastFull = nowT;
    this.computeVis(true); // um cálculo fresco único por envio (não um por participante)
    for (const [connId, part] of App.state.participants) {
      if (part.role === 'gm') continue;
      try {
        const payload = this.fogPayload(part);
        if (light) delete payload.painted; // não mudou desde o último envio completo; o jogador mantém a que já tem
        App.net.send(connId, { k: 'fog.update', ...payload });
        if (light) continue;
        // a visibilidade pode ter mudado: reenvia tokens e paredes filtradas
        const toks = App.state.tokensFor(part);
        const wls = App.state.wallsFor(part);
        App.net.send(connId, { k: 'token.create', tokens: toks, full: true });
        App.net.send(connId, { k: 'walls.update', walls: wls, seq: App.state.nextSeq() });
        App.session?.logSent?.(connId, toks.map(t => t.id), wls.map(w => w.id));
      } catch (e) {}
    }
    App.spatial?.recalcAll();
    App.render?.dirty();
  }

  // ---------- visão de um token específico (auras cortadas por paredes) ----------
  tokenVisionPoly(token, radiusCells) {
    const sc = this.scene(); if (!sc) return null;
    const segs = Fog.extendSegs(App.walls.visionSegs(sc), 0.5);
    return Fog.visPolygon({ x: token.x, y: token.y }, segs, radiusCells * sc.grid.size);
  }

  // ---------- névoa composta para a tela do mestre / Ver como… ----------
  localFogCanvas(key) {
    this.ensureCanvases();
    this.computeVis();
    const sc = this.scene(); if (!sc) return null;
    const v = this.vis.get(key) || { polys: [] };
    const draft = this.draftOp;
    const stamp = `${v.stamp}|${this.paintSeq}|${sc.fog.mode}|${sc.fog.soft !== false}|${draft ? (draft.pts?.length || 0) + ':' + (draft.cells?.length || 0) : 0}`;
    if (!this._localCache) this._localCache = new Map();
    const cached = this._localCache.get(key);
    if (cached && cached.stamp === stamp) return cached.canvas;
    const c = cached?.canvas && cached.canvas.width === this.maskW && cached.canvas.height === this.maskH ? cached.canvas : mkCanvas(this.maskW, this.maskH);
    const painted = draft ? [...(sc.fog.painted || []), draft] : (sc.fog.painted || []); // a pincelada em curso aparece na hora (só no mestre)
    composeFog(c, this.scale, { painted, bright: v.polys, dim: v.dim, srcs: v.srcs, grid: sc.grid.size, smooth: sc.fog.soft !== false, lights: this.lights, auto: sc.fog.mode === 'auto' || sc.fog.mode === 'mixed', soft: softPx(sc.grid.size, this.scale, sc.fog.soft) });
    this._localCache.set(key, { canvas: c, stamp });
    return c;
  }

  // ---------- cliente ----------
  // névoa a desenhar agora: mistura o quadro anterior com o novo enquanto a transição dura
  clientFogFrame() {
    const c = this.clientFog; if (!c) return null;
    const t = this._fadeT0 ? (performance.now() - this._fadeT0) / FADE_MS : 1;
    if (t >= 1 || !this._fadeFrom) { this._fadeT0 = 0; return c; }
    if (!this._fadeMix || this._fadeMix.width !== c.width || this._fadeMix.height !== c.height) this._fadeMix = mkCanvas(c.width, c.height);
    const m = this._fadeMix.getContext('2d');
    m.clearRect(0, 0, c.width, c.height);
    m.globalCompositeOperation = 'source-over'; m.globalAlpha = 1 - t; m.drawImage(this._fadeFrom, 0, 0);
    m.globalCompositeOperation = 'lighter'; m.globalAlpha = t; m.drawImage(c, 0, 0); // mesma cor de névoa nos dois: soma ponderada dos alfas
    m.globalAlpha = 1; m.globalCompositeOperation = 'source-over';
    App.render?.dirty(); // continua redesenhando até acabar
    return this._fadeMix;
  }
  clientApply(fog) {
    const v = App.state.view;
    if (!this.clientFog || this.clientFog._key !== `${v.mapW}x${v.mapH}`) {
      const scale = Math.min(0.5, FOG_MAX_PX / Math.max(v.mapW || 1, v.mapH || 1));
      this.clientFog = mkCanvas(Math.max(1, Math.round((v.mapW || 1) * scale)), Math.max(1, Math.round((v.mapH || 1) * scale)));
      this.clientFog._key = `${v.mapW}x${v.mapH}`;
      this.clientFog._scale = scale;
    }
    const c = this.clientFog, s = c._scale;
    // guarda o quadro anterior: o render faz a transição suave (~130 ms) em vez de "pular" a cada atualização
    if (c._hasFrame && this._fadeOK !== false) {
      const prev = this._fadeFrom && this._fadeFrom.width === c.width && this._fadeFrom.height === c.height ? this._fadeFrom : (this._fadeFrom = mkCanvas(c.width, c.height));
      const pc = prev.getContext('2d'); pc.globalCompositeOperation = 'source-over'; pc.globalAlpha = 1; pc.clearRect(0, 0, c.width, c.height); pc.drawImage(c, 0, 0);
      this._fadeT0 = performance.now();
    }
    c._hasFrame = true;
    composeFog(c, s, {
      painted: fog.painted || [], bright: fog.polys || [], dim: fog.dim || [], srcs: fog.srcs, grid: App.state.view.grid?.size || 100, smooth: fog.soft !== false, lights: fog.lights || [],
      auto: fog.mode === 'auto' || fog.mode === 'mixed',
      soft: softPx(App.state.view.grid?.size || 100, s, fog.soft),
    });
  }
}

function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

// desenha uma operação pintada com o fillStyle/strokeStyle/composição já definidos em ctx. s = escala mapa→máscara
export function drawPaintOp(ctx, op, s) {
  if (op.shape === 'circle') { ctx.beginPath(); ctx.arc(op.x * s, op.y * s, op.r * s, 0, Math.PI * 2); ctx.fill(); }
  else if (op.shape === 'rect') ctx.fillRect(Math.min(op.a.x, op.b.x) * s, Math.min(op.a.y, op.b.y) * s, Math.abs(op.a.x - op.b.x) * s, Math.abs(op.a.y - op.b.y) * s);
  else if (op.shape === 'poly') { ctx.beginPath(); op.pts.forEach((p, i) => i ? ctx.lineTo(p.x * s, p.y * s) : ctx.moveTo(p.x * s, p.y * s)); ctx.closePath(); ctx.fill(); }
  else if (op.shape === 'stroke') { // uma pincelada inteira = uma operação (polilinha com pontas redondas)
    const pts = op.pts || [];
    if (pts.length === 1) { ctx.beginPath(); ctx.arc(pts[0].x * s, pts[0].y * s, op.r * s, 0, Math.PI * 2); ctx.fill(); return; }
    ctx.lineWidth = Math.max(1, op.r * 2 * s); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); pts.forEach((p, i) => i ? ctx.lineTo(p.x * s, p.y * s) : ctx.moveTo(p.x * s, p.y * s)); ctx.stroke();
  } else if (op.shape === 'cells') { // células inteiras da grade (alinhado à grade; o op carrega g/ox/oy, então vale em qualquer tela)
    for (const [cx, cy] of op.cells || []) ctx.fillRect((op.ox + cx * op.g) * s, (op.oy + cy * op.g) * s, op.g * s + 0.5, op.g * s + 0.5);
  }
}
// apaga (na camada) uma fonte de luz com queda radial suave, recortada pelo polígono de visão
function falloffFill(l, s, poly, x, y, R, D, a, grid) {
  const Rt = R + D;
  if (!poly || Rt <= 0) return;
  const feather = D + Math.min(R * (D > 0 ? 0.2 : 0.3), grid * (D > 0 ? 0.6 : 0.9)); // a queda começa um pouco antes do raio pleno
  const inner = Math.max(0, Rt - feather);
  l.save();
  polyPath(l, poly, s); l.clip();
  const gr = l.createRadialGradient(x * s, y * s, 0, x * s, y * s, Rt * s);
  gr.addColorStop(0, `rgba(0,0,0,${a})`);
  gr.addColorStop(Math.min(1, inner / Rt), `rgba(0,0,0,${a})`);
  const N = 8;
  for (let k = 1; k <= N; k++) { const t = k / N; gr.addColorStop(Math.min(1, (inner + t * feather) / Rt), `rgba(0,0,0,${(a * (0.5 + 0.5 * Math.cos(Math.PI * t))).toFixed(3)})`); }
  l.fillStyle = gr;
  l.fillRect(0, 0, l.canvas.width, l.canvas.height);
  l.restore();
}
function polyPath(ctx, poly, s) { ctx.beginPath(); poly.forEach((p, i) => i ? ctx.lineTo(p.x * s, p.y * s) : ctx.moveTo(p.x * s, p.y * s)); ctx.closePath(); }

// borra uma camada sem depender de ctx.filter (Safari/Node): reduz pela metade várias vezes e amplia com suavização
function blurLayer(l, px) {
  if (px < 1.5) return l;
  const f = Math.min(16, Math.max(2, Math.round(px)));
  let cur = l, w = l.width, h = l.height, k = 1;
  while (k < f) {
    const nw = Math.max(1, Math.ceil(w / 2)), nh = Math.max(1, Math.ceil(h / 2));
    const n = mkCanvas(nw, nh), c = n.getContext('2d'); c.imageSmoothingEnabled = true; c.drawImage(cur, 0, 0, nw, nh);
    cur = n; w = nw; h = nh; k *= 2;
  }
  const out = mkCanvas(l.width, l.height), o = out.getContext('2d'); o.imageSmoothingEnabled = true; o.imageSmoothingQuality = 'high';
  o.drawImage(cur, 0, 0, l.width, l.height);
  return out;
}
function makeLayer(W, H, draw, soft) { const l = mkCanvas(W, H); const c = l.getContext('2d'); c.fillStyle = c.strokeStyle = '#fff'; draw(c); return soft ? blurLayer(l, soft) : l; }

// blur nativo (GPU) quando o navegador tem ctx.filter; Safari antigo cai no blurLayer acima
let _filterOK = null;
function nativeBlur() {
  if (_filterOK === null) { try { _filterOK = 'filter' in CanvasRenderingContext2D.prototype && typeof document !== 'undefined'; } catch (e) { _filterOK = false; } }
  return _filterOK;
}
// uma única camada de trabalho por tamanho, reaproveitada a cada recomposição (antes: ~6 canvases novos por quadro)
let _scratch = null;
function scratchLayer(W, H) {
  if (!_scratch || _scratch.width !== W || _scratch.height !== H) _scratch = mkCanvas(W, H);
  const c = _scratch.getContext('2d');
  c.setTransform(1, 0, 0, 1, 0, 0); c.globalCompositeOperation = 'source-over'; c.globalAlpha = 1; c.filter = 'none';
  c.clearRect(0, 0, W, H); c.fillStyle = c.strokeStyle = '#fff';
  return _scratch;
}

export const FOG_COLOR = '#04060a', DIM_CLEAR = 0.7;
// Compõe a máscara de névoa (escuro = coberto) em c. Camadas, da mais escura para a mais clara:
//  revelado à mão (em ordem: revelar/cobrir) → penumbra (70%) → luz plena (100%)
export function composeFog(c, s, o) {
  const W = c.width, H = c.height, ctx = c.getContext('2d');
  ctx.globalCompositeOperation = 'source-over'; ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, W, H); ctx.fillStyle = FOG_COLOR; ctx.fillRect(0, 0, W, H);
  const soft = o.soft || 0;
  const native = nativeBlur();
  // desenha numa camada (reaproveitada) e apaga a névoa com ela, já esmaecida
  const eraseWith = (draw, px, alpha) => {
    let layer;
    if (native) { layer = scratchLayer(W, H); draw(layer.getContext('2d')); }
    else layer = makeLayer(W, H, draw, px);
    ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.globalAlpha = alpha;
    if (native && px >= 1.5) ctx.filter = `blur(${(px * 0.55).toFixed(2)}px)`;
    ctx.drawImage(layer, 0, 0, W, H);
    ctx.restore();
  };
  const painted = o.painted || [];
  if (painted.length) {
    eraseWith((l) => { // as operações valem na ordem: revelar acende, cobrir apaga o que foi revelado antes
      for (const op of painted) { l.globalCompositeOperation = op.reveal ? 'source-over' : 'destination-out'; drawPaintOp(l, op, s); }
      l.globalCompositeOperation = 'source-over';
    }, soft * 0.5, 1);
  }
  if (o.auto) {
    if (o.smooth && o.srcs) {
      // transição suave: plena até o raio, depois cai em cosseno até a névoa (na penumbra, ao longo dela; sem penumbra, nas
      // últimas ~0,3 do raio, no máx. 0,9 célula). Uma passada para toda a visão e outra para todas as tochas (a intensidade
      // da tocha entra no próprio gradiente); o recorte pelo polígono mantém as paredes nítidas.
      const g = o.grid || 100;
      if (o.srcs.length) eraseWith((l) => { for (const r of o.srcs) falloffFill(l, s, (r.di >= 0 ? o.dim?.[r.di] : null) || o.bright?.[r.pi], r.x, r.y, r.R, r.D, 1, g); }, soft, 1);
      if (o.lights?.length) eraseWith((l) => { for (const L of o.lights) falloffFill(l, s, L.dpoly || L.poly, L.x, L.y, L.R, L.D, Math.min(1, Math.max(0.1, L.i || 1)), g); }, soft, 1);
      return c;
    }
    if (o.dim?.length) eraseWith((l) => { for (const poly of o.dim) { polyPath(l, poly, s); l.fill(); } }, soft, DIM_CLEAR);
    if (o.bright?.length) eraseWith((l) => { for (const poly of o.bright) { polyPath(l, poly, s); l.fill(); } }, soft, 1);
    // tochas: a intensidade (10–100%) define quanto da névoa cada luz limpa; luzes de mesma intensidade compartilham a passada
    const byI = new Map();
    for (const L of o.lights || []) {
      const a = Math.round(Math.min(1, Math.max(0.1, L.i || 1)) * 20) / 20;
      if (!byI.has(a)) byI.set(a, { dim: [], bright: [] });
      if (L.dpoly) byI.get(a).dim.push(L.dpoly);
      if (L.poly) byI.get(a).bright.push(L.poly);
    }
    for (const [a, g] of byI) {
      if (g.dim.length) eraseWith((l) => { for (const poly of g.dim) { polyPath(l, poly, s); l.fill(); } }, soft, DIM_CLEAR * a);
      if (g.bright.length) eraseWith((l) => { for (const poly of g.bright) { polyPath(l, poly, s); l.fill(); } }, soft, a);
    }
  }
  return c;
}
// largura do esmaecimento em pixels da máscara: ~0,09 célula
export const softPx = (gridSize, s, enabled) => (enabled === false ? 0 : Math.max(0, Math.min(14, Math.round(0.09 * gridSize * s))));
