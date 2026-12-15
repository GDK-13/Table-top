// handouts.js — handouts do mestre (cartas, retratos, mapas) e lista "Recebidos" do jogador
import { App, uid, deepClone } from './util.js';

export class Handouts {
  constructor() { this.current = null; this.received = []; this._viewer = null; }

  // ---------- mestre ----------
  async gmUpload(file) {
    const { resizeImageBlob } = await import('./util.js');
    const img = await resizeImageBlob(file, 2048, 'image/webp', 0.85);
    const rec = await App.storage.putAsset(img.blob, 'image', { name: file.name });
    App.state.campaign.handouts = App.state.campaign.handouts || [];
    const h = { id: uid('ho'), name: file.name.replace(/\.[^.]+$/, ''), hash: rec.hash, w: img.w, h: img.h };
    App.state.campaign.handouts.push(h);
    App.state.markDirty();
    App.ui?.refreshHandouts();
    return h;
  }
  gmDelete(id) {
    App.state.campaign.handouts = (App.state.campaign.handouts || []).filter(h => h.id !== id);
    App.state.markDirty(); App.ui?.refreshHandouts();
  }
  gmShow(handout, targets, title, caption) {
    // envia só aos destinatários, sem pré-carga: a imagem vai agora, por asset.*
    const payload = { k: 'handout.show', id: handout.id, hash: handout.hash, title: title || handout.name, caption: caption || '', name: handout.name };
    for (const [connId, part] of App.state.participants) {
      if (part.role === 'gm' || (targets && !targets.includes(connId))) continue;
      App.net.send(connId, payload);
      App.assets.sendAsset(connId, handout.hash);
    }
    this.openViewer({ hash: handout.hash, title: title || handout.name, caption: caption || '' }, true);
    App.ui?.toast('Handout mostrado.', 'ok');
  }
  gmClose() {
    App.state.broadcast({ k: 'handout.close' });
    this.closeViewer();
  }

  // ---------- jogador ----------
  async remoteShow(msg) {
    // imagem chega por asset.chunk; mostra quando tiver
    this.current = msg;
    await App.assets.waitAsset(msg.hash, () => this.openViewer(msg, false));
    // guardar nos recebidos
    const list = (await App.storage.kvGet('receivedHandouts')) || [];
    list.push({ id: uid('rh'), hash: msg.hash, title: msg.title, caption: msg.caption, t: Date.now() });
    await App.storage.kvSet('receivedHandouts', list.slice(-50));
  }
  remoteClose() { this.closeViewer(); this.current = null; }
  async openReceived(entry) {
    await App.assets.waitAsset(entry.hash, () => this.openViewer({ hash: entry.hash, title: entry.title, caption: entry.caption }, false));
  }

  async openViewer(data, isGm) {
    this.closeViewer();
    const { el } = App.util;
    const url = await App.assets.getUrl(data.hash);
    const img = el('img', { src: url, alt: 'handout' });
    const zoom = { s: 1, x: 0, y: 0 };
    const apply = () => { img.style.transform = `translate(${zoom.x}px,${zoom.y}px) scale(${zoom.s})`; };
    const box = el('div', { class: 'handout-viewer' },
      el('div', { class: 'hv-bar' },
        el('strong', {}, data.title || 'Handout'),
        el('span', { class: 'hv-cap' }, data.caption || ''),
        el('span', { class: 'spacer' }),
        isGm ? el('button', { class: 'btn small warn', onclick: () => App.handouts.gmClose() }, 'Encerrar') : null,
        el('button', { class: 'btn small', onclick: () => { this.saveReceived(data); } }, 'Guardar'),
        el('button', { class: 'btn small', onclick: () => this.closeViewer() }, 'Fechar'),
      ),
      el('div', {
        class: 'hv-body', onwheel: (e) => { e.preventDefault(); zoom.s = Math.min(8, Math.max(0.2, zoom.s * (e.deltaY < 0 ? 1.15 : 0.87))); apply(); },
        onpointerdown: (e) => {
          if (e.pointerType === 'touch' && e.isPrimary === false) return;
          const start = { x: e.clientX, y: e.clientY, zx: zoom.x, zy: zoom.y };
          const mv = (ev) => { zoom.x = start.zx + (ev.clientX - start.x); zoom.y = start.zy + (ev.clientY - start.y); apply(); };
          const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); };
          addEventListener('pointermove', mv); addEventListener('pointerup', up);
        },
      }, img),
    );
    document.body.appendChild(box);
    this._viewer = box;
  }
  async saveReceived(data) {
    const list = (await App.storage.kvGet('savedHandouts')) || [];
    if (!list.find(x => x.hash === data.hash)) list.push({ hash: data.hash, title: data.title, caption: data.caption, t: Date.now() });
    await App.storage.kvSet('savedHandouts', list.slice(-50));
    App.ui?.toast('Guardado em "Recebidos".', 'ok');
  }
  closeViewer() { this._viewer?.remove(); this._viewer = null; }
}
