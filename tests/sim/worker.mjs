// Worker: cada um tem seu próprio App (host ou jogador). A rede entre eles é uma MessagePort com latência fixa.
import { parentPort, workerData } from 'node:worker_threads';
import { installEnv, noopProxy, MemStorage } from './env.mjs';

const { role, name, ports, port, latency = 25 } = workerData;
const env = installEnv();
const { App } = await import('../../js/util.js');
const { State, newCampaign } = await import('../../js/state.js');
const { Walls } = await import('../../js/walls.js');
const { Tokens, newToken } = await import('../../js/tokens.js');
const { Resources } = await import('../../js/resources.js');
const { Initiative } = await import('../../js/initiative.js');
const { Undo } = await import('../../js/undo.js');
const { Clock } = await import('../../js/clock.js');
const { Session, Assets } = await import('../../js/session.js');
const { Dice } = await import('../../js/dice.js');
const { Spatial } = await import('../../js/spatial.js');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const clone = (m) => JSON.parse(JSON.stringify(m)); // como o canal de dados: só JSON
const stats = { rx: 0, rxByKind: {} };

App.storage = new MemStorage();
App.ui = noopProxy(); App.render = noopProxy();
App.fog = noopProxy({ fogPayload: () => ({ polys: [] }), pointVisible: () => true, pointRevealed: () => true, paintSeq: 0 });
App.util = await import('../../js/util.js'); // main.js faz o mesmo
App.walls = new Walls(); App.tokens = new Tokens(); App.resources = new Resources(); App.initiative = new Initiative();
App.undo = new Undo(); App.dice = new Dice();
const audioCtx = new window.AudioContext();

const api = {};
if (role === 'host') {
  App.state = new State(true);
  await App.state.initHost(newCampaign('sim'));
  const sc = App.state.scene(); sc.mapW = 4000; sc.mapH = 3000; sc.grid.size = 100;
  App.clock = new Clock(true); App.session = new Session(true); App.assets = new Assets(true);
  App.audio = { stateMsg: () => null, ensureCtx: async () => audioCtx, master: audioCtx.destination, pauseMusic() {}, resumeMusic() {}, playing: () => false };
  App.spatial = new Spatial(true);
  const conns = new Map();
  for (const [connId, p] of Object.entries(ports)) {
    conns.set(connId, { meta: {}, send: (m) => setTimeout(() => p.postMessage(clone(m)), latency) });
    p.on('message', (m) => setTimeout(() => {
      stats.rx++; stats.rxByKind[m.k] = (stats.rxByKind[m.k] || 0) + 1;
      if (m.k === 'join') { const c = conns.get(connId); c.meta.role = m.role === 'spectator' ? 'spectator' : 'player'; }
      App.session.onAnyMessage?.(connId);
      App.state.handleFromClient(connId, m);
    }, latency));
  }
  App.net = {
    conns,
    send: (connId, m) => conns.get(connId)?.send(m),
    broadcast: (m, filter) => { for (const [id, c] of conns) if (!filter || filter(id, c)) c.send(m); },
    drop() {},
  };
  const part = (connId) => App.state.part(connId);
  Object.assign(api, {
    sc: () => { const s = App.state.scene(); return { tokens: s.tokens.length, walls: s.walls.length }; },
    async addSound(bytes, tag = 'x') { // arquivo "mp3" falso; duração simulada = bytes/1000 s
      const u = new Uint8Array(bytes); u.set([0x49, 0x44, 0x33]); u[3] = tag.charCodeAt(0);
      for (let i = 4; i < bytes; i++) u[i] = (i * 7 + tag.charCodeAt(0)) & 255;
      return (await App.storage.putAsset(new Blob([u]), 'audio', { name: tag })).hash;
    },
    owner: (connId) => part(connId)?.playerId,
    addToken(spec) {
      const t = newToken(spec.x, spec.y, spec); if (spec.id) t.id = spec.id;
      App.state.hostAddToken(t); return t.id;
    },
    addWall(w) { // {id, kind, a:{x,y}, b:{x,y}, state}
      const a = { ...w.a }, b = { ...w.b };
      App.state.scene().walls.push({ id: w.id, kind: w.kind || 'wall', pts: [a, b], segs: [{ a, b }], state: w.state || 'closed' });
      App.state.broadcastWalls();
    },
    setDoor(id, state) { const w = App.state.scene().walls.find(x => x.id === id); w.state = state; App.state.broadcastWalls(); },
    moveToken(id, x, y) { const t = App.state.scene().tokens.find(z => z.id === id); t.x = x; t.y = y; App.state.broadcastToken(t); },
    tokenPos(id) { const t = App.state.scene().tokens.find(z => z.id === id); return t && { x: t.x, y: t.y }; },
    play(tokenId, idx = 0) { const t = App.state.scene().tokens.find(z => z.id === tokenId); return App.spatial.play(t, idx)?.id || null; },
    stop(id) { App.spatial.stop(id); },
    stopToken(id) { App.spatial.stopToken(id); },
    setPaused(p) { App.spatial.setPaused(p); },
    active() { return [...App.spatial.active.keys()]; },
    audit() { const o = {}; for (const [id, m] of App.spatial.lastAudit) { o[id] = {}; for (const [c, r] of m) o[id][c] = r; } return o; },
    sendSnapshot(connId) { App.state.sendSnapshot(connId); },
    startClock() { App.clock.start(); },
    startBreak(m) { App.clock.startBreak(m); },
    endBreak() { App.clock.endBreak(); },
    hostLog() { return audioCtx.log; },
    stats: () => stats,
    parts() { return [...App.state.participants].map(([id, p]) => ({ id, name: p.name, role: p.role, connected: p.connected, playerId: p.playerId })); },
    players() { return App.state.playersFor(null); },
    sheetOf(playerId) { const p = App.state.campaign.players.find(x => x.id === playerId); return p && p.sheet; },
    addInitiative(ids) { App.initiative.gmAdd(ids); },
    async dbgAsset(connId, h) { const pp = part(connId); return { rec: !!(await App.storage.getAsset(h)), has: pp.assets.has(h), assets: [...pp.assets] }; },
  });
} else {
  App.state = new State(false); App.state.initClient();
  App.clock = new Clock(false); App.session = new Session(false); App.assets = new Assets(false);
  App.audio = { setRadioStream() {}, stateMsg: () => null };
  App.spatial = new Spatial(false);
  const send = (m) => setTimeout(() => port.postMessage(clone(m)), latency);
  App.net = { conn: {}, send };
  port.on('message', (m) => setTimeout(() => {
    stats.rx++; stats.rxByKind[m.k] = (stats.rxByKind[m.k] || 0) + 1;
    if (m.k === 'asset.chunk') App.assets.onChunk(m); else App.state.applyClient(m);
  }, latency));
  const snap = () => ({ tokens: [...App.state.view.tokens.values()].map(t => ({ id: t.id, x: t.x, y: t.y, name: t.name, vis: t.visibility })), walls: App.state.view.walls.length, sceneId: App.state.view.sceneId, ownPlayerId: App.state.view.ownPlayerId, initiative: App.state.view.initiative });
  Object.assign(api, {
    async join(role2 = 'player', asName = name) { send({ k: 'join', name: asName, role: role2, reconnectId: await App.state.clientReconnectId(), isMobile: false, audioReady: true }); },
    view: snap,
    players() { return App.state.view.players; },
    raw(m) { send(m); },
    moveOwn(id, x, y) { send({ k: 'token.move', id, x, y }); },
    listenerSet(id) { send({ k: 'listener.set', id }); },
    setMode(m) { App.spatial.settings.mode = m; },
    sounds() { const o = {}; for (const [id, c] of App.spatial.client) o[id] = { vol: +c.gain.gain.value.toFixed(4), cutoff: c.filter.frequency.value, dir: +(c.dir || 0).toFixed(3), srcStopped: c.src.stopped }; return o; },
    async hasAsset(h) { return !!(await App.storage.getAsset(h)); },
    log: () => env.log,
    stats: () => stats,
    heartbeat() { App.session.heartbeat(); },
    clock() { return { rtt: App.clock._rtt, offset: App.clock._offset, text: App.clock.display(), running: App.clock.running, breakActive: App.clock.breakActive }; },
    rolls() { return App.state.view.recent?.length ?? 0; },
  });
}

parentPort.on('message', async ({ id, fn, args }) => {
  try { parentPort.postMessage({ id, result: await api[fn](...(args || [])) }); }
  catch (e) { parentPort.postMessage({ id, error: e.stack || String(e) }); }
});
parentPort.postMessage({ ready: true });
