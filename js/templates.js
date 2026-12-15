// templates.js — gabaritos de área: círculo, cone e "cubo" (quadrado), em células
import { App, uid, dist, clamp } from './util.js';
import { cellOf, cellCenter as gridCellCenter, cellRect } from './grid.js';

export class Templates {
  constructor() {
    this.active = [];       // {id, shape, x, y, size, angle, by, gm, pinned, t}
    this._lastSend = 0;
    this.snapCenter = false; // origem: vértice (false) ou centro (true) — alterna como a régua
  }

  cell() { return App.state.isHost ? App.state.scene().grid.size : App.state.view.grid.size; }

  // cria/atualiza localmente e transmite (mestre e jogador usam o mesmo caminho)
  show(shape, x, y, size, angle = 0, opts = {}) {
    const t = {
      id: opts.id || uid('tpl'), shape, x, y, size: Math.max(0.1, size), angle,
      by: App.state.isHost ? 'Mestre' : (App.state.view.players.find(p => p.own)?.name || 'Jogador'),
      gm: App.state.isHost, pinned: !!opts.pin, t: Date.now(),
    };
    const existing = this.active.findIndex(a => a.id === t.id);
    if (existing >= 0) this.active[existing] = t; else this.active.push(t);
    this._send(t);
    // gabarito do jogador some em 10 s (a menos que fixado pelo mestre)
    if (!t.gm || !t.pinned) {
      clearTimeout(t._timeout);
      t._timeout = setTimeout(() => this.clear(t.id), t.gm ? 0 : 10000);
    }
    if (t.gm && !t.pinned) { clearTimeout(t._timeout); t._timeout = setTimeout(() => this.clear(t.id), 30000); }
    App.render?.dirty();
    return t;
  }
  clear(id) {
    this.active = this.active.filter(t => t.id !== id);
    if (App.state.isHost || App.net.conn) this._sendClear(id);
    App.render?.dirty();
    App.ui?.refreshTemplateList();
  }
  clearAll() { for (const t of [...this.active]) this.clear(t.id); }
  pin(t) {
    t.pinned = true; clearTimeout(t._timeout); this._send(t); App.ui?.refreshTemplateList();
    App.undo?.push({
      label: 'fixar gabarito',
      undo: () => { const cur = this.active.find(x => x.id === t.id); if (cur) { cur.pinned = false; this.clear(t.id); } },
      redo: () => { this.show(t.shape, t.x, t.y, t.size, t.angle, { id: t.id, pin: true }); },
    });
  }
  unpin(t) { t.pinned = false; t._timeout = setTimeout(() => this.clear(t.id), 30000); this._send(t); App.ui?.refreshTemplateList(); }

  _send(t) {
    const nowT = performance.now();
    if (nowT - this._lastSend < 66 && !t.pinned) { clearTimeout(this._tSend); this._tSend = setTimeout(() => this._send(t), 70); return; } // limite 15/s, sem perder o último envio
    this._lastSend = nowT;
    const msg = { k: 'template.show', id: t.id, shape: t.shape, x: t.x, y: t.y, size: t.size, angle: t.angle, by: t.by, gm: t.gm, pinned: t.pinned };
    if (App.state.isHost) App.state.broadcast(msg);
    else App.net.send(msg);
  }
  _sendClear(id) {
    if (App.state.isHost) App.state.broadcast({ k: 'template.clear', id });
    else App.net.send({ k: 'template.clear', id });
  }

  // recebido pela rede (jogador/mestre veem gabaritos dos outros)
  remoteShow(msg) {
    if (![msg.x, msg.y, msg.size, msg.angle].every(Number.isFinite) || !['circle', 'cone', 'square'].includes(msg.shape)) return;
    msg = { ...msg, size: clamp(msg.size, 0.1, 60) }; // tamanho absurdo travaria o cálculo de células
    let t = this.active.find(a => a.id === msg.id);
    if (!t) { t = { id: msg.id }; this.active.push(t); }
    Object.assign(t, msg);
    clearTimeout(t._timeout);
    if (!t.pinned) t._timeout = setTimeout(() => { this.active = this.active.filter(x => x.id !== t.id); App.render?.dirty(); }, t.gm ? 30000 : 10000);
    App.render?.dirty();
    App.ui?.refreshTemplateList();
  }
  remoteClear(id) { this.active = this.active.filter(t => t.id !== id); App.render?.dirty(); App.ui?.refreshTemplateList(); }

  // ---------- geometria ----------
  cells(t) {
    const grid = App.state.isHost ? App.state.scene().grid : App.state.view.grid;
    const g = grid.size;
    const cellCenter = (cx, cy) => gridCellCenter(grid, cx, cy);
    const out = [];
    const r = t.shape === 'circle' ? t.size * g : t.shape === 'square' ? t.size * g / 2 : t.size * g;
    const c0 = cellOf(grid, t.x - r, t.y - r), c1 = cellOf(grid, t.x + r, t.y + r);
    const minCx = c0.cx, maxCx = c1.cx, minCy = c0.cy, maxCy = c1.cy;
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const c = cellCenter(cx, cy);
        if (this.contains(t, c.x, c.y)) out.push({ cx, cy, x: c.x, y: c.y });
      }
    }
    return out;
  }
  contains(t, px, py) {
    const grid = App.state.isHost ? App.state.scene().grid : App.state.view.grid;
    const g = grid.size;
    if (t.shape === 'circle') return dist(px, py, t.x, t.y) <= t.size * g;
    if (t.shape === 'square') return Math.abs(px - t.x) <= t.size * g / 2 && Math.abs(py - t.y) <= t.size * g / 2;
    // cone: ângulo 60° (padrão), origem t, direção t.angle, comprimento t.size células
    const half = (t.angleDeg || 60) * Math.PI / 360;
    const d = dist(px, py, t.x, t.y);
    if (d > t.size * g) return false;
    if (d < 1) return true;
    let a = Math.atan2(py - t.y, px - t.x) - t.angle;
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return Math.abs(a) <= half;
  }
  tokensInside(t) {
    const list = App.state.isHost ? App.state.scene().tokens : [...App.state.view.tokens.values()];
    return list.filter(tok => this.contains(t, tok.x, tok.y));
  }

  // desenho no canvas (chamado pelo render)
  _drawAll(ctx, grid) {
    for (const t of this.active) {
      const g = grid.size;
      ctx.save();
      ctx.strokeStyle = t.gm ? '#e67e22' : '#f1c40f';
      ctx.fillStyle = t.gm ? 'rgba(230,126,34,0.10)' : 'rgba(241,196,15,0.10)';
      ctx.lineWidth = 2;
      if (t.shape === 'circle') {
        ctx.beginPath(); ctx.arc(t.x, t.y, t.size * g, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      } else if (t.shape === 'square') {
        const s = t.size * g;
        ctx.fillRect(t.x - s / 2, t.y - s / 2, s, s);
        ctx.strokeRect(t.x - s / 2, t.y - s / 2, s, s);
      } else {
        const half = (t.angleDeg || 60) * Math.PI / 360, r = t.size * g;
        ctx.beginPath(); ctx.moveTo(t.x, t.y);
        ctx.arc(t.x, t.y, r, t.angle - half, t.angle + half); ctx.closePath();
        ctx.fill(); ctx.stroke();
      }
      // células cobertas realçadas
      ctx.fillStyle = t.gm ? 'rgba(230,126,34,0.22)' : 'rgba(241,196,15,0.22)';
      for (const c of this.cells(t)) { const r = cellRect(grid, c.cx, c.cy); ctx.fillRect(r.x + 1, r.y + 1, g - 2, g - 2); }
      ctx.restore();
    }
  }

  // exibe a lista de tokens dentro da área no painel
  describe(t) {
    const unit = (App.state.isHost ? App.state.scene().grid : App.state.view.grid);
    const u = `${unit.scale} ${unit.unit}`;
    if (t.shape === 'circle') return `Círculo: raio ${t.size} cel. (${(t.size * unit.scale).toFixed(1).replace('.', ',')} ${unit.unit})`;
    if (t.shape === 'square') return `Cubo: lado ${t.size} cel. (${(t.size * unit.scale).toFixed(1).replace('.', ',')} ${unit.unit})`;
    return `Cone: ${t.size} cel. (${(t.size * unit.scale).toFixed(1).replace('.', ',')} ${unit.unit}), ${t.angleDeg || 60}°`;
  }
}
