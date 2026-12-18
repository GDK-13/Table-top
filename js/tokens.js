// tokens.js — tokens: criação, biblioteca com pastas e busca, seleção
import { App, uid, deepClone } from './util.js';
import { snapToken } from './grid.js';

export const CONDITIONS = [
  { icon: 'skull', label: 'Morto' }, { icon: 'flask', label: 'Veneno' }, { icon: 'moon', label: 'Sono' },
  { icon: 'flame', label: 'Queimando' }, { icon: 'snowflake', label: 'Congelado' }, { icon: 'zap', label: 'Atordoado' },
  { icon: 'droplet', label: 'Sangrando' }, { icon: 'frown', label: 'Enjoado' }, { icon: 'ghost', label: 'Amedrontado' },
  { icon: 'sparkles', label: 'Abençoado' }, { icon: 'feather', label: 'Leve' }, { icon: 'hourglass', label: 'Lento' },
  { icon: 'ban', label: 'Sem ação' }, { icon: 'shield', label: 'Escudo' }, { icon: 'eye', label: 'Invisível' },
];
// campanhas antigas gravaram emoji no campo icon; o desenho no canvas cai no texto quando o nome não existe

// ---------- tocha (token de luz) ----------
// token.type === 'torch' + token.torch = { on, radius, dim, intensity, flicker, color }
//   radius/dim em células (luz plena / penumbra); intensity 0.1–1 (brilho e quanto da névoa é limpa); flicker 0–1 (oscilação do fogo)
export const TORCH_DEFAULTS = { on: true, radius: 4, dim: 3, intensity: 1, flicker: 0.5, color: '#ff9a3c' };
const nonNeg = (v, d) => { const n = parseFloat(v); return Number.isFinite(n) && n >= 0 ? n : d; };
export const newTorch = (p = {}) => ({
  on: p.on !== false,
  radius: nonNeg(p.radius, TORCH_DEFAULTS.radius),
  dim: nonNeg(p.dim, TORCH_DEFAULTS.dim),
  intensity: Math.min(1, Math.max(0.1, nonNeg(p.intensity, TORCH_DEFAULTS.intensity))),
  flicker: Math.min(1, nonNeg(p.flicker, TORCH_DEFAULTS.flicker)),
  color: /^#[0-9a-f]{6}$/i.test(String(p.color || '')) ? p.color : TORCH_DEFAULTS.color,
});

export function newToken(x, y, proto = {}) {
  return {
    id: uid('tok'), name: proto.name || 'Token', nameVisible: proto.nameVisible !== false,
    img: proto.img || null, size: proto.size || 1, x, y,
    owners: proto.owners ? [...proto.owners] : [],
    visibility: proto.visibility || 'visible', vision: proto.vision ?? 0, visionDim: proto.visionDim ?? 0,
    conditions: proto.conditions ? deepClone(proto.conditions) : [],
    rotation: proto.rotation || 0, arrow: !!proto.arrow,
    auras: proto.auras ? deepClone(proto.auras) : [],
    sounds: proto.sounds ? deepClone(proto.sounds) : [],
    bars: proto.bars ? deepClone(proto.bars) : [], // barras de token: só o mestre vê
    type: proto.type || 'normal', locked: false,
    ...(proto.type === 'torch' ? { torch: newTorch(proto.torch) } : {}),
    ...(proto.emitOn === false ? { emitOn: false } : {}), // emissor de som desligado (padrão: ligado)
  };
}

export class Tokens {
  constructor() { this.selected = new Set(); this.libFilter = ''; this.libFolder = null; }

  scene() { return App.state.isHost ? App.state.scene() : null; }
  byId(id) { const sc = this.scene(); return sc ? sc.tokens.find(t => t.id === id) : null; }
  viewToken(id) { return App.state.isHost ? null : (App.state.view.tokens.get(id) || null); }

  // ---------- biblioteca ----------
  libAddFolder(name) {
    const lib = App.state.campaign.tokenLib;
    const f = { id: uid('fld'), name };
    lib.folders.push(f); App.state.markDirty(); return f;
  }
  libRenameFolder(id, name) { const f = App.state.campaign.tokenLib.folders.find(x => x.id === id); if (f) { f.name = name; App.state.markDirty(); } }
  libDeleteFolder(id) {
    const lib = App.state.campaign.tokenLib;
    lib.folders = lib.folders.filter(f => f.id !== id);
    for (const it of lib.items) if (it.folderId === id) it.folderId = null;
    App.state.markDirty();
  }
  libAddItem(item) {
    const lib = App.state.campaign.tokenLib;
    const it = { id: uid('lib'), name: item.name || 'Token', folderId: item.folderId || null, img: item.img || null, size: item.size || 1, vision: item.vision || 0, visionDim: item.visionDim || 0,
      // o token da biblioteca leva o resto do modelo (sons, auras, barras…); donos nunca
      nameVisible: item.nameVisible !== false, visibility: item.visibility || 'visible', arrow: !!item.arrow, rotation: item.rotation || 0, type: item.type || 'normal',
      conditions: deepClone(item.conditions || []), auras: deepClone(item.auras || []), sounds: deepClone(item.sounds || []), bars: deepClone(item.bars || []) };
    if (it.type === 'torch') it.torch = newTorch(item.torch);
    if (item.emitOn === false) it.emitOn = false;
    lib.items.push(it); App.state.markDirty(); return it;
  }
  libDeleteItem(id) { const lib = App.state.campaign.tokenLib; lib.items = lib.items.filter(i => i.id !== id); App.state.markDirty(); }
  libSearch(q) {
    const lib = App.state.campaign.tokenLib;
    q = (q || '').toLowerCase();
    return lib.items.filter(i => (!q || i.name.toLowerCase().includes(q)) && (!this.libFolder || i.folderId === this.libFolder));
  }
  autoName(base) {
    const sc = this.scene(); if (!sc) return base;
    const re = new RegExp(`^${base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} (\\d+)$`);
    let max = 0;
    for (const t of sc.tokens) { const m = re.exec(t.name); if (m) max = Math.max(max, +m[1]); }
    if (max) return `${base} ${max + 1}`;
    return sc.tokens.some(t => t.name === base) ? `${base} 2` : `${base} 1`; // já existe um "Goblin" sem número: o novo é o 2
  }
  placeFromLib(item, x, y) {
    const sn = snapToken(this.scene().grid, x, y, item.size); // o token nasce alinhado à grade (centro ou vértice, conforme o tamanho)
    const t = newToken(sn.x, sn.y, item);
    if (libHasDuplicateName(item.name)) t.name = this.autoName(item.name);
    App.undo?.push({ label: 'criar token', undo: () => App.state.hostDeleteTokens([t.id]), redo: () => { App.state.scene().tokens.push(t); App.state.hostUpdateTokens([t]); } });
    // hostAddToken: push + autosave + broadcast + invalida a névoa
    // (a invalidação dispara sendFogUpdates, que reenvia a lista COMPLETA de tokens a cada jogador)
    App.state.hostAddToken(t);
    return t;
  }

  // ---------- seleção ----------
  select(ids, add = false) {
    if (!add) this.selected.clear();
    for (const id of ids) this.selected.add(id);
    App.ui?.refreshSelection();
  }
  selectedTokens() { const sc = this.scene(); return sc ? sc.tokens.filter(t => this.selected.has(t.id)) : []; }
  tokenAt(x, y, r) {
    // cliente usa a visão, mestre usa a cena
    const list = App.state.isHost ? (this.scene()?.tokens || []) : [...App.state.view.tokens.values()];
    let best = null, bd = Infinity;
    for (const t of list) {
      if (App.state.isHost && t.type === 'source' && App.session?.viewAs) continue; // em "Ver como…" a Fonte de som some, como para o jogador
      const rad = (t.size || 1) * (App.state.isHost ? this.scene().grid.size : App.state.view.grid.size) * 0.55;
      const d = Math.hypot(t.x - x, t.y - y);
      if (d <= Math.max(rad, r) && d < bd) { bd = d; best = t; }
    }
    return best;
  }
  duplicate(sel) {
    const out = [];
    for (const t of sel) {
      const c = deepClone(t);
      c.id = uid('tok'); c.name = this.autoName(t.name.replace(/ \d+$/, ''));
      c.x += this.scene().grid.size; c.y += this.scene().grid.size;
      out.push(c);
    }
    if (out.length) {
      App.undo?.push({ label: 'duplicar', undo: () => App.state.hostDeleteTokens(out.map(t => t.id)), redo: () => { App.state.scene().tokens.push(...out); out.forEach(t => App.state.hostUpdateTokens([t])); } });
      out.forEach(t => App.state.hostAddToken(t));
    }
    return out;
  }
}

function libHasDuplicateName(name) {
  const sc = App.state.scene();
  return sc ? sc.tokens.some(t => t.name === name) : false;
}
