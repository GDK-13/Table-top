// input.js — ponteiro unificado (mouse/toque/caneta), gestos, ferramentas e atalhos
import { App, clamp, dist, throttle, deepClone, segSegIntersect } from './util.js';
import { newToken } from './tokens.js';
import { snapPoint as gridSnap, snapToken, normOff, cellOf, cellRect, resizeAround } from './grid.js';

const LONGPRESS = 480;

export class Input {
  constructor() {
    this.tool = 'select';
    this.sub = { wallKind: 'wall', wallMode: 'line', fogShape: 'brush', fogReveal: true, brushCells: 1.5, fogSnap: true };
    this.gridAlign = null; // modo "alinhar grade": { drag }
    this.pointers = new Map();
    this._space = false;
    this._draft = null;      // rascunho de parede/arco/poli/névoa/régua/gabarito
    this._drag = null;       // arraste de token
    this._selRect = null;
    this._pan = null;
    this._pinch = null;
    this._lpTimer = null;
    this.rulerSnapCenter = false;
    this._ptr = null;        // último ponteiro (para a lupa por toque)
    this._lastMap = null;
    this._magnetHit = null;  // indicador do ímã de paredes
    this._epDrag = null;     // arraste de ponta de parede/arco
    this._moveSend = throttle((id, x, y, fromX, fromY) => {
      if (App.state.isHost) {
        const t = App.tokens.byId(id);
        if (t) { t.x = x; t.y = y; App.state.broadcastToken(t); App.fog.onTokenMoved(); App.spatial.touch(); App.state.markDirty(); }
      } else {
        App.net.send({ k: 'token.move', id, x, y, fromX, fromY });
        if (this._drag && this._drag.id === id && this._drag.last !== null) this._drag.srv = { x, y }; // última posição enviada (o mestre valida a partir dela)
        const vt = App.state.view.tokens.get(id);
        if (vt) { vt.x = x; vt.y = y; App.render.setTokenTarget(id, x, y); }
      }
    }, 66);
    this._bind();
  }

  _bind() {
    const c = App.render.canvas;
    c.style.touchAction = 'none';
    c.addEventListener('pointerdown', (e) => this._down(e));
    c.addEventListener('pointermove', (e) => this._move(e));
    c.addEventListener('pointerup', (e) => this._up(e));
    c.addEventListener('pointercancel', (e) => this._up(e, true));
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (this.gridAlign && this.isGm() && (e.altKey || e.ctrlKey)) { this._gridResize(e.deltaY < 0 ? 1 : -1, e.shiftKey ? 5 : 1, this.map(e)); return; } // Alt/Ctrl + roda: tamanho da célula
      App.render.zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.12 : 0.89);
    }, { passive: false });
    c.addEventListener('contextmenu', (e) => { e.preventDefault(); this._contextMenu(e); });
    c.addEventListener('dblclick', (e) => this._dbl(e));
    addEventListener('keydown', (e) => this._key(e));
    addEventListener('keyup', (e) => { if (e.code === 'Space') this._space = false; });
  }

  isGm() { return App.state.isHost; }
  blocked() { return !!App.session?.viewAs; } // edição bloqueada no modo Ver como…

  map(e) { return App.render.screenToMap(e.clientX, e.clientY); }
  grid() { return App.state.isHost ? App.state.scene().grid : App.state.view.grid; }

  // ================= baixo nível =================
  _down(e) {
    e.preventDefault();
    document.body.classList.add('drawing');
    App.render.canvas.setPointerCapture?.(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    clearTimeout(this._lpTimer);
    if (this.pointers.size === 2) {
      // pinça: encerra outros modos
      this._cancelDrafts();
      const [a, b] = [...this.pointers.values()];
      this._pinch = { d: dist(a.x, a.y, b.x, b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 };
      this._drag = null; this._selRect = null; this._pan = null;
      return;
    }
    const p = this.map(e);
    const mid = e.button === 1;
    const tok = App.tokens.tokenAt(p.x, p.y, 14); // calculado antes: o modo Ver como… também usa
    if (mid || this._space || this.tool === 'pan') { this._pan = { x: e.clientX, y: e.clientY }; return; }
    if (this.gridAlign && this.isGm()) { const g = this.grid(); this.gridAlign.drag = { x0: p.x, y0: p.y, ox: g.offX, oy: g.offY }; return; } // alinhar grade: arrastar move a grade
    if (this.blocked()) {
      // Ver como…: edição bloqueada, mas abrir portas e mover tokens continuam permitidos
      if (this.isGm()) {
        const door = App.walls.doorAt(p, this.grid().size * 0.35);
        if (door && !tok) { App.state.toggleDoor(door, 'gm'); return; }
        if (tok) {
          App.tokens.select([tok.id]);
          if (!tok.locked) this._drag = { id: tok.id, from: { x: tok.x, y: tok.y }, last: { x: tok.x, y: tok.y }, srv: { x: tok.x, y: tok.y }, moved: false, token: tok };
          return;
        }
      }
      this._pan = { x: e.clientX, y: e.clientY }; return; // resto: só zoom/pan
    }

    // toque longo no vazio → ping | no token → menu
    if (e.pointerType !== 'mouse') {
      this._lpTimer = setTimeout(() => {
        if (tok) { App.ui.tokenMenu(tok, e.clientX, e.clientY); this._lpFired = true; }
        else this._sendPing(p);
        if (this._drag) this._drag = null;
        if (this._draft) this._cancelDrafts();
      }, LONGPRESS);
    }

    // calibração da grade (2 pontos)
    if (this.isGm() && this._calibrate) {
      const sp = this._snapOrigin ? null : p;
      this._calibrate.pts.push(p);
      App.render.addPing(p.x, p.y);
      if (this._calibrate.pts.length === 2 && this._calibrate.n) {
        const [a, b] = this._calibrate.pts;
        const d = dist(a.x, a.y, b.x, b.y);
        const g = this.grid();
        g.size = clamp(Math.round(d / this._calibrate.n), 8, 2000);
        App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty();
        App.ui?.toast(`Célula calibrada: ${g.size}px`, 'ok');
        this._calibrate = null;
      } else if (this._calibrate.pts.length >= 2) {
        this._calibrate = null;
      }
      return;
    }

    switch (this.tool) {
      case 'select': return this._selDown(e, p, tok);
      case 'ruler': return this._rulerDown(p);
      case 'tpl-circle': case 'tpl-cone': case 'tpl-square': return this._tplDown(p);
      case 'wall': return this._wallDown(e, p);
      case 'fog': return this._fogDown(e, p);
      case 'note': return this._noteDown(e, p);
      default: break;
    }
  }

  _move(e) {
    const prev = this.pointers.get(e.pointerId);
    if (prev) { prev.x = e.clientX; prev.y = e.clientY; }
    this._ptr = { x: e.clientX, y: e.clientY, touch: e.pointerType !== 'mouse' };
    if (this._pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const d = dist(a.x, a.y, b.x, b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      if (this._pinch.d > 0) App.render.zoomAt(this._pinch.cx, this._pinch.cy, d / this._pinch.d);
      App.render.panBy(this._pinch.cx - cx, this._pinch.cy - cy);
      this._pinch = { d, cx, cy };
      return;
    }
    if (this._pan) { App.render.panBy(e.clientX - this._pan.x, e.clientY - this._pan.y); this._pan = { x: e.clientX, y: e.clientY }; return; }
    const p = this.map(e);
    if (this.gridAlign?.drag) { const d = this.gridAlign.drag, g = this.grid(); g.offX = normOff(d.ox + (p.x - d.x0), g.size); g.offY = normOff(d.oy + (p.y - d.y0), g.size); App.ui?.updateGridAlignBar?.(); App.render.dirty(); return; }
    this._lastMap = p;
    if (this._epDrag) return this._epMove(p, e);
    if (this._drag) return this._dragMove(p, e);
    if (this._selRect) { this._selRect.b = p; App.render.dirty(); return; }
    if (this._draft) this._draftMove(p, e);
  }

  _up(e, cancel = false) {
    clearTimeout(this._lpTimer);
    if (this.pointers.size <= 1) document.body.classList.remove('drawing');
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2) this._pinch = null;
    if (cancel) { this._drag = null; this._selRect = null; this._draft = null; this._epDrag = null; App.render.dirty(); return; }
    const p = this.map(e);
    if (this._pan) { this._pan = null; return; }
    if (this.gridAlign?.drag) { this.gridAlign.drag = null; this._gridChanged(); return; }
    if (this._epDrag) return this._epEnd();
    if (this._drag) return this._dragEnd(p);
    if (this._selRect) return this._selUp(p);
    if (this._draft) this._draftUp(p, e);
  }

  _dbl(e) {
    const p = this.map(e);
    if (this._draft?.type === 'poly' || this._draft?.type === 'fopoly') this._finishPoly();
  }

  _contextMenu(e) {
    if (this.blocked()) return;
    const p = this.map(e);
    const tok = App.tokens.tokenAt(p.x, p.y, 14);
    if (tok) { App.ui.tokenMenu(tok, e.clientX, e.clientY); return; }
    if (this.isGm()) {
      const w = App.walls.wallAt(p, 12);
      if (w) { App.ui.wallMenu(w, e.clientX, e.clientY); return; }
    }
    App.ui.mapMenu(p, e.clientX, e.clientY);
  }

  // ================= ping / régua / gabaritos =================
  _sendPing(p) {
    if (App.state.isHost) { App.state.broadcast({ k: 'ping', x: p.x, y: p.y }); }
    else App.net.send({ k: 'ping', x: p.x, y: p.y });
    App.render.addPing(p.x, p.y);
  }

  // ================= alinhar a grade ao mapa =================
  startGridAlign() {
    if (!this.isGm()) return;
    this.gridAlign = { drag: null };
    this._cancelDrafts(); App.ui?.setTool?.('select');
    App.ui?.showGridAlignBar();
    App.render.dirty();
  }
  endGridAlign() {
    this.gridAlign = null; App.ui?.hideGridAlignBar(); this._gridChanged(); App.render.dirty();
  }
  _gridChanged() { App.state.markDirty(); App.state.broadcastGrid(); App.fog.invalidate?.(true); App.spatial?.touch?.(); App.render.dirty(); }
  _gridResize(dir, step, around) { // muda o tamanho mantendo o ponto sob o mouse (ou o centro da tela)
    const g = this.grid(), ns = clamp(g.size + dir * step, 8, 2000);
    const c = around || App.render.screenToMap(innerWidth / 2, innerHeight / 2);
    Object.assign(g, resizeAround(g, ns, c.x, c.y));
    App.ui?.updateGridAlignBar?.(); App.render.dirty(); clearTimeout(this._gridT); this._gridT = setTimeout(() => this._gridChanged(), 250);
  }
  _gridNudge(dx, dy) { const g = this.grid(); g.offX = normOff(g.offX + dx, g.size); g.offY = normOff(g.offY + dy, g.size); App.ui?.updateGridAlignBar?.(); App.render.dirty(); clearTimeout(this._gridT); this._gridT = setTimeout(() => this._gridChanged(), 250); }

  _snapOrigin(p) { // origem da régua/gabarito: vértice, ou centro da célula (tecla G)
    return gridSnap(this.grid(), p.x, p.y, this.rulerSnapCenter ? 'center' : 'vertex');
  }

  _rulerDown(p) {
    const a = this._snapOrigin(p);
    this._draft = { type: 'ruler', a, b: a };
    App.render.dirty();
  }

  _tplDown(p) {
    const a = this._snapOrigin(p);
    this._draft = { type: 'tpl', shape: this.tool.split('-')[1], a, b: a };
    App.render.dirty();
  }

  // ================= seleção / tokens =================
  _selDown(e, p, tok) {
    if (e.button === 2) return; // menu de contexto cuida
    // porta?
    if (this.isGm()) {
      const door = App.walls.doorAt(p, this.grid().size * 0.35);
      if (door && !tok) { App.state.toggleDoor(door, 'gm'); return; }
    } else {
      const walls = App.state.view.walls || [];
      for (const w of walls) {
        if (w.kind !== 'door' && !(w.kind === 'secret' && w.revealed)) continue; // porta secreta revelada também abre
        for (const s of w.segs) {
          const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
          if (dist(mid.x, mid.y, p.x, p.y) < this.grid().size * 0.4) {
            App.net.send({ k: 'door.toggle', id: w.id });
            return;
          }
        }
      }
    }
    if (tok) {
      const selectable = this.isGm() ? true : (App.state.view.tokens.has(tok.id));
      if (!selectable) { this._selRect = { a: p, b: p }; return; }
      if (this.isGm()) {
        if (e.shiftKey) { App.tokens.selected.has(tok.id) ? App.tokens.selected.delete(tok.id) : App.tokens.selected.add(tok.id); App.ui.refreshSelection(); return; }
        App.tokens.select([tok.id]);
      } else {
        App.tokens.select([tok.id]);
        // jogador só arrasta o próprio token
        const vtok = App.state.view.tokens.get(tok.id);
        const mine = vtok && App.state.view.players.find(pl => pl.id === App.state.view.ownPlayerId && vtok.owners?.includes(pl.id));
        if (!mine) return;
      }
      if (tok.locked) { App.ui?.toast('Token travado.', 'info', 1200); return; }
      this._drag = { id: tok.id, from: { x: tok.x, y: tok.y }, moved: false, token: this.isGm() ? tok : App.state.view.tokens.get(tok.id) };
      return;
    }
    if (this.isGm() && !App.state.scene().locks.walls) {
      // ponta de parede/arco: arrastar move todas as paredes ligadas; Alt solta só a selecionada
      const ep = App.walls.endpointAt(p, Math.max(8, 12 / App.render.cam.zoom));
      if (ep) {
        let pt = ep.pt, walls = ep.walls;
        if (e.altKey && walls.length > 1) {
          const w = walls[0];
          pt = { x: ep.pt.x, y: ep.pt.y };
          if (w.arc) { for (const k of ['a', 'm', 'b']) if (w.arc[k] === ep.pt) w.arc[k] = pt; App.walls.refreshArc(w); }
          else { const i = w.pts.indexOf(ep.pt); if (i >= 0) { w.pts[i] = pt; w.segs = [{ a: w.pts[0], b: w.pts[1] }]; } }
          walls = [w];
        }
        this._epDrag = { pt, walls, before: deepClone(App.state.scene().walls), moved: false };
        App.render.dirty();
        return;
      }
    }
    if (this.isGm()) {
      // parede selecionável com clique
      const w = App.walls.wallAt(p, 10);
      if (w) { App.ui.selectWall(w); return; }
    }
    this._selRect = { a: p, b: p };
  }

  _dragMove(p, e) {
    const d = this._drag;
    d.moved = true;
    const g = this.grid();
    let x = p.x, y = p.y;
    if (!e.altKey) { const sn = snapToken(g, x, y, d.token?.size); x = sn.x; y = sn.y; } // Alt desliga o encaixe; ímpar=centro, par=vértice
    if (this.isGm()) {
      const t = App.tokens.byId(d.id); if (!t) return;
      t.x = x; t.y = y;
      App.render.setTokenTarget(d.id, x, y);
      this._moveSend(d.id, x, y);
    } else {
      const vt = App.state.view.tokens.get(d.id); if (!vt) return;
      if (App.state.view.blockMove !== false) { // paredes que o jogador conhece: o token para na parede em vez de pedir e ser recusado
        if (d.last === null) return; // recusado pelo mestre: espera a posição aceita voltar
        const segs = [];
        for (const w of App.state.view.walls || []) if (App.walls.blocksMove(w)) for (const s of w.segs) segs.push(s);
        for (const from of [d.last, d.srv]) {
          if (!from) continue;
          for (const s of segs) if (segSegIntersect(from, { x, y }, s.a, s.b, 1e-6)) return;
        }
      }
      d.last = { x, y };
      vt.x = x; vt.y = y;
      App.render.setTokenTarget(d.id, x, y);
      this._moveSend(d.id, x, y, d.from.x, d.from.y);
    }
  }
  _dragEnd() {
    const d = this._drag; this._drag = null;
    if (!d || !d.moved) return;
    if (this.isGm()) {
      const t = App.tokens.byId(d.id); if (!t) return;
      const before = { ...t, x: d.from.x, y: d.from.y };
      const after = { ...t };
      App.undo.pushTokens(`mover ${t.name}`, [before], [after]);
      App.state.markDirty();
      App.state.broadcastToken(t);
      App.fog.invalidate(true); // atualização completa da névoa ao soltar
      App.spatial.touch();
    } else {
      // o mestre confirma com token.update; nada a fazer
    }
  }

  // ---------- arraste de ponta de parede/arco ----------
  _epMove(p, e) {
    const d = this._epDrag;
    d.moved = true;
    const sp = App.walls.snapPoint(p, { shift: e.shiftKey });
    d.pt.x = sp.x; d.pt.y = sp.y;
    for (const w of d.walls) if (w.arc) App.walls.refreshArc(w);
    App.render.dirty();
  }
  _epEnd() {
    const d = this._epDrag; this._epDrag = null;
    if (!d || !d.moved) { App.render.dirty(); return; }
    const after = App.state.scene().walls.slice();
    App.undo.pushWalls('mover ponta', d.before, after);
    App.state.markDirty();
    App.state.broadcastWalls();
    App.fog.invalidate(true);
    App.spatial.touch();
  }

  _selUp(p) {
    const r = this._selRect; this._selRect = null;
    if (!r) return;
    const dx = Math.abs(r.a.x - p.x), dy = Math.abs(r.a.y - p.y);
    if (dx < 6 && dy < 6) { // clique simples no vazio
      if (!this.isGm()) App.tokens.select([]);
      else if (!App.session?._menuOpen) App.tokens.select([]);
      App.ui.deselectWall();
      App.render.dirty(); return;
    }
    if (this.isGm()) {
      const box = { x0: Math.min(r.a.x, p.x), x1: Math.max(r.a.x, p.x), y0: Math.min(r.a.y, p.y), y1: Math.max(r.a.y, p.y) };
      const ids = App.state.scene().tokens.filter(t => t.x >= box.x0 && t.x <= box.x1 && t.y >= box.y0 && t.y <= box.y1).map(t => t.id);
      App.tokens.select(ids);
    }
    App.render.dirty();
  }

  // ================= paredes =================
  _wallDown(e, p) {
    if (!this.isGm()) return;
    if (App.state.scene().locks.walls) { App.ui.toast('Paredes travadas (painel de camadas).', 'warn'); return; }
    const sp = App.walls.snapPoint(p, { shift: e.shiftKey });
    this._magnetHit = sp && sp.magnet ? sp : null;
    const mode = this.sub.wallMode;
    if (mode === 'line' || mode === 'poly') {
      if (!this._draft || this._draft.type !== 'wallpoly') {
        this._draft = { type: 'wallpoly', pts: [sp], kind: this.sub.wallKind, mode };
      } else {
        const last = this._draft.pts[this._draft.pts.length - 1];
        const p2 = App.walls.angleLock && !e.shiftKey && this._draft.pts.length ? App.walls.angleSnap(last, sp) : sp;
        this._draft.pts.push(p2);
        if (mode === 'line') this._finishWallLine();
      }
    } else if (mode === 'rect') {
      if (!this._draft || this._draft.type !== 'wallrect') this._draft = { type: 'wallrect', a: sp, b: sp, kind: this.sub.wallKind };
      else { this._draft.b = sp; this._finishWallRect(); }
    } else if (mode === 'arc') {
      if (!this._draft || this._draft.type !== 'wallarc') this._draft = { type: 'wallarc', pts: [sp], kind: this.sub.wallKind };
      else {
        this._draft.pts.push(sp);
        if (this._draft.pts.length === 3) this._finishWallArc();
      }
    }
    App.render.dirty();
  }
  _finishWallLine() {
    const pts = this._draft.pts;
    if (pts.length >= 2) this._createWallsFromPts(pts);
    this._draft = null; App.ui.refreshHint();
  }
  _finishPoly() {
    if (this._draft?.type === 'wallpoly') { this._createWallsFromPts(this._draft.pts); this._draft = null; }
    else if (this._draft?.type === 'fopoly') { this._finishFogPoly(); }
    App.render.dirty();
  }
  _createWallsFromPts(pts) {
    const before = App.state.scene().walls.slice();
    const walls = [];
    for (let i = 0; i < pts.length - 1; i++) walls.push(App.walls.makeWall(this._draft.kind, pts[i], pts[i + 1]));
    App.state.scene().walls.push(...walls);
    App.undo.pushWalls('paredes', before, App.state.scene().walls.slice());
    App.state.markDirty(); App.state.broadcastWalls();
    this._draft = null;
  }
  _finishWallRect() {
    const { a, b, kind } = this._draft;
    const corners = [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }];
    const before = App.state.scene().walls.slice();
    const walls = [];
    for (let i = 0; i < 4; i++) walls.push(App.walls.makeWall(kind, corners[i], corners[(i + 1) % 4]));
    App.state.scene().walls.push(...walls);
    App.undo.pushWalls('retângulo', before, App.state.scene().walls.slice());
    App.state.markDirty(); App.state.broadcastWalls();
    this._draft = null;
  }
  _finishWallArc() {
    const [a, m, b] = this._draft.pts;
    const before = App.state.scene().walls.slice();
    const w = App.walls.makeArcWall(this._draft.kind, a, m, b);
    App.state.scene().walls.push(w);
    App.undo.pushWalls('arco', before, App.state.scene().walls.slice());
    App.state.markDirty(); App.state.broadcastWalls();
    this._draft = null;
  }

  // ================= névoa =================
  _fogPt(p, e) { return (this.sub.fogSnap && !e?.altKey) ? gridSnap(this.grid(), p.x, p.y, 'vertex') : p; }
  _fogDown(e, p) {
    if (!this.isGm()) return;
    const shape = this.sub.fogShape, reveal = this.sub.fogReveal, g = this.grid();
    if (shape === 'brush') { // uma pincelada = UMA operação (antes cada movimento gerava uma operação)
      const op = { shape: 'stroke', pts: [p], r: this.sub.brushCells * g.size, reveal };
      this._draft = { type: 'fogbrush', op, last: p }; App.fog.draftOp = op;
    } else if (shape === 'cells') { // pinta células inteiras da grade
      const op = { shape: 'cells', g: g.size, ox: normOff(g.offX, g.size), oy: normOff(g.offY, g.size), cells: [], reveal };
      this._draft = { type: 'fogcells', op, seen: new Set(), n: Math.max(1, Math.round(this.sub.brushCells)) };
      this._fogCellsAt(p); App.fog.draftOp = op;
    } else if (shape === 'rect') { // arrastar OU clicar nos dois cantos
      const q = this._fogPt(p, e);
      if (!this._draft || this._draft.type !== 'fogrect') this._draft = { type: 'fogrect', a: q, b: q, a0: p, reveal, dragged: false };
      else { this._draft.b = q; this._finishFogRect(); }
    } else if (shape === 'poly') {
      const q = this._fogPt(p, e);
      if (!this._draft || this._draft.type !== 'fopoly') this._draft = { type: 'fopoly', pts: [q], reveal };
      else if (this._draft.pts.length >= 3 && dist(q.x, q.y, this._draft.pts[0].x, this._draft.pts[0].y) < g.size * 0.3) { this._finishFogPoly(); } // clicar no 1º vértice fecha o polígono (Enter e duplo clique também)
      else { const l = this._draft.pts.at(-1); if (!l || l.x !== q.x || l.y !== q.y) this._draft.pts.push(q); } // o 2º clique do duplo clique não repete o vértice
    }
    App.render.dirty();
  }
  _fogCellsAt(p) { // n×n células em volta do ponteiro, sem repetir
    const d = this._draft, g = this.grid(), c = cellOf(g, p.x, p.y), lo = -Math.floor((d.n - 1) / 2);
    for (let dy = 0; dy < d.n; dy++) for (let dx = 0; dx < d.n; dx++) {
      const cx = c.cx + lo + dx, cy = c.cy + lo + dy, k = cx + ',' + cy;
      if (!d.seen.has(k)) { d.seen.add(k); d.op.cells.push([cx, cy]); }
    }
  }
  _finishFogStroke() {
    const d = this._draft; this._draft = null;
    const op = d?.op; App.fog.draftOp = null;
    if (op && ((op.pts && op.pts.length) || (op.cells && op.cells.length))) { const full = App.fog.paint(op); App.undo.pushFog(full); }
    App.render.dirty();
  }
  _finishFogRect() {
    const d = this._draft; this._draft = null;
    if (d && Math.abs(d.a.x - d.b.x) > 2 && Math.abs(d.a.y - d.b.y) > 2) { const full = App.fog.paint({ shape: 'rect', a: d.a, b: d.b, reveal: d.reveal }); App.undo.pushFog(full); }
    App.render.dirty();
  }
  _finishFogPoly() {
    if (this._draft.pts.length >= 3) {
      const op = { shape: 'poly', pts: this._draft.pts, reveal: this._draft.reveal };
      const full = App.fog.paint(op);
      App.undo.pushFog(full);
    }
    this._draft = null;
  }

  // ================= anotações do mestre =================
  _noteDown(e, p) {
    if (!this.isGm()) return;
    if (this.sub.noteMode === 'text') {
      App.ui.promptText('Texto da anotação', '').then(txt => {
        if (txt) {
          const sc = App.state.scene();
          const before = sc.notes.slice();
          sc.notes.push({ id: 'n' + Date.now(), type: 'text', x: p.x, y: p.y, text: txt, color: '#f1c40f', size: 16 });
          const after = sc.notes.slice();
          App.undo.push({ label: 'anotação de texto', undo: () => { const s2 = App.state.scene(); s2.notes = before.slice(); App.state.markDirty(); App.render.dirty(); }, redo: () => { const s2 = App.state.scene(); s2.notes = after.slice(); App.state.markDirty(); App.render.dirty(); } });
          App.state.markDirty();
        }
      });
      return;
    }
    this._draft = { type: 'note', pts: [p], color: '#f1c40f', width: 3 };
  }

  // ================= rascunhos em movimento =================
  _draftMove(p, e) {
    const d = this._draft;
    if (d.type === 'ruler') { d.b = this._snapOrigin(p); }
    else if (d.type === 'tpl') { d.b = p; }
    else if (d.type === 'wallrect') { d.b = App.walls.snapPoint(p, { shift: e.shiftKey }); }
    else if (d.type === 'fogrect') { d.b = this._fogPt(p, e); if (dist(d.a0.x, d.a0.y, p.x, p.y) > this.grid().size * 0.25) d.dragged = true; }
    else if (d.type === 'fogbrush') { if (dist(d.last.x, d.last.y, p.x, p.y) >= d.op.r * 0.3) { d.op.pts.push(p); d.last = p; } }
    else if (d.type === 'fogcells') { this._fogCellsAt(p); }
    else if (d.type === 'note') { d.pts.push(p); }
    App.render.dirty();
  }
  _draftUp(p, e) {
    const d = this._draft;
    if (!d) return;
    if (d.type === 'ruler') {
      const g = this.grid();
      const cells = dist(d.a.x, d.a.y, d.b.x, d.b.y) / g.size;
      if (cells > 0.05) {
        if (App.state.isHost) App.state.broadcast({ k: 'ruler', a: d.a, b: d.b });
        else App.net.send({ k: 'ruler', a: d.a, b: d.b });
        App.render.addRuler(d.a, d.b);
      }
      this._draft = null;
    } else if (d.type === 'tpl') {
      const g = this.grid();
      const sizeCells = dist(d.a.x, d.a.y, d.b.x, d.b.y) / g.size;
      const angle = Math.atan2(d.b.y - d.a.y, d.b.x - d.a.x);
      if (sizeCells >= 0.5) App.templates.show(d.shape, d.a.x, d.a.y, Math.round(sizeCells * 2) / 2, angle, { angleDeg: 60 });
      this._draft = null;
    } else if (d.type === 'note') {
      if (d.pts.length > 2) {
        const sc = App.state.scene();
        const before = sc.notes.slice();
        sc.notes.push({ id: 'n' + Date.now(), type: 'path', pts: d.pts, color: d.color, width: d.width });
        const after = sc.notes.slice();
        App.undo.push({ label: 'anotação', undo: () => { const s2 = App.state.scene(); s2.notes = before.slice(); App.state.markDirty(); App.render.dirty(); }, redo: () => { const s2 = App.state.scene(); s2.notes = after.slice(); App.state.markDirty(); App.render.dirty(); } });
        App.state.markDirty();
      }
      this._draft = null;
    } else if (d.type === 'fogbrush' || d.type === 'fogcells') {
      this._finishFogStroke(); // soltou o botão: a pincelada vira uma única operação
    } else if (d.type === 'fogrect') {
      if (d.dragged) this._finishFogRect(); // arrastou: termina; senão espera o segundo clique
    }
    App.render.dirty();
  }
  _cancelDrafts() { this._draft = null; this._selRect = null; if (App.fog) App.fog.draftOp = null; App.render.dirty(); }

  // ================= teclado =================
  async _key(e) {
    if (e.target.matches?.('input, textarea, select')) return;
    const k = e.key.toLowerCase();
    if (this.gridAlign && this.isGm()) { // alinhando a grade: setas deslocam, +/- mudam a célula, Enter/Esc concluem
      const st = e.shiftKey ? 10 : 1;
      if (k === 'enter' || k === 'escape') { this.endGridAlign(); e.preventDefault(); return; }
      if (k === 'arrowleft') { this._gridNudge(-st, 0); e.preventDefault(); return; }
      if (k === 'arrowright') { this._gridNudge(st, 0); e.preventDefault(); return; }
      if (k === 'arrowup') { this._gridNudge(0, -st); e.preventDefault(); return; }
      if (k === 'arrowdown') { this._gridNudge(0, st); e.preventDefault(); return; }
      if (k === '+' || k === '=') { this._gridResize(1, st > 1 ? 5 : 1); e.preventDefault(); return; }
      if (k === '-' || k === '_') { this._gridResize(-1, st > 1 ? 5 : 1); e.preventDefault(); return; }
    }
    if (e.code === 'Space') { this._space = true; e.preventDefault(); return; }
    if (k === 'escape') {
      if (App.session?.viewAs) { App.session.setViewAs(null); return; }
      if (this._draft) { this._cancelDrafts(); return; }
      if (!this.isGm()) App.tokens.select([]);
      App.ui?.closeMenus?.();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); e.shiftKey ? App.undo.redo() : App.undo.undo(); return; }
    if ((e.ctrlKey || e.metaKey) && k === 'y') { e.preventDefault(); App.undo.redo(); return; }
    if (!this.isGm()) {
      if (k === 'escape') App.tokens.select([]);
      return;
    }
    if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && /^Digit[0-9]$/.test(e.code) && App.state.isHost && App.audio) { // mesa de som: Shift+1…9 = efeitos, Shift+0 = silêncio total
      e.preventDefault();
      if (e.code === 'Digit0') { App.ui.audioPanic(); return; }
      const sfx = App.audio.sfx[+e.code.slice(5) - 1];
      if (sfx) App.audio.playSfx(sfx.id); else App.ui.toast(`Sem efeito ${e.code.slice(5)} na mesa de som.`, 'info', 1200);
      return;
    }
    if (e.altKey && /^Digit[1-9]$/.test(e.code)) { // marcadores de câmera (e.code: não depende do layout nem do Alt)
      e.preventDefault();
      const mk = App.state.scene().markers[+e.code.slice(5) - 1];
      if (mk) { App.render.panTo(mk.x, mk.y, mk.zoom); App.ui.toast(`Marcador: ${mk.name}`, 'info', 1200); }
      return;
    }
    if (k === 'v' && !e.ctrlKey) { App.ui?.cycleViewAs?.(); return; }
    if (k === 'l') {
      const sel = App.tokens.selectedTokens();
      if (sel.length) sel.forEach(t => App.undo.toggleLockToken(t.id));
      return;
    }
    if (k === 'g') { this.rulerSnapCenter = !this.rulerSnapCenter; App.ui.toast(`Origem: ${this.rulerSnapCenter ? 'centro' : 'vértice'} da célula`, 'info', 1200); return; }
    if (/^[0-4]$/.test(k) && App.tokens.selected.size) {
      const t = App.tokens.selectedTokens()[0];
      if (k === '0') App.spatial.stopToken(t.id);
      else App.spatial.play(t, +k - 1) || App.ui.toast(`Sem som ${k} neste token.`, 'info', 1200);
      return;
    }
    if (k === 'delete' || k === 'backspace') {
      const sel = App.tokens.selectedTokens();
      if (sel.length && !this.blocked()) {
        if (await App.ui.confirm(`Excluir ${sel.length} token(s)?`)) {
          App.undo.push({ label: 'excluir tokens', undo: () => { App.state.scene().tokens.push(...sel); sel.forEach(t => App.state.broadcastToken(t)); }, redo: () => App.state.hostDeleteTokens(sel.map(t => t.id)) });
          App.state.hostDeleteTokens(sel.map(t => t.id));
        }
      }
      return;
    }
    if (k === 'enter' && (this._draft?.type === 'wallpoly' || this._draft?.type === 'fopoly')) { this._finishPoly(); return; }
  }

  // desenho dos rascunhos (chamado pelo render)
  onOverlay(ctx) {
    const d = this._draft;
    const R = App.render;
    // lupa durante o arraste por toque (o dedo não cobre o ponto)
    if (this._ptr && this._ptr.touch && d && ['wallpoly', 'wallrect', 'wallarc', 'fogrect', 'fogbrush', 'fogcells', 'fopoly', 'tpl', 'ruler'].includes(d.type)) {
      this._drawLoupe(ctx);
    }
    if (this.tool === 'fog' && !d && this._ptr && !this._ptr.touch && this.isGm()) this._drawFogCursor(ctx);
    if (this._selRect) {
      const a = R.mapToScreen(this._selRect.a.x, this._selRect.a.y), b = R.mapToScreen(this._selRect.b.x, this._selRect.b.y);
      ctx.save(); ctx.strokeStyle = '#7cb3e9'; ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      ctx.fillStyle = 'rgba(124,179,233,0.08)';
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y));
      ctx.restore();
    }
    if (!d) return;
    const line = (a, b, color, dash) => {
      const pa = R.mapToScreen(a.x, a.y), pb = R.mapToScreen(b.x, b.y);
      ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 2; if (dash) ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); ctx.restore();
    };
    if (d.type === 'ruler') {
      line(d.a, d.b, '#f1c40f', [8, 6]);
      const pa = R.mapToScreen(d.a.x, d.a.y);
      ctx.fillStyle = '#f1c40f'; ctx.beginPath(); ctx.arc(pa.x, pa.y, 4, 0, Math.PI * 2); ctx.fill();
      const cells = dist(d.a.x, d.a.y, d.b.x, d.b.y) / this.grid().size;
      const pb = R.mapToScreen(d.b.x, d.b.y);
      ctx.font = '13px system-ui';
      ctx.fillText(`${cells.toFixed(1).replace('.', ',')} cel.`, pb.x + 10, pb.y - 8);
    } else if (d.type === 'tpl') {
      const g = this.grid();
      const sizeCells = Math.max(0.5, dist(d.a.x, d.a.y, d.b.x, d.b.y) / g.size);
      const pa = R.mapToScreen(d.a.x, d.a.y), pb = R.mapToScreen(d.b.x, d.b.y);
      ctx.save(); ctx.strokeStyle = '#e67e22'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]);
      if (d.shape === 'circle') { ctx.beginPath(); ctx.arc(pa.x, pa.y, sizeCells * g.size * R.cam.zoom, 0, Math.PI * 2); ctx.stroke(); }
      else if (d.shape === 'square') { const s = sizeCells * g.size * R.cam.zoom; ctx.strokeRect(pa.x - s / 2, pa.y - s / 2, s, s); }
      else { // cone
        const ang = Math.atan2(d.b.y - d.a.y, d.b.x - d.a.x);
        const half = 60 * Math.PI / 360, r = sizeCells * g.size * R.cam.zoom;
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y);
        ctx.arc(pa.x, pa.y, r, ang - half, ang + half); ctx.closePath(); ctx.stroke();
      }
      ctx.restore();
    } else if (d.type === 'wallpoly' || d.type === 'wallrect' || d.type === 'wallarc') {
      const col = { wall: '#aab4cc', door: '#eea849', secret: '#aa6edc', window: '#58bedc', invisible: '#95a' }[d.kind] || '#aab';
      if (d.type === 'wallpoly') for (let i = 0; i < d.pts.length - 1; i++) line(d.pts[i], d.pts[i + 1], col);
      else if (d.type === 'wallrect') { const a = d.a, b = d.b; line(a, { x: b.x, y: a.y }, col); line({ x: b.x, y: a.y }, b, col); line(b, { x: a.x, y: b.y }, col); line({ x: a.x, y: b.y }, a, col); }
      else if (d.type === 'wallarc' && d.pts.length === 2) line(d.pts[0], d.pts[1], col, [4, 4]);
      const last = d.type === 'wallrect' ? d.b : d.pts?.[d.pts.length - 1];
      if (last) { const pl = R.mapToScreen(last.x, last.y); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(pl.x, pl.y, 4, 0, Math.PI * 2); ctx.fill(); }
      // indicador do ímã (ponto encaixado em ponta/interseção existente)
      if (this._magnetHit) {
        const pm = R.mapToScreen(this._magnetHit.x, this._magnetHit.y);
        ctx.save(); ctx.strokeStyle = '#2ecc71'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(pm.x, pm.y, 7, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
      }
      // ângulo atual ao lado do cursor/dedo (trava de ângulo ativa)
      if (d.type === 'wallpoly' && d.pts.length && App.walls.angleLock && this._ptr) {
        const a = d.pts[d.pts.length - 1];
        const tx = this._lastMap?.x ?? a.x, ty = this._lastMap?.y ?? a.y;
        const deg = Math.round(Math.atan2(ty - a.y, tx - a.x) * 180 / Math.PI);
        const shown = ((deg % 360) + 360) % 360;
        ctx.save(); ctx.fillStyle = '#f1c40f'; ctx.font = '12px system-ui';
        ctx.fillText(`${shown}°`, this._ptr.x + 16, this._ptr.y - 12); ctx.restore();
      }
    } else if (d.type === 'fogrect') {
      const col = d.reveal ? '#2ecc71' : '#e74c3c';
      line(d.a, { x: d.b.x, y: d.a.y }, col); line({ x: d.b.x, y: d.a.y }, d.b, col); line(d.b, { x: d.a.x, y: d.b.y }, col); line({ x: d.a.x, y: d.b.y }, d.a, col);
    } else if (d.type === 'fopoly') {
      for (let i = 0; i < d.pts.length - 1; i++) line(d.pts[i], d.pts[i + 1], d.reveal ? '#2ecc71' : '#e74c3c', [5, 4]);
      line(d.pts[0], d.pts[d.pts.length - 1], d.reveal ? '#2ecc71' : '#e74c3c', [2, 5]);
    }
  }
  _drawFogCursor(ctx) { // prévia do que será pintado: círculo do pincel, células ou ponto de encaixe
    const R = App.render, g = this.grid(), z = R.cam.zoom, pt = R.screenToMap(this._ptr.x, this._ptr.y);
    const col = this.sub.fogReveal ? '#2ecc71' : '#e74c3c', shape = this.sub.fogShape;
    ctx.save(); ctx.strokeStyle = col; ctx.fillStyle = col + '22'; ctx.lineWidth = 1.5;
    if (shape === 'brush') { ctx.beginPath(); ctx.arc(this._ptr.x, this._ptr.y, this.sub.brushCells * g.size * z, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    else if (shape === 'cells') {
      const n = Math.max(1, Math.round(this.sub.brushCells)), c = cellOf(g, pt.x, pt.y), lo = -Math.floor((n - 1) / 2), r = cellRect(g, c.cx + lo, c.cy + lo), a = R.mapToScreen(r.x, r.y);
      ctx.fillRect(a.x, a.y, n * g.size * z, n * g.size * z); ctx.strokeRect(a.x, a.y, n * g.size * z, n * g.size * z);
    } else { const q = this._fogPt(pt, null), a = R.mapToScreen(q.x, q.y); ctx.beginPath(); ctx.moveTo(a.x - 8, a.y); ctx.lineTo(a.x + 8, a.y); ctx.moveTo(a.x, a.y - 8); ctx.lineTo(a.x, a.y + 8); ctx.stroke(); }
    ctx.restore();
  }
  // lupa: amplia a região sob o dedo num círculo deslocado do toque
  _drawLoupe(ctx) {
    const R = App.render;
    const px = this._ptr.x, py = this._ptr.y;
    const RAD = 62, Z = 2.4, dpr = R.dpr || 1;
    let mx = px - RAD * 2 - 24, my = py - RAD - 24;
    if (mx < 8) mx = Math.min(px + 24, innerWidth - RAD * 2 - 8);
    my = clamp(my, 8, Math.max(8, innerHeight - RAD * 2 - 8));
    const src = (RAD * 2 / Z) * dpr;
    ctx.save();
    ctx.beginPath(); ctx.arc(mx + RAD, my + RAD, RAD, 0, Math.PI * 2); ctx.clip();
    try { ctx.drawImage(R.canvas, px * dpr - src / 2, py * dpr - src / 2, src, src, mx, my, RAD * 2, RAD * 2); } catch (e) {}
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = '#7cb3e9'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(mx + RAD, my + RAD, RAD, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#f1c40f';
    ctx.beginPath();
    ctx.moveTo(mx + RAD - 9, my + RAD); ctx.lineTo(mx + RAD + 9, my + RAD);
    ctx.moveTo(mx + RAD, my + RAD - 9); ctx.lineTo(mx + RAD, my + RAD + 9); ctx.stroke();
    ctx.restore();
  }
}

function snapC(v, cell, off) {
  return Math.round((v - off) / cell) * cell + off;
}
export { snapC };
