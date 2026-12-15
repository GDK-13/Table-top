// Toque e controles em celular (emulação real de toque no Chromium) + atalhos de PC
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, launch, sleep } from './common.mjs';
const server = await startServer(); const browser = await launch(); const errs = [];
const page = await browser.newPage();
await page.emulate({ viewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/158 Mobile Safari/537.36' });
page.on('pageerror', e => errs.push('PAGEERROR ' + e.message)); page.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
await page.goto('http://127.0.0.1:8123/#/host', { waitUntil: 'load' }); await page.waitForFunction('window.App && App.ui');
const mapB64 = fs.readFileSync(new URL('./map.png', import.meta.url)).toString('base64');
await page.evaluate(async (b64) => {
  await App.main.chooseCampaign(true, true); await App.state.initHost(App.state.campaign); App.main.role = 'host';
  App.net = { send() {}, broadcast() {}, conns: new Map(), drop() {} };
  const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const rec = await App.storage.putAsset(new Blob([u8], { type: 'image/png' }), 'image', { name: 'map' });
  const sc = App.state.scene(); sc.mapAsset = rec.hash; sc.mapW = 1600; sc.mapH = 1000; sc.grid = { size: 100, offX: 30, offY: 30, unit: 'm', scale: 1.5 };
  sc.fog.mode = 'manual';
  App.main.openTable();
  const { newToken } = await import('/js/tokens.js');
  const a = newToken(380, 380, { name: 'Ana', size: 1 }); a.id = 'tA'; App.state.hostAddToken(a);
  const b = newToken(780, 580, { name: 'Bruno', size: 1 }); b.id = 'tB'; App.state.hostAddToken(b);
  await App.assets.getImage(rec.hash); App.render.fitMap();
}, mapB64);
await sleep(700);
const clean = () => page.evaluate(() => { App.ui.closeMenus(); document.querySelectorAll('.overlay').forEach(o => o.remove()); });
let ok = 0, fail = 0; const t = async (n, f) => { await clean(); try { await f(); ok++; console.log('ok  ', n); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', n, '\n   ', String(e.message).split('\n')[0]); } };
const S = (x, y) => page.evaluate((x, y) => App.render.mapToScreen(x, y), x, y);
const tok = (id) => page.evaluate((id) => { const t = App.state.scene().tokens.find(z => z.id === id); return [t.x, t.y]; }, id);
const cam = () => page.evaluate(() => ({ ...App.render.cam }));
const tapAt = async (p) => { const h = await page.touchscreen.touchStart(p.x, p.y); await sleep(60); await h.end(); };
const touchDrag = async (pts, gap = 30) => { const h = await page.touchscreen.touchStart(pts[0].x, pts[0].y); for (const q of pts.slice(1)) { await sleep(gap); await h.move(q.x, q.y); } await sleep(gap); await h.end(); };
const lerp = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => ({ x: a.x + (b.x - a.x) * i / n, y: a.y + (b.y - a.y) * i / n }));

await t('layout 390×844: sem rolagem lateral e barras dentro da tela', async () => {
  const r = await page.evaluate(() => { const bb = (s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left | 0, r.top | 0, r.right | 0, r.bottom | 0]; }; return { sw: document.documentElement.scrollWidth, dock: bb('.dock'), bottom: bb('.bottombar'), zoom: bb('.zoomctl'), panel: bb('#sidepanel') }; });
  assert.ok(r.sw <= 390, 'rolagem lateral: ' + r.sw);
  for (const k of ['dock', 'bottom', 'zoom', 'panel']) assert.ok(r[k] && r[k][0] >= 0 && r[k][2] <= 390 && r[k][3] <= 844, `${k} fora da tela: ${r[k]}`);
  assert.ok(r.zoom[3] <= r.bottom[1] || r.zoom[0] >= r.bottom[2] || r.zoom[2] <= r.bottom[0], `zoom sobreposto à barra inferior: ${r.zoom} / ${r.bottom}`);
  await page.screenshot({ path: '/tmp/touch_layout.png' });
});
await t('alvos de toque: botões do dock ≥ 44 px', async () => {
  const m = await page.evaluate(() => [...document.querySelectorAll('.dock .tbtn')].map(b => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)));
  assert.ok(m.length > 5 && Math.min(...m) >= 44, 'menor botão: ' + Math.min(...m));
});
await t('toque seleciona o token; toque no vazio desmarca', async () => {
  const p = await S(380, 380); await tapAt(p); await sleep(150);
  assert.deepEqual(await page.evaluate(() => [...App.tokens.selected]), ['tA']);
  const q = await S(1200, 800); await tapAt(q); await sleep(150);
  assert.deepEqual(await page.evaluate(() => [...App.tokens.selected]), []);
});
await t('tremida do dedo (3 px) não move o token; arrasto de verdade move e encaixa', async () => {
  const p = await S(380, 380);
  await touchDrag([p, { x: p.x + 2, y: p.y + 3 }, { x: p.x + 3, y: p.y + 1 }]); assert.deepEqual(await tok('tA'), [380, 380]);
  const to = await S(652, 410); await touchDrag(lerp(p, to, 8)); await sleep(100);
  assert.deepEqual(await tok('tA'), [680, 380], 'encaixe no centro da célula'); // centros 30+50+100k
});
await t('arrastar DEVAGAR (1,7 s) não vira toque longo nem cancela o arrasto', async () => {
  await page.evaluate(() => { App.render.cam.zoom = 0.6; App.render.cam.x = 680; App.render.cam.y = 380; App.render.dirty(); }); await sleep(250); // aproximado: o passo do dedo fica > 10 px
  const p = await S(680, 380), to = await S(380, 380);
  await touchDrag(lerp(p, to, 12), 140); await sleep(200);
  assert.deepEqual(await tok('tA'), [380, 380]);
  assert.equal(await page.$('.ctx-menu'), null, 'menu de contexto apareceu no meio do arrasto');
});
await t('um dedo no vazio move o mapa (não faz seleção por área)', async () => {
  await page.evaluate(() => { App.render.cam.zoom = 0.6; App.render.cam.x = 800; App.render.cam.y = 500; App.render.dirty(); }); await sleep(250);
  const c0 = await cam(); const a = { x: 250, y: 600 }; await touchDrag(lerp(a, { x: a.x - 90, y: a.y - 40 }, 6));
  const c1 = await cam(); assert.ok(Math.abs(c1.x - c0.x) > 5 || Math.abs(c1.y - c0.y) > 5, 'câmera não mexeu'); assert.equal(await page.evaluate(() => !!App.input._selRect), false);
});
await t('pinça com dois dedos aproxima o mapa', async () => {
  await page.evaluate(() => { App.render.cam.zoom = 0.4; App.render.dirty(); }); await sleep(200); const z0 = (await cam()).zoom;
  const cx = 195, cy = 420; const h1 = await page.touchscreen.touchStart(cx - 30, cy), h2 = await page.touchscreen.touchStart(cx + 30, cy);
  for (let i = 1; i <= 8; i++) { await h1.move(cx - 30 - i * 14, cy); await h2.move(cx + 30 + i * 14, cy); await sleep(25); }
  await h1.end(); await h2.end(); await sleep(100); const z1 = (await cam()).zoom;
  assert.ok(z1 > z0 * 1.5, `zoom ${z0.toFixed(2)} → ${z1.toFixed(2)}`);
});
await t('toque longo no token abre o menu (uma vez); no vazio dá ping', async () => {
  await page.evaluate(() => App.render.fitMap()); await sleep(250);
  const p = await S(480, 380); const h = await page.touchscreen.touchStart(p.x, p.y); await sleep(750); await h.end(); await sleep(150);
  assert.equal(await page.$$eval('.ctx-menu', (m) => m.length), 1, 'menu de token');
  await page.evaluate(() => App.ui.closeMenus());
  const q = await S(1200, 800); const pingsBefore = await page.evaluate(() => App.render._anim.filter(a => a.type === 'ping').length);
  const h2 = await page.touchscreen.touchStart(q.x, q.y); await sleep(750); await h2.end(); await sleep(100);
  assert.ok((await page.evaluate(() => App.render._anim.filter(a => a.type === 'ping').length)) > pingsBefore, 'ping');
});
await t('toque duplo no token abre a ficha (mestre)', async () => {
  await page.evaluate(() => { App.ui.closeMenus(); document.querySelectorAll('.overlay').forEach(o => o.remove()); });
  const p = await S(480, 380); await tapAt(p); await sleep(120); await tapAt(p); await sleep(700);
  assert.ok(await page.$('.overlay'), 'ficha não abriu');
  await page.evaluate(() => document.querySelectorAll('.overlay').forEach(o => o.remove()));
});
await t('seleção por área: botão ▭ liga, arrastar no vazio seleciona os tokens dentro', async () => {
  await page.evaluate(() => { App.render.fitMap(); App.tokens.select([]); }); await sleep(250);
  await page.tap('#tool-box'); await sleep(150); assert.equal(await page.evaluate(() => App.input.boxSelect), true, 'botão ▭ não ligou');
  const a = await S(1100, 100), b = await S(150, 800); await touchDrag(lerp(a, b, 8)); await sleep(150); // começa fora do dock e longe dos tokens; termina sob o dock (o ponteiro fica capturado)
  { const sel = (await page.evaluate(() => [...App.tokens.selected])).sort(); assert.deepEqual(sel, ['tA', 'tB'], 'selecionados: ' + JSON.stringify(sel) + ' tokens: ' + JSON.stringify(await page.evaluate(() => App.state.scene().tokens.map(t => [t.id, t.x, t.y]))) + ' a=' + JSON.stringify(a) + ' b=' + JSON.stringify(b)); }
  await page.tap('#tool-box'); await sleep(200); assert.equal(await page.evaluate(() => App.input.boxSelect), false, 'o botão ▭ não desligou');
});
await t('pincel de névoa com o dedo: 1 operação; pinça com a ferramenta de névoa não pinta', async () => {
  await page.evaluate(() => App.render.fitMap()); await page.tap('#tool-fog'); await sleep(250);
  const n0 = await page.evaluate(() => (App.state.scene().fog.painted || []).length);
  const a = await S(1100, 750); await touchDrag(lerp(a, { x: a.x + 80, y: a.y - 40 }, 6));
  { const n = await page.evaluate(() => (App.state.scene().fog.painted || []).length); assert.equal(n, n0 + 1, `uma pincelada = uma operação (antes ${n0}, depois ${n}; ferramenta ${await page.evaluate(() => App.input.tool)}, ponto ${JSON.stringify(a)})`); }
  const h1 = await page.touchscreen.touchStart(150, 500), h2 = await page.touchscreen.touchStart(250, 500);
  for (let i = 1; i <= 5; i++) { await h1.move(150 - i * 8, 500); await h2.move(250 + i * 8, 500); await sleep(25); } await h1.end(); await h2.end(); await sleep(100);
  assert.equal(await page.evaluate(() => (App.state.scene().fog.painted || []).length), n0 + 1, 'a pinça pintou');
  await page.tap('#tool-select');
});
await t('painel vira gaveta: abre pelo ícone, cabe na tela e recolhe', async () => {
  await page.tap('.tab[data-tab="tokens"]'); await sleep(350);
  const r = await page.evaluate(() => { const r = document.getElementById('sidepanel').getBoundingClientRect(); return { top: r.top | 0, h: r.height | 0, w: r.width | 0, collapsed: document.getElementById('sidepanel').classList.contains('collapsed') }; });
  assert.equal(r.collapsed, false, 'painel não abriu: ' + JSON.stringify(r)); assert.ok(r.w <= 390 && r.h <= 844 * 0.65 && r.top > 100, JSON.stringify(r));
  await page.screenshot({ path: '/tmp/touch_panel.png' });
  await page.tap('.tab[data-tab="tokens"]'); await sleep(300);
  assert.equal(await page.evaluate(() => document.getElementById('sidepanel').classList.contains('collapsed')), true);
});
await t('botões de zoom e ajuda funcionam por toque', async () => {
  const z0 = (await cam()).zoom; await page.tap('.zoomctl .tbtn[aria-label="Aproximar"]'); await sleep(250);
  assert.ok((await cam()).zoom > z0 * 1.1, 'não aproximou');
  await page.tap('.zoomctl .tbtn[aria-label="Ajuda"]'); await sleep(200); assert.ok(await page.$('.help-grid'), 'ajuda não abriu');
  await page.evaluate(() => document.querySelectorAll('.overlay').forEach(o => o.remove()));
});

// ---------- PC (mouse e teclado) ----------
const desk = await browser.newPage(); await desk.setViewport({ width: 1366, height: 800 });
desk.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
await desk.goto('http://127.0.0.1:8123/#/host', { waitUntil: 'load' }); await desk.waitForFunction('window.App && App.ui');
await desk.evaluate(async (b64) => {
  await App.main.chooseCampaign(true, true); await App.state.initHost(App.state.campaign); App.main.role = 'host'; App.net = { send() {}, broadcast() {}, conns: new Map(), drop() {} };
  const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  const rec = await App.storage.putAsset(new Blob([u8], { type: 'image/png' }), 'image', { name: 'm' }); const sc = App.state.scene(); sc.mapAsset = rec.hash; sc.mapW = 1600; sc.mapH = 1000; sc.grid = { size: 100, offX: 30, offY: 30, unit: 'm', scale: 1.5 };
  App.main.openTable(); await App.assets.getImage(rec.hash); App.render.fitMap();
}, mapB64);
await sleep(500);
await t('PC: roda do mouse dá zoom; + / − / Home; ? abre a ajuda; B alterna seleção por área', async () => {
  const z = () => desk.evaluate(() => App.render.cam.zoom); const z0 = await z();
  await desk.mouse.move(683, 400); await desk.mouse.wheel({ deltaY: -200 }); await sleep(150); assert.ok(await z() > z0, 'roda');
  const z1 = await z(); await desk.keyboard.press('-'); await sleep(100); assert.ok(await z() < z1, 'tecla -');
  await desk.keyboard.press('Home'); await sleep(200); assert.ok(Math.abs(await z() - z0) < 0.05, 'Home');
  await desk.keyboard.press('b'); assert.equal(await desk.evaluate(() => App.input.boxSelect), true); await desk.keyboard.press('b');
  await desk.keyboard.down('Shift'); await desk.keyboard.press('?'); await desk.keyboard.up('Shift'); await sleep(200); assert.ok(await desk.$('.help-grid'), 'ajuda');
});
await t('PC: botão do meio arrasta o mapa; botão direito abre o menu do mapa', async () => {
  await desk.evaluate(() => document.querySelectorAll('.overlay').forEach(o => o.remove()));
  const c0 = await desk.evaluate(() => ({ ...App.render.cam })); await desk.mouse.move(700, 450); await desk.mouse.down({ button: 'middle' }); await desk.mouse.move(760, 500, { steps: 5 }); await desk.mouse.up({ button: 'middle' });
  const c1 = await desk.evaluate(() => ({ ...App.render.cam })); assert.ok(Math.abs(c1.x - c0.x) > 3, 'câmera não mexeu');
  await desk.mouse.click(900, 600, { button: 'right' }); await sleep(200); assert.ok(await desk.$('.ctx-menu'), 'menu do mapa');
});
await t('sem erros nas páginas', async () => { assert.deepEqual(errs.filter(e => !/favicon|manifest/.test(e)), []); });
console.log(`\n${ok} ok, ${fail} falhas`);
await browser.close(); server.close(); process.exit(fail ? 1 : 0);
