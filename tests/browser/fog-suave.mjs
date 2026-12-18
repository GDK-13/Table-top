import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, launch, bootRoom, sleep } from './common.mjs';
// fog-suave.mjs — transição luz → penumbra → névoa (tocha e campo de visão): queda gradual e monótona; com "bordas suaves"
// desligadas a névoa continua nítida; paredes seguem cortando a luz de forma nítida.
const server = await startServer(); const browser = await launch(); const errs = [];
const { host, players } = await bootRoom(browser, ['Ana'], errs); const A = players.Ana;
let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', String(e.message).split('\n').slice(0, 4).join('\n    ')); } };
const mapB64 = fs.readFileSync(new URL('./map.png', import.meta.url)).toString('base64');
await host.evaluate(async (b64) => {
  const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const sc = App.state.scene(); const map = await App.storage.putAsset(new Blob([u], { type: 'image/png' }), 'image', { name: 'm' });
  sc.mapAsset = map.hash; sc.mapW = 1600; sc.mapH = 1000; sc.grid = { size: 100, offX: 0, offY: 0, unit: 'm', scale: 1.5 };
  const { newToken } = await import('/js/tokens.js');
  const pid = [...App.state.participants.values()][0].playerId;
  const a = newToken(150, 900, { name: 'Ana', owners: [pid], vision: 5, visionDim: 2 }); a.id = 'tA'; App.state.hostAddToken(a);
  const tk = newToken(1500, 100, { type: 'torch', size: .5, torch: { radius: 4, dim: 3, flicker: 0 } }); tk.id = 'tT'; App.state.hostAddToken(tk);
  sc.fog.mode = 'auto'; sc.fog.soft = true; sc.fog.painted = []; App.fog.resetMasks(); for (const [id] of App.net.conns) App.state.sendSnapshot(id);
}, mapB64);
await sleep(2500);
// fração de névoa removida ao longo de um raio (0 = escuro, 1 = limpo), lida da máscara que o jogador realmente desenha
const PROFILE = () => {
  const c = App.fog.clientFog, s = c._scale, ctx = c.getContext('2d');
  const at = (x, y) => 1 - ctx.getImageData(Math.round(x * s), Math.round(y * s), 1, 1).data[3] / 255;
  const ray = (cx, cy, dx, dy, n) => { const o = []; for (let d = 0; d <= n; d += 0.25) o.push(at(cx + dx * d * 100, cy + dy * d * 100)); return o; };
  return { torch: ray(1500, 100, -1, 0, 7.5), vision: ray(150, 900, 1, 0, 7.5) };
};
const maxStep = (a) => Math.max(...a.slice(1).map((v, i) => Math.abs(v - a[i])));
const monotone = (a) => a.slice(1).every((v, i) => v <= a[i] + 0.02);

await t('tocha: da luz plena à névoa a queda é gradual (sem degrau) e monótona', async () => {
  const p = (await A.evaluate(PROFILE)).torch;
  assert.ok(p[0] > 0.98 && p[p.length - 1] < 0.02, 'começa limpo e termina escuro');
  assert.ok(maxStep(p) < 0.16, 'maior salto ' + maxStep(p).toFixed(2) + ' (antes: 0,37)');
  assert.ok(monotone(p), 'sem subidas');
  assert.ok(p.filter(v => v > 0.05 && v < 0.95).length >= 8, 'penumbra com várias etapas intermediárias');
});
await t('campo de visão: o mesmo esmaecimento suave', async () => {
  const p = (await A.evaluate(PROFILE)).vision;
  assert.ok(p[0] > 0.98 && p[p.length - 1] < 0.02);
  assert.ok(maxStep(p) < 0.2, 'maior salto ' + maxStep(p).toFixed(2) + ' (antes: 0,43)');
  assert.ok(monotone(p));
});
await t('intensidade 50%: o centro da luz fica menos limpo e a queda continua suave', async () => {
  await host.evaluate(() => { const tk = App.state.scene().tokens.find(x => x.id === 'tT'); tk.torch.intensity = 0.5; App.state.hostUpdateTokens([tk]); });
  await sleep(1200);
  const p = (await A.evaluate(PROFILE)).torch;
  assert.ok(Math.abs(p[0] - 0.5) < 0.08, 'centro ≈ 50% (' + p[0].toFixed(2) + ')');
  assert.ok(maxStep(p) < 0.12 && monotone(p));
  await host.evaluate(() => { const tk = App.state.scene().tokens.find(x => x.id === 'tT'); tk.torch.intensity = 1; App.state.hostUpdateTokens([tk]); });
});
await t('parede continua cortando a luz de forma nítida', async () => {
  await host.evaluate(() => { const sc = App.state.scene(); const a = { x: 1300, y: 0 }, b = { x: 1300, y: 400 }; sc.walls.push({ id: 'w', kind: 'wall', pts: [a, b], segs: [{ a, b }], state: 'closed' }); App.state.broadcastWalls(); });
  await sleep(1200);
  const [before, behind] = await A.evaluate(() => { const c = App.fog.clientFog, s = c._scale, ctx = c.getContext('2d'); const at = (x, y) => 1 - ctx.getImageData(Math.round(x * s), Math.round(y * s), 1, 1).data[3] / 255; return [at(1330, 150), at(1260, 150)]; });
  assert.ok(before > 0.8 && behind < 0.15, `antes ${before.toFixed(2)} / atrás ${behind.toFixed(2)}`);
  await host.evaluate(() => { const sc = App.state.scene(); sc.walls = []; App.state.broadcastWalls(); });
});
await t('com "bordas suaves" desligadas a névoa volta a ser nítida (comportamento antigo preservado)', async () => {
  await host.evaluate(() => { const sc = App.state.scene(); sc.fog.soft = false; App.fog.invalidate(true); for (const [id] of App.net.conns) App.state.sendSnapshot(id); });
  await sleep(1500);
  const p = (await A.evaluate(PROFILE)).torch;
  assert.ok(maxStep(p) > 0.25, 'degraus mantidos: ' + maxStep(p).toFixed(2));
});

const real = errs.filter(e => !/favicon|WebRTC|ICE|Failed to load resource/.test(e));
if (real.length) { fail++; process.exitCode = 1; console.error('ERROS NO CONSOLE:\n', real.slice(0, 8).join('\n')); }
console.log(`\n${ok} ok, ${fail} falhas`);
process.exit(process.exitCode || 0);
