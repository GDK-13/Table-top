// render.js — canvas 2D em camadas: mapa, grade, auras, tokens, paredes, névoa,
// gabaritos, anotações do mestre e sobreposições (régua, ping, seleção)
import { App, clamp, dist } from './util.js';
import { gridLines } from './grid.js';
import { drawIcon } from './icons.js';

export class Render {
  constructor() {
    this.canvas = document.getElementById('board');
    this.ctx = this.canvas.getContext('2d');
    this.cam = { x: 0, y: 0, zoom: 1 };
    this._dirty = true;
    this._pos = new Map();      // interpolação: tokenId -> {x,y}
    this._targets = new Map();
    this._anim = [];            // pings/régua temporários
    this._camAnim = null;
    this._raf = requestAnimationFrame(() => this._frame());
    this._resize();
    addEventListener('resize', () => this._resize());
  }

  _resize() {
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = innerWidth * dpr;
    this.canvas.height = innerHeight * dpr;
    this.canvas.style.width = innerWidth + 'px';
    this.canvas.style.height = innerHeight + 'px';
    this.dpr = dpr;
    this.dirty();
  }

  dirty() { this._dirty = true; }
  grid() { return App.state.isHost ? App.state.scene()?.grid : App.state.view.grid; }
  mapSize() { return App.state.isHost ? { w: App.state.scene()?.mapW || 0, h: App.state.scene()?.mapH || 0 } : { w: App.state.view.mapW || 0, h: App.state.view.mapH || 0 }; }

  // ---------- câmera ----------
  screenToMap(sx, sy) { return { x: this.cam.x + (sx - innerWidth / 2) / this.cam.zoom, y: this.cam.y + (sy - innerHeight / 2) / this.cam.zoom }; }
  mapToScreen(mx, my) { return { x: (mx - this.cam.x) * this.cam.zoom + innerWidth / 2, y: (my - this.cam.y) * this.cam.zoom + innerHeight / 2 }; }
  zoomAt(sx, sy, factor) {
    const before = this.screenToMap(sx, sy);
    this.cam.zoom = clamp(this.cam.zoom * factor, 0.05, 8);
    const after = this.screenToMap(sx, sy);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.dirty();
  }
  panBy(dx, dy) { this.cam.x -= dx / this.cam.zoom; this.cam.y -= dy / this.cam.zoom; this.dirty(); }
  panTo(x, y, zoom = null) {
    this._camAnim = { from: { ...this.cam }, to: { x, y, zoom: zoom || this.cam.zoom }, t0: performance.now(), dur: 450 };
    this.dirty();
  }
  fitMap() {
    const { w, h } = this.mapSize();
    if (!w) return;
    this.cam.zoom = clamp(Math.min(innerWidth / w, innerHeight / h) * 0.95, 0.05, 8);
    this.cam.x = w / 2; this.cam.y = h / 2;
    this._camAnim = null;
    this.dirty();
  }

  // ---------- fontes de dados conforme o papel ----------
  data() {
    const st = App.state;
    if (st.isHost) {
      const va = App.session?.viewAs;
      if (va) {
        const part = va === 'group' ? null : st.part(va);
        return {
          tokens: st.tokensFor(part), walls: st.wallsFor(part),
          fogCanvas: () => App.fog.localFogCanvas(part ? App.fog.scopeKey(part) : 'gmview'),
          gmView: true, opaqueFog: true, scene: st.scene(), lights: App.fog.lightsNow(),
        };
      }
      return { tokens: st.scene().tokens, walls: st.scene().walls, fogCanvas: () => App.fog.localFogCanvas('gmview'), gmView: true, opaqueFog: false, scene: st.scene(), lights: App.fog.lightsNow() };
    }
    return {
      tokens: [...st.view.tokens.values()], walls: st.view.walls,
      fogCanvas: () => App.fog.clientFogFrame(), gmView: false, opaqueFog: true, scene: null, lights: st.view.fog?.lights || [],
    };
  }

  // ---------- loop ----------
  _frame() {
    this._raf = requestAnimationFrame(() => this._frame());
    // interpolações e animações
    let anim = false;
    for (const [id, tgt] of this._targets) {
      const p = this._pos.get(id) || { x: tgt.x, y: tgt.y };
      const nx = p.x + (tgt.x - p.x) * 0.35, ny = p.y + (tgt.y - p.y) * 0.35;
      this._pos.set(id, { x: nx, y: ny });
      if (Math.abs(tgt.x - nx) > 0.5 || Math.abs(tgt.y - ny) > 0.5) anim = true;
      else this._targets.delete(id);
    }
    if (this._camAnim) {
      const a = this._camAnim, t = clamp((performance.now() - a.t0) / a.dur, 0, 1);
      const e = 1 - Math.pow(1 - t, 3);
      this.cam.x = a.from.x + (a.to.x - a.from.x) * e;
      this.cam.y = a.from.y + (a.to.y - a.from.y) * e;
      this.cam.zoom = a.from.zoom + (a.to.zoom - a.from.zoom) * e;
      if (t >= 1) this._camAnim = null;
      anim = true;
    }
    if (this._anim.length) {
      const nowT = performance.now();
      this._anim = this._anim.filter(a => nowT - a.t0 < a.dur);
      anim = true;
    }
    if (this._glowActive) { // fogo tremulando: ~30 quadros/s enquanto houver tocha acesa com oscilação
      const nowG = performance.now();
      if (nowG - (this._lastGlow || 0) >= 33) { this._lastGlow = nowG; anim = true; }
    }
    if (this._dirty || anim) { this._dirty = false; this._draw(); }
  }

  setTokenTarget(id, x, y) { this._targets.set(id, { x, y }); if (!this._pos.has(id)) this._pos.set(id, { x, y }); }
  tokenPos(t) {
    if (App.state.isHost && !App.session?.viewAs) return t;
    const p = this._pos.get(t.id);
    return p ? { ...t, x: p.x, y: p.y } : t;
  }

  addPing(x, y, label = '') { this._anim.push({ type: 'ping', x, y, t0: performance.now(), dur: 1600, label }); }
  addRuler(a, b, cells, unit) { this._anim = this._anim.filter(x => x.type !== 'ruler'); this._anim.push({ type: 'ruler', a, b, cells, unit, t0: performance.now(), dur: 5000 }); }

  // ---------- desenho ----------
  _draw() {
    const ctx = this.ctx, d = this.data();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    ctx.fillStyle = '#0b0d14';
    ctx.fillRect(0, 0, innerWidth, innerHeight);
    const grid = this.grid(); const { w: mapW, h: mapH } = this.mapSize();
    if (!grid || !mapW) { this._drawEmptyHint(ctx); return; }

    ctx.save();
    ctx.translate(innerWidth / 2, innerHeight / 2);
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(-this.cam.x, -this.cam.y);

    // 1) mapa
    const mapHash = App.state.isHost ? d.scene.mapAsset : App.state.view.mapAsset;
    const img = App.assets?.imageSync(mapHash);
    if (img) ctx.drawImage(img, 0, 0, mapW, mapH);
    else { ctx.fillStyle = '#151827'; ctx.fillRect(0, 0, mapW, mapH); this._requestMap(mapHash); }

    // 2) grade
    this._drawGrid(ctx, grid, mapW, mapH);

    // 3) auras
    for (const t of d.tokens) this._drawAuras(ctx, t, grid);

    // 4) tokens
    for (const t of d.tokens) this._drawToken(ctx, t, grid, d.gmView);

    // 4b) brilho das tochas (fogo); a névoa por cima mantém escuro o que ninguém ilumina
    this._drawLights(ctx, d.lights || [], grid);

    // 5) paredes/portas
    this._drawWalls(ctx, d.walls, grid, d.gmView);

    // 6) névoa
    const fogC = d.fogCanvas();
    if (fogC) {
      ctx.save();
      ctx.globalAlpha = d.opaqueFog ? 1 : 0.45;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(fogC, 0, 0, mapW, mapH);
      ctx.restore();
    }

    // 7) gabaritos
    App.templates?._drawAll?.(ctx, grid);

    // 8) anotações do mestre (nunca no Ver como…)
    if (d.gmView && !App.session?.viewAs) this._drawNotes(ctx, d.scene);

    ctx.restore();

    // 9) sobreposições de tela
    this._drawOverlays(ctx);
  }

  // retratos de token: carrega do banco na 1ª vez; se ainda não chegou (jogador baixando), tenta de novo depois
  _requestImage(hash) {
    this._imgPending = this._imgPending || new Set(); this._imgMiss = this._imgMiss || new Map();
    if (this._imgPending.has(hash)) return;
    const miss = this._imgMiss.get(hash);
    if (miss && performance.now() - miss < 1500) return;
    this._imgPending.add(hash);
    Promise.resolve(App.assets?.getImage(hash)).then((img) => {
      this._imgPending.delete(hash);
      if (img) this.dirty();
      else { this._imgMiss.set(hash, performance.now()); setTimeout(() => this.dirty(), 1600); }
    }).catch(() => { this._imgPending.delete(hash); });
  }

  async _requestMap(hash) {
    if (!hash) return;
    if (this._mapReq === hash) return;
    this._mapReq = hash;
    await App.assets?.getImage(hash);
    this._mapReq = null;
    this.dirty();
  }

  _drawEmptyHint(ctx) {
    ctx.fillStyle = '#5a6080';
    ctx.font = '15px system-ui';
    ctx.textAlign = 'center';
    const msg = App.state.isHost ? 'Abra o painel Cenas e envie um mapa para começar' : 'Aguardando o mestre preparar a cena…';
    ctx.fillText(msg, innerWidth / 2, innerHeight / 2);
    ctx.textAlign = 'left';
  }

  _drawGrid(ctx, grid, mapW, mapH) {
    const g = grid.size;
    if (g < 4) return;
    const view = this._view(), align = !!App.input?.gridAlign;
    const { xs, ys } = gridLines(grid, view.x0, view.y0, view.x1, view.y1, mapW, mapH); // as mesmas linhas do encaixe
    ctx.save();
    ctx.strokeStyle = align ? 'rgba(255,214,90,0.9)' : 'rgba(160,170,210,0.18)';
    ctx.lineWidth = (align ? 1.6 : 1) / this.cam.zoom;
    ctx.beginPath();
    for (const x of xs) { ctx.moveTo(x, Math.max(0, view.y0)); ctx.lineTo(x, Math.min(mapH, view.y1)); }
    for (const y of ys) { ctx.moveTo(Math.max(0, view.x0), y); ctx.lineTo(Math.min(mapW, view.x1), y); }
    ctx.stroke();
    if (align && g * this.cam.zoom > 18) { // centros das células: ajudam a conferir o alinhamento
      ctx.fillStyle = 'rgba(255,214,90,0.8)';
      for (const x of xs) for (const y of ys) { ctx.beginPath(); ctx.arc(x + g / 2, y + g / 2, 2.2 / this.cam.zoom, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.restore();
  }
  _view() {
    const a = this.screenToMap(0, 0), b = this.screenToMap(innerWidth, innerHeight);
    return { x0: a.x - 100, y0: a.y - 100, x1: b.x + 100, y1: b.y + 100 };
  }

  _drawAuras(ctx, t0, grid) {
    const t = this.tokenPos(t0); // acompanha a animação de movimento
    for (const a of t0.auras || []) {
      const r = a.radius * grid.size;
      if (r <= 0) continue;
      ctx.save();
      ctx.globalAlpha = a.opacity ?? 0.25;
      ctx.fillStyle = a.color || '#f1c40f';
      if (a.cutWalls) {
        const poly = App.fog?.tokenVisionPoly?.(t, a.radius);
        if (poly) { ctx.beginPath(); poly.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.fill(); }
        else { ctx.beginPath(); ctx.arc(t.x, t.y, r, 0, Math.PI * 2); ctx.fill(); }
      } else { ctx.beginPath(); ctx.arc(t.x, t.y, r, 0, Math.PI * 2); ctx.fill(); }
      ctx.restore();
    }
  }

  // brilho de fogo: gradiente radial quente, recortado pelo polígono de luz (não atravessa paredes),
  // com tremulação suave por tocha (fase própria) — a intensidade e a oscilação vêm de cada tocha
  _drawLights(ctx, lights, grid) {
    let anim = false;
    const tt = performance.now() / 1000;
    for (const L of lights) {
      const poly = L.dpoly || L.poly;
      const Rt = (L.R || 0) + (L.D || 0);
      if (!poly || Rt <= 0 || (L.i || 0) <= 0) continue;
      const f = L.f || 0;
      if (f > 0) anim = true;
      const ph = phaseOf(L.id);
      // três ondas de frequências diferentes + um "estalo" ocasional = chama irregular, sem parecer um pulso regular
      const n = 0.5 * Math.sin(tt * 6.3 + ph) + 0.3 * Math.sin(tt * 11.7 + ph * 1.7) + 0.2 * Math.sin(tt * 19.3 + ph * 2.9);
      const pop = Math.pow(Math.max(0, Math.sin(tt * 2.3 + ph * 3.1)), 12) * 0.5;
      const k = 1 + f * (0.07 * n + 0.03 * pop);           // raio do brilho
      const a = Math.min(1.4, L.i * (1 + f * (0.30 * n + 0.18 * pop))); // brilho
      const [r, g, b] = hexRgb(L.c);
      ctx.save();
      ctx.beginPath(); poly.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.closePath(); ctx.clip();
      ctx.globalCompositeOperation = 'screen';
      const R = Rt * k;
      const gr = ctx.createRadialGradient(L.x, L.y, 0, L.x, L.y, R);
      gr.addColorStop(0, `rgba(${r},${g},${b},${0.50 * a})`);
      gr.addColorStop(0.30, `rgba(${r},${g},${b},${0.30 * a})`);
      gr.addColorStop(0.65, `rgba(${r},${Math.round(g * 0.8)},${Math.round(b * 0.6)},${0.12 * a})`);
      gr.addColorStop(1, `rgba(${r},${Math.round(g * 0.8)},${Math.round(b * 0.6)},0)`);
      ctx.fillStyle = gr;
      ctx.beginPath(); ctx.arc(L.x, L.y, R, 0, Math.PI * 2); ctx.fill();
      // miolo mais claro e amarelado, o que dá a sensação de chama
      const core = Math.max(grid.size * 0.9, (L.R || Rt) * 0.28) * (1 + f * 0.12 * n);
      const g2 = ctx.createRadialGradient(L.x, L.y, 0, L.x, L.y, core);
      g2.addColorStop(0, `rgba(255,236,170,${0.55 * Math.min(1, a)})`);
      g2.addColorStop(1, 'rgba(255,200,110,0)');
      ctx.fillStyle = g2;
      ctx.beginPath(); ctx.arc(L.x, L.y, core, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
    this._glowActive = anim;
  }

  _drawToken(ctx, t, grid, gmView) {
    const p = this.tokenPos(t);
    const size = (t.size || 1) * grid.size;
    const r = size / 2;
    const img = t.img ? App.assets?.imageSync(t.img) : null;
    if (t.img && !img) this._requestImage(t.img); // o retrato só aparecia se alguém já o tivesse carregado
    ctx.save();
    ctx.translate(p.x, p.y);
    // sombra
    ctx.beginPath(); ctx.arc(0, 0, r + 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fill();
    if (img) {
      ctx.save();
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.clip();
      ctx.drawImage(img, -r, -r, size, size);
      ctx.restore();
    } else {
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fillStyle = t.type === 'source' ? 'rgba(52,152,219,0.35)' : t.type === 'torch' ? '#2a1d14' : '#3d4468';
      ctx.fill();
      if (t.type === 'source') {
        const off = t.emitOn === false;
        drawIcon(ctx, 'music', 0, 0, Math.max(16, r * 1.15), { color: off ? '#5d6a80' : '#7cb3e9', stroke: 2.2, alpha: off ? 0.6 : 1 });
      } else if (t.type === 'torch') {
        const lit = t.torch?.on !== false;
        drawIcon(ctx, 'flame', 0, 0, Math.max(16, r * 1.25), { color: lit ? (t.torch?.color || '#ff9a3c') : '#6f6358', stroke: 2.2, alpha: lit ? 1 : 0.7 });
      }
    }
    // borda: cor do dono
    const st = App.state;
    let ownerColor = null;
    if (st.isHost) {
      const owner = (t.owners || [])[0] && st.campaign.players.find(pl => pl.id === t.owners[0]);
      ownerColor = owner?.color || null;
    } else {
      const owner = (t.owners || [])[0] && st.view.players.find(pl => pl.id === t.owners[0]);
      ownerColor = owner?.color || null;
    }
    ctx.lineWidth = Math.max(2, size * 0.04);
    ctx.strokeStyle = ownerColor || (gmView ? '#aab' : '#cdd6f4');
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.stroke();
    // seta de direção
    if (t.arrow) {
      ctx.save();
      ctx.rotate((t.rotation || 0) * Math.PI / 180);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.moveTo(0, -r * 0.95); ctx.lineTo(r * 0.28, -r * 0.45); ctx.lineTo(-r * 0.28, -r * 0.45);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    // seleção
    if (gmView && App.tokens?.selected.has(t.id)) {
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = '#7cb3e9'; ctx.lineWidth = 2 / this.cam.zoom + 1;
      ctx.beginPath(); ctx.arc(0, 0, r + 5, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    // travado
    if (gmView && t.locked) {
      drawIcon(ctx, 'lock', r * 0.45, -r * 0.45, Math.max(14, r * 0.95), { color: '#f1c40f', stroke: 2.3, badge: 'rgba(14,18,32,.88)' });
    }
    // oculto (só mestre)
    if (gmView && t.visibility === 'hidden') {
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(231,76,60,0.9)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(0, 0, r + 3, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
    // alcance de som ativo (mestre)
    if (gmView && App.spatial) {
      for (const [, inst] of App.spatial.active) {
        if (inst.tokenId === t.id) {
          ctx.setLineDash([8, 6]);
          ctx.strokeStyle = 'rgba(124,179,233,0.5)'; ctx.lineWidth = 1.5 / this.cam.zoom;
          ctx.beginPath(); ctx.arc(0, 0, inst.range * grid.size, 0, Math.PI * 2); ctx.stroke(); // já estamos transladados para o token
          ctx.setLineDash([]);
          break;
        }
      }
    }
    // nome
    if (t.nameVisible !== false && t.type !== 'source') {
      ctx.font = `${Math.max(11, size * 0.16)}px 'Noto Sans SC', system-ui`;
      ctx.textAlign = 'center';
      const label = t.name || '?';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(10,12,20,0.85)';
      ctx.strokeText(label, 0, -r - 6);
      ctx.fillStyle = '#eef1ff';
      ctx.fillText(label, 0, -r - 6);
      ctx.textAlign = 'left';
    }
    // condições
    const conds = t.conditions || [];
    if (conds.length) {
      const step = Math.PI * 2 / conds.length;
      const badge = Math.max(15, size * 0.24);
      // o nome fica em cima do token: os selos começam deslocados para não cobrirem o texto
      const a0 = (t.nameVisible !== false && t.type !== 'source') ? -Math.PI / 2 + 0.9 : -Math.PI / 2;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      conds.forEach((c, i) => {
        const a = a0 + i * step;
        const cx = Math.cos(a) * (r + 13), cy = Math.sin(a) * (r + 13);
        if (!drawIcon(ctx, c.icon, cx, cy, badge, { color: '#fff', stroke: 2.1, badge: 'rgba(14,18,32,.86)' })) {
          // campanha antiga: ícone em emoji → continua desenhando como texto
          ctx.font = `${Math.max(12, size * 0.2)}px system-ui`;
          ctx.fillText(c.icon, cx, cy);
        }
      });
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    }
    ctx.restore();
  }

  _drawWalls(ctx, walls, grid, gmView) {
    const isGmFull = App.state.isHost && !App.session?.viewAs;
    for (const w of walls) {
      const segs = w.segs;
      const style = wallStyle(w, isGmFull);
      ctx.save();
      ctx.strokeStyle = style.color;
      ctx.lineWidth = style.width / Math.max(0.4, this.cam.zoom * 0.8);
      if (style.dash) ctx.setLineDash(style.dash);
      ctx.beginPath();
      for (const s of segs) { ctx.moveTo(s.a.x, s.a.y); ctx.lineTo(s.b.x, s.b.y); }
      ctx.stroke();
      ctx.restore();
      // ícone de porta
      if (w.kind === 'door' || (w.kind === 'secret' && (isGmFull ? true : w.revealed))) {
        const mid = segsMid(segs);
        if (mid) {
          ctx.save();
          const name = w.state === 'open' ? 'dooropen' : w.state === 'locked' ? 'lock' : 'doorclosed';
          const s = Math.max(13, grid.size * 0.34);
          drawIcon(ctx, name, mid.x, mid.y - grid.size * 0.08, s, { color: '#cdd6f4', stroke: 2.1, alpha: w.state === 'open' ? 0.55 : 1, badge: 'rgba(14,18,32,.8)' });
          if (isGmFull && w.state !== 'open') {
            ctx.font = `${Math.max(9, grid.size * 0.14)}px system-ui`;
            ctx.fillStyle = w.state === 'locked' ? '#e74c3c' : '#95a5a6';
            ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
            ctx.fillText(w.state === 'locked' ? 'trancada' : '', mid.x, mid.y + grid.size * 0.28);
          }
          ctx.restore();
        }
      }
    }
  }

  _drawNotes(ctx, scene) {
    for (const n of scene.notes || []) {
      ctx.save();
      if (n.type === 'path') {
        ctx.strokeStyle = n.color || '#f1c40f'; ctx.lineWidth = n.width || 3;
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.beginPath();
        n.pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.stroke();
      } else if (n.type === 'text') {
        ctx.font = `${n.size || 16}px 'Noto Sans SC', system-ui`;
        ctx.fillStyle = n.color || '#f1c40f';
        ctx.fillText(n.text || '', n.x, n.y);
      }
      ctx.restore();
    }
  }

  _drawOverlays(ctx) {
    const nowT = performance.now();
    for (const a of this._anim) {
      const t = (nowT - a.t0) / a.dur;
      if (a.type === 'ping') {
        const p = this.mapToScreen(a.x, a.y);
        const alpha = 1 - t;
        ctx.save();
        ctx.strokeStyle = `rgba(124,179,233,${alpha})`;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(p.x, p.y, 8 + t * 40, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fillStyle = `rgba(124,179,233,${alpha})`; ctx.fill();
        ctx.restore();
      } else if (a.type === 'ruler') {
        const pa = this.mapToScreen(a.a.x, a.a.y), pb = this.mapToScreen(a.b.x, a.b.y);
        ctx.save();
        ctx.globalAlpha = Math.min(1, 2 - t * 2);
        ctx.strokeStyle = '#f1c40f'; ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#f1c40f'; ctx.font = '14px system-ui';
        const g = this.grid();
        const cellsN = dist(a.a.x, a.a.y, a.b.x, a.b.y) / (g?.size || 100);
        const cells = cellsN.toFixed(1).replace('.', ',');
        const units = (cellsN * (g?.scale || 1.5)).toFixed(1).replace('.', ',');
        ctx.fillText(`${cells} cel. — ${units} ${g?.unit || 'm'}`, (pa.x + pb.x) / 2 + 10, (pa.y + pb.y) / 2 - 10);
        ctx.restore();
      }
    }
    // rascunhos de ferramenta (input.js desenha via App.input.onOverlay)
    App.input?.onOverlay?.(ctx);
  }
}

// fase estável por tocha (para as chamas não tremerem em uníssono)
function phaseOf(id) { let h = 0; for (let i = 0; i < String(id).length; i++) h = (h * 31 + String(id).charCodeAt(i)) >>> 0; return (h % 6283) / 1000; }
function hexRgb(c) { const m = /^#?([0-9a-f]{6})$/i.exec(String(c || '')); const v = m ? parseInt(m[1], 16) : 0xff9a3c; return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; }

function wallStyle(w, isGmFull) {
  if (!isGmFull) return { color: 'rgba(200,210,235,0.5)', width: 2 };
  switch (w.kind) {
    case 'wall': return { color: 'rgba(170,180,205,0.85)', width: 3 };
    case 'door': return { color: w.state === 'open' ? 'rgba(103,173,85,0.9)' : 'rgba(238,168,73,0.95)', width: 3 };
    case 'secret': return { color: w.revealed ? 'rgba(238,168,73,0.95)' : 'rgba(170,110,220,0.9)', width: 3 };
    case 'window': return { color: 'rgba(88,190,220,0.9)', width: 2.5 };
    case 'invisible': return { color: 'rgba(150,150,170,0.5)', width: 2, dash: [6, 6] };
    default: return { color: '#aab', width: 2 };
  }
}
function segsMid(segs) {
  if (!segs || !segs.length) return null;
  const s = segs[Math.floor(segs.length / 2)];
  return { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
}
