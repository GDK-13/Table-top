import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, launch, bootRoom, sleep } from './common.mjs';
const server = await startServer(); const browser = await launch(); const errs = [];
const { host, players } = await bootRoom(browser, ['Ana'], errs);
const A = players.Ana;
let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', String(e.message).split('\n').slice(0, 3).join('\n    ')); } };
const until = async (fn, ms = 6000, label = 'condição') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(60); } };
const mapB64 = fs.readFileSync(new URL('./map.png', import.meta.url)).toString('base64');
await host.evaluate(async (mapB64) => {
  const bin = atob(mapB64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const sc = App.state.scene(); const map = await App.storage.putAsset(new Blob([u], { type: 'image/png' }), 'image', { name: 'map' });
  sc.mapAsset = map.hash; sc.mapW = 1600; sc.mapH = 1000; sc.grid = { size: 100, offX: 30, offY: 30, unit: 'm', scale: 1.5 };
  const { newToken } = await import('/js/tokens.js');
  const pid = [...App.state.participants.values()].find(p => p.name === 'Ana').playerId;
  const tk = newToken(380, 480, { name: 'Ana', x: 380, y: 480, owners: [pid], size: 1 }); tk.id = 'tA'; App.state.hostAddToken(tk);
  const w = (id, kind, a, b) => sc.walls.push({ id, kind, pts: [a, b], segs: [{ a, b }], state: 'closed', revealed: false });
  w('w1', 'wall', { x: 880, y: 100 }, { x: 880, y: 900 });
  w('ws', 'secret', { x: 630, y: 100 }, { x: 630, y: 900 }); // parede secreta: o jogador não conhece
  App.state.broadcastWalls();
  sc.fog.mode = 'manual'; App.fog.paint({ shape: 'rect', a: { x: 0, y: 0 }, b: { x: 1600, y: 1000 }, reveal: true });
  for (const [id] of App.net.conns) App.state.sendSnapshot(id);
}, mapB64);
await until(async () => (await A.evaluate(() => App.state.view.tokens.has('tA'))), 8000, 'token chegou');
await A.evaluate(() => { window.__toasts = []; const o = App.ui.toast.bind(App.ui); App.ui.toast = (m, ...r) => { window.__toasts.push(m); return o(m, ...r); }; });
const pos = () => host.evaluate(() => { const x = App.state.scene().tokens.find(z => z.id === 'tA'); return [x.x, x.y]; });
const reset = async (x = 380) => { await host.evaluate((x) => { const t = App.state.scene().tokens.find(z => z.id === 'tA'); t.x = x; t.y = 480; App.state.broadcastToken(t); }, x); await sleep(400); await A.evaluate(() => { window.__toasts.length = 0; }); };
const drag = async (fx, tx, steps = 40) => {
  await A.evaluate(() => App.render.fitMap()); await sleep(300);
  const s0 = await A.evaluate((x) => App.render.mapToScreen(x, 480), fx), s1 = await A.evaluate((x) => App.render.mapToScreen(x, 480), tx);
  await A.mouse.move(s0.x, s0.y); await A.mouse.down(); await A.mouse.move(s1.x, s1.y, { steps }); await sleep(500); await A.mouse.up(); await sleep(600);
};
// a parede secreta só existe para o mestre: abre a cena do jogador sem ela
await host.evaluate(() => { const sc = App.state.scene(); const ws = sc.walls.find(w => w.id === 'ws'); ws.kind = 'wall'; ws.revealed = true; App.state.broadcastWalls(); });
await sleep(500);
await t('parede conhecida: o token para nela e NENHUMA ação é recusada', async () => {
  await reset(380);
  await drag(380, 1180);
  const p = await pos();
  assert.ok(p[0] < 630, 'o token não passa da parede mais próxima: ' + p); // parede em 630 (agora revelada) vem antes da de 880
  const toasts = await A.evaluate(() => window.__toasts.filter(m => m.includes('negada')));
  assert.equal(toasts.length, 0, 'sem aviso de ação negada: ' + toasts);
});
await t('depois de bloqueado, voltar o ponteiro para o lado livre move o token de novo', async () => {
  await reset(380);
  await A.evaluate(() => App.render.fitMap()); await sleep(300);
  const m = (x) => A.evaluate((x) => App.render.mapToScreen(x, 480), x);
  const s0 = await m(380), s1 = await m(1180), s2 = await m(480);
  await A.mouse.move(s0.x, s0.y); await A.mouse.down(); await A.mouse.move(s1.x, s1.y, { steps: 30 }); await A.mouse.move(s2.x, s2.y, { steps: 30 }); await sleep(500); await A.mouse.up(); await sleep(500);
  const p = await pos();
  assert.deepEqual(p, [480, 480], 'voltou ao encaixe da célula: ' + p);
});
await t('parede que o jogador NÃO conhece: o mestre recusa e o aviso aparece uma vez só', async () => {
  await host.evaluate(() => { const ws = App.state.scene().walls.find(w => w.id === 'ws'); ws.kind = 'secret'; ws.revealed = false; App.state.broadcastWalls(); });
  await sleep(500); await reset(380);
  await drag(380, 780);
  const p = await pos();
  assert.ok(p[0] < 630, 'o mestre barrou: ' + p);
  const toasts = await A.evaluate(() => window.__toasts.filter(m => m.includes('negada')));
  assert.ok(toasts.length <= 1, 'aviso repetido ' + toasts.length + 'x');
});
await t('mestre desliga "paredes bloqueiam": o jogador atravessa', async () => {
  await host.evaluate(() => { App.state.campaign.settings.blockMove = false; App.state.broadcast({ k: 'settings.update', blockMove: false }); });
  await sleep(400); await reset(380);
  await drag(380, 1180);
  const p = await pos();
  assert.ok(p[0] > 880, 'atravessou: ' + p);
});
console.log(`\n${ok} ok, ${fail} falhas`);
console.log('erros de página:', JSON.stringify(errs));
await browser.close(); server.close();
