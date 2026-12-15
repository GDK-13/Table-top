// undo.js — pilha de desfazer/refazer (50 passos por cena) e travas de objetos
import { App, deepClone } from './util.js';

export class Undo {
  constructor() {
    this.stacks = new Map(); // sceneId -> {undo:[], redo:[]}
    this.MAX = 50;
  }
  stack() {
    const id = App.state.scene().id;
    if (!this.stacks.has(id)) this.stacks.set(id, { undo: [], redo: [] });
    return this.stacks.get(id);
  }
  push(cmd) {
    if (!App.state.isHost) return;
    if (App.session?.viewAs) return; // bloqueado no modo Ver como…
    const s = this.stack();
    s.undo.push(cmd);
    if (s.undo.length > this.MAX) s.undo.shift();
    s.redo.length = 0;
    App.ui?.refreshUndoButtons();
  }
  // cria comando a partir de antes/depois de tokens
  pushTokens(label, before, after) {
    this.push({
      label,
      undo: () => { App.state.hostUpdateTokens(deepClone(before), { silent: false }); }, // cópia: o token vivo não altera o instantâneo
      redo: () => { App.state.hostUpdateTokens(deepClone(after), { silent: false }); },
    });
  }
  pushWalls(label, before, after) {
    // instantâneos profundos tirados AGORA: antes, desfazer reaproveitava os objetos vivos e não revertia edições (ex.: mover ponta)
    const b = deepClone(before), a = deepClone(after);
    const apply = (snap) => {
      const sc = App.state.scene();
      sc.walls = deepClone(snap); // clone do clone: a pilha continua intacta para refazer/desfazer de novo
      for (const w of sc.walls) if (w.arc) App.walls.refreshArc(w);
      App.state.markDirty(); App.state.broadcastWalls(); App.fog.invalidate(true); App.spatial?.touch?.();
    };
    this.push({ label, undo: () => apply(b), redo: () => apply(a) });
  }
  pushFog(op) {
    // desfazer da névoa = remover a pincelada (ops são cumulativas)
    this.push({
      label: 'névoa',
      undo: () => {
        const sc = App.state.scene();
        sc.fog.painted = sc.fog.painted.filter(p => p.id !== op.id);
        App.fog.paintSeq++; App.fog.renderPainted(sc); App.fog.invalidate(true); App.state.markDirty();
      },
      redo: () => {
        const sc = App.state.scene();
        sc.fog.painted.push(op);
        App.fog.paintSeq++; App.fog.renderPainted(sc); App.fog.invalidate(true); App.state.markDirty();
      },
    });
  }
  pushSceneList(label, mutate) {
    // para criar/excluir cena — exclusão pede confirmação, mas desfazer cobre a criação
    const before = deepClone(App.state.campaign.scenes);
    this.push({
      label,
      undo: () => { App.state.campaign.scenes = deepClone(before); App.state.markDirty(); App.ui.refreshScenes(); },
      redo: () => { mutate(); },
    });
  }

  canUndo() { return this.stack().undo.length > 0 && !App.session?.viewAs; }
  canRedo() { return this.stack().redo.length > 0 && !App.session?.viewAs; }
  undo() {
    const s = this.stack();
    const cmd = s.undo.pop();
    if (!cmd || App.session?.viewAs) return;
    cmd.undo();
    s.redo.push(cmd);
    App.ui?.toast(`Desfeito: ${cmd.label}`, 'info', 1500);
    App.ui?.refreshUndoButtons();
  }
  redo() {
    const s = this.stack();
    const cmd = s.redo.pop();
    if (!cmd || App.session?.viewAs) return;
    cmd.redo();
    s.undo.push(cmd);
    App.ui?.refreshUndoButtons();
  }

  // ---------- travas ----------
  toggleLockMap() { const sc = App.state.scene(); sc.locks.map = !sc.locks.map; App.state.markDirty(); App.ui?.refreshLocks(); }
  toggleLockWalls() { const sc = App.state.scene(); sc.locks.walls = !sc.locks.walls; App.state.markDirty(); App.ui?.refreshLocks(); }
  toggleLockToken(id) {
    const t = App.tokens.byId(id); if (!t) return;
    t.locked = !t.locked;
    App.state.markDirty();
    App.state.broadcastToken(t);
    App.ui?.refreshSelection();
  }
}
