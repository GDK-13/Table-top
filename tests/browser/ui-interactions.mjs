import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..'), MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.md': 'text/markdown' };
const server = http.createServer((req, res) => { let f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); res.end(d); } }); });
await new Promise(r => server.listen(8123, '127.0.0.1', r));
const browser = await puppeteer.launch({ args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required'], executablePath: await chromium.executablePath(), headless: 'shell' });
const page = await browser.newPage(); await page.setViewport({ width: 1366, height: 800 });
const errs = []; page.on('pageerror', e => errs.push('PAGEERROR ' + e.message)); page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
await page.goto('http://127.0.0.1:8123/#/host', { waitUntil: 'load' });
await page.waitForFunction('window.App && App.ui');
const mapB64 = fs.readFileSync(new URL('./map.png', import.meta.url)).toString('base64');
await page.evaluate(async (b64) => {
  await App.main.chooseCampaign(true, true); await App.state.initHost(App.state.campaign); App.main.role = 'host';
  App.net = { send() {}, broadcast() {}, conns: new Map(), drop() {} };
  const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); const blob = new Blob([u8], { type: 'image/png' });
  const rec = await App.storage.putAsset(blob, 'image', { name: 'map.png' });
  const sc = App.state.scene(); sc.mapAsset = rec.hash; sc.mapW = 1600; sc.mapH = 1000; sc.grid = { size: 80, offX: 0, offY: 0, unit: 'm', scale: 1.5 };
  App.main.openTable();
  const { newToken } = await import('/js/tokens.js');
  window.__nt = newToken;
  const ta = newToken(363, 401, { name: 'Ana', size: 1, vision: 6, visionDim: 3 }); ta.id = 'tA'; App.state.hostAddToken(ta);
  const tb = newToken(650, 520, { name: 'Grande', size: 2, vision: 0 }); tb.id = 'tB'; App.state.hostAddToken(tb);
  await App.assets.getImage(rec.hash); App.render.fitMap();
}, mapB64);
await new Promise(r => setTimeout(r, 700));
const S = (x, y) => page.evaluate((x, y) => App.render.mapToScreen(x, y), x, y);
const drag = async (pts, opts = {}) => { const a = await S(pts[0][0], pts[0][1]); await page.mouse.move(a.x, a.y); await page.mouse.down(); for (const [x, y] of pts.slice(1)) { const q = await S(x, y); await page.mouse.move(q.x, q.y, { steps: 6 }); } await page.mouse.up(); };
let ok = 0, fail = 0; const t = async (n, f) => { try { await f(); ok++; console.log('ok  ', n); } catch (e) { fail++; console.error('FALHOU', n, '\n   ', e.message.split('\n')[0]); } };
const sc = () => page.evaluate(() => { const s = App.state.scene(); return { grid: { ...s.grid }, tokens: s.tokens.map(t => ({ id: t.id, x: t.x, y: t.y })), painted: (s.fog.painted || []).map(o => ({ shape: o.shape, reveal: o.reveal, n: o.pts?.length || o.cells?.length || 0, a: o.a, b: o.b, pts: o.pts, cells: o.cells })) }; });

await t('detecção automática acha a grade do mapa (100 px, desloc. ~30)', async () => {
  await page.evaluate(() => App.ui.detectGridFromMap());
  await page.waitForFunction('App.input.gridAlign', { timeout: 8000 });
  const g = (await sc()).grid;
  assert.ok(Math.abs(g.size - 100) < 1.5, 'tamanho ' + g.size);
  const dx = Math.min(Math.abs(g.offX - 30), 100 - Math.abs(g.offX - 30)), dy = Math.min(Math.abs(g.offY - 30), 100 - Math.abs(g.offY - 30));
  assert.ok(dx < 3 && dy < 3, `deslocamento ${g.offX},${g.offY}`);
  assert.ok(await page.$('#align-bar'), 'barra de alinhamento visível');
});
await t('alinhar: arrastar move a grade; Alt+roda muda o tamanho; Enter conclui', async () => {
  const before = (await sc()).grid, z = await page.evaluate(() => App.render.cam.zoom);
  const a = await S(800, 500); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 20, a.y + 10, { steps: 4 }); await page.mouse.up();
  const after = (await sc()).grid, n = (v, g) => ((v % g) + g) % g;
  assert.ok(Math.abs(n(after.offX - before.offX, before.size) - 20 / z) < 1.5, `dx ${after.offX - before.offX} esperado ${20 / z}`);
  await page.keyboard.down('Alt'); await page.mouse.wheel({ deltaY: -100 }); await page.keyboard.up('Alt');
  assert.equal((await sc()).grid.size, before.size + 1, 'Alt+roda +1');
  await page.keyboard.press('Enter');
  assert.ok(!(await page.$('#align-bar')) && !(await page.evaluate(() => App.input.gridAlign)), 'saiu do modo');
});
await page.evaluate(() => { Object.assign(App.state.scene().grid, { size: 100, offX: 30, offY: 30 }); App.render.dirty(); });
await t('token tamanho 1 arrasta e encaixa no CENTRO da célula', async () => {
  await drag([[363, 401], [412, 423]]);
  const a = (await sc()).tokens.find(x => x.id === 'tA'); assert.deepEqual([a.x, a.y], [380, 380], JSON.stringify(a));
});
await t('token tamanho 2 encaixa no VÉRTICE', async () => {
  await drag([[650, 520], [706, 482]]);
  const b = (await sc()).tokens.find(x => x.id === 'tB'); assert.deepEqual([b.x, b.y], [730, 530], JSON.stringify(b)); // vértices: 30+100k
});
await t('Alt desliga o encaixe do token', async () => {
  await page.keyboard.down('Alt'); await drag([[380, 380], [391, 397]]); await page.keyboard.up('Alt');
  const a = (await sc()).tokens.find(x => x.id === 'tA'); assert.ok(a.x !== 380 && Math.abs(a.x - 391) < 4, JSON.stringify(a));
});
await page.evaluate(() => { const t = App.state.scene().tokens.find(x => x.id === 'tA'); t.x = 380; t.y = 380; App.state.broadcastToken(t); });
await page.click('#tool-fog'); await new Promise(r => setTimeout(r, 200));
const chip = async (txt) => { await page.evaluate((txt) => { [...document.querySelectorAll('#subtools .chip')].find(c => c.textContent.trim() === txt).click(); }, txt); };
await chip('Manual'); // só o que for pintado vale (sem a visão dos tokens)
await t('pincel: uma pincelada = UMA operação; passar o mouse depois não pinta', async () => {
  const n0 = (await sc()).painted.length;
  await drag([[900, 300], [960, 330], [1020, 300], [1080, 340], [1140, 310]]);
  const p = (await sc()).painted; assert.equal(p.length, n0 + 1, 'operações: ' + p.length);
  assert.equal(p.at(-1).shape, 'stroke'); assert.ok(p.at(-1).n >= 4, 'pontos ' + p.at(-1).n);
  const q = await S(1200, 600); await page.mouse.move(q.x, q.y, { steps: 5 }); await page.mouse.move(q.x + 40, q.y + 10, { steps: 5 });
  assert.equal((await sc()).painted.length, n0 + 1, 'pintou sem o botão apertado');
});
await t('desfazer (Ctrl+Z) remove a pincelada', async () => {
  const n = (await sc()).painted.length; await page.keyboard.down('Control'); await page.keyboard.press('z'); await page.keyboard.up('Control');
  await new Promise(r => setTimeout(r, 150)); assert.equal((await sc()).painted.length, n - 1);
});
await t('células: pinta células inteiras alinhadas à grade', async () => {
  await chip('Células'); await chip('1 cel.'); const n0 = (await sc()).painted.length;
  await drag([[860, 560], [960, 560], [960, 660]]);
  const op = (await sc()).painted.at(-1); assert.equal((await sc()).painted.length, n0 + 1); assert.equal(op.shape, 'cells');
  assert.ok(op.n >= 3, 'células ' + op.n);
});
await t('retângulo por arrasto, com encaixe nos vértices (30 + 100k)', async () => {
  await chip('Retângulo'); const n0 = (await sc()).painted.length;
  await drag([[512, 263], [787, 468]]);
  const op = (await sc()).painted.at(-1); assert.equal((await sc()).painted.length, n0 + 1); assert.equal(op.shape, 'rect');
  const ok = (v) => ((v - 30) % 100 + 100) % 100 < 0.01; assert.ok(ok(op.a.x) && ok(op.a.y) && ok(op.b.x) && ok(op.b.y), JSON.stringify([op.a, op.b]));
});
await t('polígono: cliques + duplo clique, vértices encaixados', async () => {
  await chip('Polígono'); const n0 = (await sc()).painted.length;
  for (const [x, y] of [[130, 230], [330, 240], [320, 430]]) { const q = await S(x, y); await page.mouse.click(q.x, q.y); }
  const q = await S(140, 410); await page.mouse.click(q.x, q.y); const c0 = await S(130, 230); await page.mouse.click(c0.x + 3, c0.y + 2); // clicar no 1º vértice fecha
  const p = (await sc()).painted; assert.equal(p.length, n0 + 1, 'ops ' + p.length); assert.equal(p.at(-1).shape, 'poly'); assert.equal(p.at(-1).n, 4, 'quatro vértices, sem repetir o último');
});
await t('cobrir apaga o que foi revelado (visual: pixel da máscara)', async () => {
  await chip('Retângulo'); await chip('Cobrir'); await drag([[560, 300], [660, 390]]);
  const r = await page.evaluate(() => { const f = App.fog; const c = f.localFogCanvas('gmview') || f.localFogCanvas('shared'); const s = f.scale; const px = (x, y) => c.getContext('2d').getImageData(Math.round(x * s), Math.round(y * s), 1, 1).data[3]; return { dentro: px(580, 380), revelado: px(730, 280) }; });
  assert.ok(r.dentro > 200, 'área coberta deve estar escura: ' + r.dentro); assert.ok(r.revelado < 40, 'área revelada deve estar clara: ' + r.revelado);
});
await page.click('#tool-select'); await new Promise(r => setTimeout(r, 300));
await page.screenshot({ path: '/tmp/ui_interact.png' });
console.log(`\n${ok} ok, ${fail} falhas`); console.log('erros de página:', errs.slice(0, 6));
await browser.close(); server.close(); process.exit(fail ? 1 : 0);
