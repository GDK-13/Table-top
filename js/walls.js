// walls.js — paredes, portas, janelas, invisíveis e arcos; encaixe; isolamento sonoro
import { App, uid, dist, segSegIntersect, clamp } from './util.js';
import { snapPoint as gridSnap } from './grid.js';

export const WALL_KINDS = {
  wall: { label: 'Parede', blocksVision: true, blocksMove: true, iso: 'thick' },
  door: { label: 'Porta', blocksVision: 'closed', blocksMove: 'closed', iso: 'medium' },
  secret: { label: 'Porta secreta', blocksVision: true, blocksMove: true, iso: 'thick' },
  window: { label: 'Janela', blocksVision: false, blocksMove: true, iso: 'thin' },
  invisible: { label: 'Parede invisível', blocksVision: false, blocksMove: true, iso: 'none' },
};
export const ISO_LEVELS = {
  none: { label: 'Nenhum', db: 0, hz: 20000 },
  thin: { label: 'Fino', db: -6, hz: 4000 },
  medium: { label: 'Médio', db: -12, hz: 2000 },
  thick: { label: 'Grosso', db: -20, hz: 900 },
  total: { label: 'Total', db: -80, hz: 200 },
};

// subdivide arco em segmentos (≤10° por segmento, ≥ 1/8 de célula)
export function arcSegs(arc, minLen) {
  const { a, m, b } = arc;
  // círculo por 3 pontos
  const ax = a.x, ay = a.y, bx = m.x, by = m.y, cx = b.x, cy = b.y;
  const d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by));
  if (Math.abs(d) < 1e-9) return [{ a: { x: ax, y: ay }, b: { x: cx, y: cy } }];
  const ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
  const uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
  const r = Math.hypot(ax - ux, ay - uy);
  const ang = (p) => Math.atan2(p.y - uy, p.x - ux);
  let a0 = ang(a), am = ang(m), a1 = ang(b);
  // direção a0→a1 passando por am
  const norm = (x) => { let v = x; while (v < 0) v += Math.PI * 2; while (v >= Math.PI * 2) v -= Math.PI * 2; return v; };
  let sweep = norm(a1 - a0);
  const mid = norm(am - a0);
  if (mid > sweep) { sweep = sweep - Math.PI * 2; } // vai pelo outro lado
  const steps = Math.max(2, Math.ceil(Math.abs(sweep) / (Math.PI / 18)));
  const segs = [];
  let px = ax, py = ay;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps, an = a0 + sweep * t;
    const nx = ux + r * Math.cos(an), ny = uy + r * Math.sin(an);
    if (Math.hypot(nx - px, ny - py) >= minLen || i === steps || i === 1) segs.push({ a: { x: px, y: py }, b: { x: nx, y: ny } });
    px = nx; py = ny;
  }
  return segs;
}

export class Walls {
  constructor() {
    this.snapMode = 'grid'; // 'free' | 'grid' | 'griddiag'
    this.magnet = true;
    this.angleLock = 0; // 0=off, 15 ou 45 (só no modo livre)
    this.draft = null;  // desenho em andamento (input.js alimenta)
  }

  cell() { return App.state.isHost ? App.state.scene().grid.size : App.state.view.grid.size; }

  makeWall(kind, p1, p2) {
    const w = { id: uid('wall'), kind, pts: [p1, p2], arc: null, segs: [{ a: p1, b: p2 }], state: kind === 'door' || kind === 'secret' ? 'closed' : 'closed', revealed: false, isolation: null };
    if (kind === 'secret') w.state = 'closed';
    return w;
  }
  makeArcWall(kind, a, m, b) {
    const w = { id: uid('wall'), kind, pts: [a, b], arc: { a, m, b }, segs: arcSegs({ a, m, b }, this.cell() / 8), state: 'closed', revealed: false, isolation: null };
    return w;
  }
  refreshArc(w) { if (w.arc) w.segs = arcSegs(w.arc, this.cell() / 8); }

  // ---------- encaixe ----------
  snapPoint(p, opts = {}) {
    const sc = App.state.isHost ? App.state.scene() : null;
    const grid = sc ? sc.grid : App.state.view.grid;
    const mode = opts.shift ? (this.snapMode === 'free' ? 'grid' : 'free') : this.snapMode;
    let out = { x: p.x, y: p.y };
    if (mode === 'grid' || mode === 'griddiag') {
      const g = grid.size;
      out = snapToGrid(p, grid, mode === 'griddiag');
    }
    // ímã em pontas existentes e interseções
    if (this.magnet) {
      const near = this.nearestEndpoint(p, g => true, mode === 'free' ? grid.size * 0.35 : grid.size * 0.3);
      if (near && dist(near.x, near.y, p.x, p.y) < (mode === 'free' ? grid.size * 0.5 : grid.size * 0.45)) return { x: near.x, y: near.y, magnet: true };
    }
    return out;
  }
  nearestEndpoint(p, filter = () => true, maxR = Infinity) {
    const walls = App.state.isHost ? App.state.scene().walls : [];
    let best = null, bd = maxR;
    for (const w of walls) {
      if (!filter(w)) continue;
      for (const pt of wallPoints(w)) {
        const d = dist(pt.x, pt.y, p.x, p.y);
        if (d < bd) { bd = d; best = pt; }
      }
    }
    return best;
  }
  angleSnap(from, to) {
    if (!this.angleLock) return to;
    const step = this.angleLock * Math.PI / 180;
    const dx = to.x - from.x, dy = to.y - from.y;
    const ang = Math.atan2(dy, dx);
    const snapped = Math.round(ang / step) * step;
    const len = Math.hypot(dx, dy);
    return { x: from.x + Math.cos(snapped) * len, y: from.y + Math.sin(snapped) * len };
  }

  // ---------- consultas ----------
  blocksVision(w) {
    const k = WALL_KINDS[w.kind];
    if (w.kind === 'secret' && !w.revealed) return true;
    if (w.kind === 'secret') return w.state === 'closed' || w.state === 'locked';
    if (k.blocksVision === true) return true;
    if (k.blocksVision === 'closed') return w.state === 'closed' || w.state === 'locked';
    return false;
  }
  blocksMove(w) {
    const k = WALL_KINDS[w.kind];
    if (w.kind === 'secret' && !w.revealed) return true;
    if (w.kind === 'secret') return w.state === 'closed' || w.state === 'locked';
    if (k.blocksMove === true) return true;
    if (k.blocksMove === 'closed') return w.state === 'closed' || w.state === 'locked';
    return false;
  }
  visionSegs(scene) {
    const out = [];
    for (const w of scene.walls) if (this.blocksVision(w)) for (const s of w.segs) out.push(s);
    return out;
  }
  movementSegs(scene) {
    const out = [];
    for (const w of scene.walls) if (this.blocksMove(w)) for (const s of w.segs) out.push(s);
    return out;
  }
  isoOf(w) {
    if (w.isolation) return w.isolation;
    const k = WALL_KINDS[w.kind];
    if (w.kind === 'door' || w.kind === 'secret') {
      if (w.revealed || w.kind === 'door') return (w.state === 'open') ? 'none' : 'medium';
      return 'thick';
    }
    return k.iso;
  }

  wallAt(p, r) {
    const sc = App.state.isHost ? App.state.scene() : null;
    const walls = sc ? sc.walls : [];
    for (const w of walls) {
      for (const s of w.segs) {
        const d = segToPointDist(p, s);
        if (d <= r) return w;
      }
    }
    return null;
  }
  splitWall(w) {
    // divide cada segmento reto no ponto médio (arcos: recalcula com mais segmentos)
    if (w.arc) {
      w.segs = arcSegs(w.arc, this.cell() / 12);
      return;
    }
    const out = [];
    for (const s of w.segs) {
      const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
      out.push({ a: s.a, b: mid }, { a: mid, b: s.b });
    }
    w.segs = out;
  }
  doorAt(p, r) {
    const sc = App.state.scene();
    if (!sc) return null;
    for (const w of sc.walls) {
      if (w.kind !== 'door' && !(w.kind === 'secret' && w.revealed)) continue;
      const mid = w.arc ? { x: (w.arc.a.x + w.arc.b.x) / 2, y: (w.arc.a.y + w.arc.b.y) / 2 } : { x: (w.pts[0].x + w.pts[1].x) / 2, y: (w.pts[0].y + w.pts[1].y) / 2 };
      if (dist(mid.x, mid.y, p.x, p.y) <= r) return w;
    }
    return null;
  }
  endpointAt(p, r = 12) {
    // ponta de parede/arco mais próxima + todas as paredes que compartilham esse MESMO ponto
    // (arrastar a ponta move todas as paredes ligadas a ela)
    const sc = App.state.scene();
    if (!sc) return null;
    let best = null, bd = r;
    for (const w of sc.walls) {
      for (const pt of wallPoints(w)) {
        const d = dist(pt.x, pt.y, p.x, p.y);
        if (d < bd) { bd = d; best = pt; }
      }
    }
    if (!best) return null;
    const walls = sc.walls.filter(w => wallPoints(w).includes(best));
    return { pt: best, walls };
  }
}

function snapToGrid(p, grid, diag) { // vértice da grade; com diagonais, também o centro das células
  const v = gridSnap(grid, p.x, p.y, 'vertex');
  if (!diag) return v;
  const c = gridSnap(grid, p.x, p.y, 'center');
  return Math.abs(p.x - c.x) + Math.abs(p.y - c.y) < Math.abs(p.x - v.x) + Math.abs(p.y - v.y) ? c : v;
}
export function wallPoints(w) { return w.arc ? [w.arc.a, w.arc.m, w.arc.b] : w.pts; }
export function segToPointDist(p, s) {
  const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
  const l2 = dx * dx + dy * dy;
  if (!l2) return dist(p.x, p.y, s.a.x, s.a.y);
  let t = clamp(((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2, 0, 1);
  return dist(p.x, p.y, s.a.x + t * dx, s.a.y + t * dy);
}
export { segSegIntersect };
