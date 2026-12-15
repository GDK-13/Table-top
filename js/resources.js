// resources.js — barras de recurso (até 4 por jogador), ícone do jogador, macros
import { App, uid, COLORS8 } from './util.js';

export const BAR_PRESETS = [
  { title: 'Vida', color: '#e74c3c' }, { title: 'Mana', color: '#3498db' }, { title: 'Sanidade', color: '#9b59b6' },
];

export class Resources {
  constructor() { this._iconCache = new Map(); }

  myRec() {
    if (App.state.isHost) return null;
    const v = App.state.view;
    return v.players.find(p => p.id === v.ownPlayerId) || null;
  }
  barsOf(playerId) {
    if (App.state.isHost) return App.state.campaign.players.find(p => p.id === playerId)?.bars || [];
    return App.state.view.players.find(p => p.id === playerId)?.bars || [];
  }

  // cliente → mestre
  create(bar) { App.net.send({ k: 'resource.update', action: 'create', bar, playerId: this.myRec()?.id }); }
  update(playerId, bar) { App.net.send({ k: 'resource.update', action: 'update', bar, playerId }); }
  setValue(playerId, barId, expr) { App.net.send({ k: 'resource.update', action: 'value', bar: { id: barId, expr }, playerId }); }
  remove(playerId, barId) { App.net.send({ k: 'resource.update', action: 'delete', bar: { id: barId }, playerId }); }
  reorder(playerId, ids) { App.net.send({ k: 'resource.update', action: 'reorder', ids, playerId }); }

  // mestre local
  gmApply(playerId, msg) {
    if (App.state.isHost) { App.state.applyResourceUpdate('gm', { role: 'gm', playerId }, { ...msg, playerId }); }
  }

  async setPlayerIcon(blob) {
    const { resizeImageBlob } = await import('./util.js');
    const small = await resizeImageBlob(blob, 256, 'image/webp', 0.85);
    const rec = await App.storage.putAsset(small.blob, 'image', { name: 'icon' });
    if (App.state.isHost) return rec.hash; // mestre não tem ícone de jogador
    App.net.send({ k: 'join.icon', hash: rec.hash });
    return rec.hash;
  }

  // macros
  myMacros() {
    if (App.state.isHost) return [];
    const rec = this.myRec();
    return rec ? (rec.macros || []) : [];
  }
  saveMacros(list) {
    if (App.state.isHost) return;
    App.net.send({ k: 'macro.save', macros: list });
  }
}
