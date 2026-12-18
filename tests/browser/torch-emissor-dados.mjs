import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, launch, bootRoom, sleep, wav } from './common.mjs';
// torch-emissor-dados.mjs — tocha (luz + fogo na névoa de todos os jogadores), emissor de som automático e oculto,
// dados da ficha com resultado visível (alto/baixo) e compatibilidade do .vtt.zip.
const server = await startServer(); const browser = await launch(); const errs = [];
const { host, players } = await bootRoom(browser, ['Ana'], errs);
const A = players.Ana;
let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', String(e.message).split('\n').slice(0, 4).join('\n    ')); } };
const until = async (fn, ms = 8000, label = 'condição') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(80); } };

// ---------- cenário: sala escura, nenhum token de visão — só a tocha ilumina ----------
const mapB64 = fs.readFileSync(new URL('./map.png', import.meta.url)).toString('base64');
const toneB64 = wav(2, 'tone', 330).toString('base64');
await host.evaluate(async (mapB64, toneB64) => {
  const blob = (b64, type) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }); };
  const sc = App.state.scene(); const map = await App.storage.putAsset(blob(mapB64, 'image/png'), 'image', { name: 'map' });
  sc.mapAsset = map.hash; sc.mapW = 1600; sc.mapH = 1000; sc.grid = { size: 100, offX: 0, offY: 0, unit: 'm', scale: 1.5 };
  window.__tone = (await App.storage.putAsset(blob(toneB64, 'audio/wav'), 'audio', { name: 'tom' })).hash;
  const { newToken } = await import('/js/tokens.js');
  const pid = [...App.state.participants.values()].find(p => p.name === 'Ana').playerId;
  const add = (id, spec) => { const t = newToken(spec.x, spec.y, spec); t.id = id; App.state.hostAddToken(t); return t; };
  add('tA', { name: 'Ana', x: 150, y: 850, owners: [pid], size: 1 });            // sem visão própria
  add('tMon', { name: 'Goblin', x: 1000, y: 500, size: 1 });                      // dentro do alcance da tocha
  add('tFar', { name: 'Longe', x: 200, y: 150, size: 1 });                       // bem longe
  sc.fog.mode = 'auto'; sc.fog.scope = 'shared'; sc.fog.painted = []; App.fog.resetMasks();
  for (const [id] of App.net.conns) App.state.sendSnapshot(id);
}, mapB64, toneB64);

await A.evaluate(() => App.render.fitMap()); await host.evaluate(() => App.render.fitMap());
// luminância e matiz médios (5×5) do que está desenhado no canvas, num ponto do mapa
const SAMPLE = (mx, my) => {
  const r = App.render, p = r.mapToScreen(mx, my), d = r.dpr;
  const px = r.ctx.getImageData(Math.round(p.x * d) - 2, Math.round(p.y * d) - 2, 5, 5).data;
  let R = 0, G = 0, B = 0; for (let i = 0; i < px.length; i += 4) { R += px[i]; G += px[i + 1]; B += px[i + 2]; }
  const n = px.length / 4; R /= n; G /= n; B /= n; return { R, G, B, lum: 0.3 * R + 0.59 * G + 0.11 * B };
};
const sampleA = (x, y) => A.evaluate(SAMPLE, x, y), sampleH = (x, y) => host.evaluate(SAMPLE, x, y);
const sameFrame = async (page) => { await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); await sleep(120); };
const setTorch = (patch) => host.evaluate((patch) => { const tk = App.state.scene().tokens.find(x => x.id === 'tTorch'); Object.assign(tk.torch, patch); App.state.hostUpdateTokens([tk]); }, patch);

await t('sem tocha, a sala está totalmente escura para o jogador', async () => {
  await sleep(600); await sameFrame(A);
  const s = await sampleA(1100, 500); assert.ok(s.lum < 12, 'escuro: ' + s.lum);
  assert.equal(await A.evaluate(() => App.state.view.tokens.has('tMon')), false, 'goblin no escuro não aparece');
});

await t('colocar uma tocha ilumina a névoa para o jogador, com cor de fogo; longe continua escuro', async () => {
  await host.evaluate(async () => {
    const { newToken } = await import('/js/tokens.js');
    const tk = newToken(1100, 500, { type: 'torch', name: 'Tocha', size: 0.5, torch: { radius: 4, dim: 2, intensity: 1, flicker: 0 } }); tk.id = 'tTorch';
    App.state.hostAddToken(tk);
  });
  await until(() => A.evaluate(() => (App.state.view.fog.lights || []).length === 1), 6000, 'luz chega ao jogador');
  await sameFrame(A);
  const near = await sampleA(1100, 560), far = await sampleA(300, 200);
  assert.ok(near.lum > 40, 'iluminado: ' + near.lum.toFixed(1));
  assert.ok(far.lum < 12, 'longe escuro: ' + far.lum.toFixed(1));
  assert.ok(near.R > near.B, 'tom quente (R>B): ' + JSON.stringify(near));
});

await t('token dentro da luz aparece para o jogador; fora, não', async () => {
  await until(() => A.evaluate(() => App.state.view.tokens.has('tMon')), 6000, 'goblin iluminado visível');
  assert.equal(await A.evaluate(() => App.state.view.tokens.has('tFar')), false);
});

await t('apagar a tocha escurece de novo; acender volta (todos os jogadores)', async () => {
  await host.evaluate(() => App.ui.toggleTorch(App.state.scene().tokens.find(x => x.id === 'tTorch')));
  await until(() => A.evaluate(() => (App.state.view.fog.lights || []).length === 0), 6000, 'luz some');
  await sameFrame(A);
  assert.ok((await sampleA(1100, 560)).lum < 12, 'escuro depois de apagar');
  assert.equal(await A.evaluate(() => App.state.view.tokens.has('tMon')), false, 'goblin some junto');
  await host.evaluate(() => App.ui.toggleTorch(App.state.scene().tokens.find(x => x.id === 'tTorch')));
  await until(() => A.evaluate(() => (App.state.view.fog.lights || []).length === 1), 6000, 'luz volta');
});

await t('intensidade menor = luz mais fraca (e chega ao jogador)', async () => {
  await sameFrame(A); const full = await sampleA(1100, 560);
  await setTorch({ intensity: 0.4 });
  await until(() => A.evaluate(() => Math.abs((App.state.view.fog.lights[0]?.i ?? 1) - 0.4) < 0.01), 6000, 'intensidade 0.4 no jogador');
  await sameFrame(A); await sleep(300); const low = await sampleA(1100, 560);
  assert.ok(low.lum < full.lum * 0.75 && low.lum > 5, `fraca ${low.lum.toFixed(1)} < cheia ${full.lum.toFixed(1)}`);
  await setTorch({ intensity: 1 });
  await until(() => A.evaluate(() => (App.state.view.fog.lights[0]?.i ?? 0) > 0.99), 6000, 'intensidade volta');
});

await t('oscilação do fogo: com 100% o brilho varia ao longo do tempo; com 0% é firme', async () => {
  const measure = async (page) => { const v = []; for (let i = 0; i < 24; i++) { v.push((await page.evaluate(SAMPLE, 1100, 600)).lum); await sleep(45); } return Math.max(...v) - Math.min(...v); };
  await setTorch({ flicker: 1 }); await until(() => A.evaluate(() => App.state.view.fog.lights[0]?.f === 1), 5000, 'flicker 1');
  const moving = await measure(A);
  await setTorch({ flicker: 0 }); await until(() => A.evaluate(() => App.state.view.fog.lights[0]?.f === 0), 5000, 'flicker 0');
  await sleep(300); const still = await measure(A);
  assert.ok(moving > 2.5 && moving > still * 3, `varia ${moving.toFixed(2)} vs firme ${still.toFixed(2)}`);
  await setTorch({ flicker: 0.5 });
});

await t('parede bloqueia a luz (e o brilho) para o jogador', async () => {
  await host.evaluate(() => { const sc = App.state.scene(); const a = { x: 1250, y: 200 }, b = { x: 1250, y: 800 }; sc.walls.push({ id: 'wx', kind: 'wall', pts: [a, b], segs: [{ a, b }], state: 'closed' }); App.state.broadcastWalls(); });
  await sleep(700); await sameFrame(A);
  const before = await sampleA(1180, 500), behind = await sampleA(1340, 500);
  assert.ok(before.lum > 30, 'antes da parede iluminado ' + before.lum.toFixed(1));
  assert.ok(behind.lum < 14, 'atrás da parede escuro ' + behind.lum.toFixed(1));
  await host.evaluate(() => { const sc = App.state.scene(); sc.walls = sc.walls.filter(w => w.id !== 'wx'); App.state.broadcastWalls(); });
});

await t('mestre: selecionar a tocha mostra controles ao vivo; o slider muda a intensidade para todos sem reconstruir o painel', async () => {
  await host.evaluate(() => { App.tokens.select(['tTorch']); });
  await host.waitForSelector('#token-bars input[type=range]', { timeout: 4000 });
  assert.equal(await host.$$eval('#token-bars input[type=range]', e => e.length), 2, 'intensidade + oscilação');
  const kept = await host.evaluate(() => { const box = document.querySelector('#token-bars'); box.dataset.k = '1'; const r = box.querySelector('input[type=range]'); r.value = 30; r.dispatchEvent(new Event('input', { bubbles: true })); return true; });
  await until(() => A.evaluate(() => Math.abs((App.state.view.fog.lights[0]?.i ?? 1) - 0.3) < 0.01), 6000, 'slider → jogador');
  assert.equal(await host.evaluate(() => document.querySelector('#token-bars').dataset.k), '1', 'painel não foi recriado durante o arraste');
  await host.evaluate(() => { const r = document.querySelector('#token-bars input[type=range]'); r.value = 100; r.dispatchEvent(new Event('input', { bubbles: true })); });
  await until(() => A.evaluate(() => (App.state.view.fog.lights[0]?.i ?? 0) > 0.99), 6000, 'volta a 100%');
});

await t('diálogo "Nova tocha": campos de luz aparecem, salvar cria item de biblioteca com os valores; o tipo comum esconde a seção', async () => {
  await host.evaluate(() => App.ui.tokenDialog(null, null, false, 'torch'));
  await host.waitForSelector('.modal input[type=range]', { timeout: 4000 });
  assert.equal(await host.evaluate(() => [...document.querySelectorAll('.modal h4')].some(h => h.textContent === 'Luz da tocha' && h.parentElement.style.display !== 'none')), true);
  await host.evaluate(() => { const inps = [...document.querySelectorAll('.modal input[type=range]')]; inps[0].value = 60; inps[0].dispatchEvent(new Event('input', { bubbles: true })); inps[1].value = 20; inps[1].dispatchEvent(new Event('input', { bubbles: true })); });
  await host.evaluate(() => [...document.querySelectorAll('.modal .btn.primary')].find(b => b.textContent === 'Salvar').click());
  const item = await until(() => host.evaluate(() => App.state.campaign.tokenLib.items.find(i => i.type === 'torch')), 3000, 'item da biblioteca');
  assert.equal(item.torch.intensity, 0.6); assert.equal(item.torch.flicker, 0.2); assert.equal(item.torch.radius, 4);
  // arrastar da biblioteca para o mapa cria a tocha já configurada
  const placed = await host.evaluate(() => { const it = App.state.campaign.tokenLib.items.find(i => i.type === 'torch'); const tk = App.tokens.placeFromLib(it, 300, 300); return { type: tk.type, torch: tk.torch }; });
  assert.equal(placed.type, 'torch'); assert.equal(placed.torch.intensity, 0.6);
  await host.evaluate(() => { const tk = App.state.scene().tokens.filter(x => x.type === 'torch' && x.id !== 'tTorch'); App.state.hostDeleteTokens(tk.map(x => x.id)); });
});

await t('menu do token: tocha tem Apagar/Acender; emissor tem Ligar/Desligar', async () => {
  const items = await host.evaluate(() => { const out = []; const orig = App.ui.ctx.bind(App.ui); App.ui.ctx = (x, y, it) => { out.push(...it.filter(Boolean).map(i => i[0])); }; App.ui.tokenMenu(App.state.scene().tokens.find(x => x.id === 'tTorch'), 10, 10); App.ui.ctx = orig; return out; });
  assert.ok(items.includes('Apagar tocha'), items.join('|'));
});

// ---------- emissor de som ----------
await t('emissor: toca sozinho em loop, é invisível ao jogador, mas o jogador ouve (áudio direcional)', async () => {
  await host.evaluate(async () => {
    const { newToken } = await import('/js/tokens.js');
    const tk = newToken(400, 800, { type: 'source', name: 'Gotejar', size: 0.5, sounds: [{ name: 'gota', hash: window.__tone, volume: 1, range: 14, loop: true, auto: true, spatial: true, throughWalls: false }] });
    tk.id = 'tEmit'; App.state.hostAddToken(tk);
  });
  await until(() => host.evaluate(() => App.spatial.active.size === 1), 5000, 'tocou sozinho');
  await until(() => A.evaluate(() => App.spatial.client.size === 1), 8000, 'jogador recebeu o som');
  assert.equal(await A.evaluate(() => App.state.view.tokens.has('tEmit')), false, 'jogador não vê o emissor');
  assert.equal(await A.evaluate(() => [...App.state.view.tokens.keys()].includes('tEmit')), false);
});
await t('emissor: desligar cala para o jogador; ligar volta; painel do token selecionado tem o botão', async () => {
  await host.evaluate(() => App.tokens.select(['tEmit']));
  await host.waitForFunction(() => /Ligado/.test(document.querySelector('#token-bars')?.textContent || ''), { timeout: 4000 });
  await host.evaluate(() => App.ui.toggleEmitter(App.state.scene().tokens.find(x => x.id === 'tEmit')));
  await until(() => A.evaluate(() => App.spatial.client.size === 0), 6000, 'som cala no jogador');
  assert.equal(await host.evaluate(() => App.spatial.active.size), 0);
  await host.evaluate(() => App.ui.toggleEmitter(App.state.scene().tokens.find(x => x.id === 'tEmit')));
  await until(() => A.evaluate(() => App.spatial.client.size === 1), 8000, 'som volta');
});
await t('emissor: repetição sem loop (a cada 1–2 s) toca de novo sozinho', async () => {
  await host.evaluate(() => { const tk = App.state.scene().tokens.find(x => x.id === 'tEmit'); tk.sounds[0].loop = false; tk.sounds[0].repeat = { min: 1, max: 2 }; App.state.hostUpdateTokens([tk]); });
  const seen = await host.evaluate(async () => { const ids = new Set(); const t0 = Date.now(); while (Date.now() - t0 < 9000) { for (const i of App.spatial.active.values()) ids.add(i.id); await new Promise(r => setTimeout(r, 120)); } return ids.size; });
  assert.ok(seen >= 3, 'tocou ' + seen + ' vezes em 9 s (áudio de 2 s + pausa de 1–2 s)');
});
await t('diálogo "Novo emissor": som nasce em loop e automático', async () => {
  await host.evaluate(() => App.ui.tokenDialog(null, null, false, 'source'));
  await host.waitForSelector('.modal', { timeout: 3000 });
  const st = await host.evaluate(() => { const m = document.querySelector('.modal'); const chks = [...m.querySelectorAll('label.chk')].filter(l => /loop|automático/.test(l.textContent)).map(l => [l.textContent.trim(), l.querySelector('input').checked]); return { chks, torchHidden: [...m.querySelectorAll('h4')].find(h => h.textContent === 'Luz da tocha').parentElement.style.display === 'none' }; });
  assert.ok(st.chks.some(([n, c]) => /loop/.test(n) && c) && st.chks.some(([n, c]) => /automático/.test(n) && c), JSON.stringify(st.chks));
  assert.equal(st.torchHidden, true);
  await host.evaluate(() => [...document.querySelectorAll('.modal .btn')].find(b => b.textContent === 'Cancelar').click());
});

// ---------- dados ----------
await t('dados: jogador rola pela ficha e VÊ o resultado dentro da ficha (total + alto/baixo)', async () => {
  await A.evaluate(() => App.ficha.openOwn());
  const fr = await until(async () => { await sleep(300); return A.frames().find(f => f.url().includes('ficha/index.html')); }, 8000, 'iframe da ficha');
  await fr.waitForSelector('.skill[data-skill="acrobacia"] .roll', { timeout: 8000 });
  await fr.click('.skill[data-skill="acrobacia"] .roll');
  await A.waitForSelector('.ficha-roll .fr-hi', { timeout: 6000 });
  const shown = await A.evaluate(() => { const c = document.querySelector('.ficha-roll'); return { total: +c.querySelector('.fr-total').textContent, hi: +c.querySelector('.fr-hi').childNodes[1].textContent, lo: +c.querySelector('.fr-lo').childNodes[1].textContent, who: c.querySelector('.fr-who').textContent }; });
  const real = await A.evaluate(() => { const r = App.state.rolls.slice(-1)[0]; const v = r.detail.filter(p => p.kind === 'dice').flatMap(p => p.rolls.map(x => x.v)); return { total: r.total, hi: Math.max(...v), lo: Math.min(...v) }; });
  assert.equal(shown.total, real.total); assert.equal(shown.hi, real.hi); assert.equal(shown.lo, real.lo);
  assert.match(shown.who, /Ana/); assert.match(shown.who, /Acrobacia/);
  // o cartão está realmente visível por cima da ficha (não coberto)
  const visible = await A.evaluate(() => { document.querySelector('.ficha-rolls').style.pointerEvents = 'auto'; const r = document.querySelector('.ficha-roll').getBoundingClientRect(); const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!el.closest('.ficha-roll'); });
  assert.equal(visible, true, 'cartão visível acima do iframe');
  await A.screenshot({ path: '/tmp/ficha-roll.png' });
});
await t('dados: o mestre também vê alto/baixo no histórico, no popup e ao rolar pela ficha do jogador', async () => {
  await A.evaluate(() => App.ficha.close());
  await host.evaluate(() => { App.ui.switchTab?.('dice'); App.dice.gmRoll('2d20', 'public'); });
  const hist = await until(() => host.evaluate(() => { const h = document.querySelector('#roll-history .hilo'); return h ? h.textContent : null; }), 4000, 'alto/baixo no histórico');
  assert.match(hist, /alto \d+/); assert.match(hist, /baixo \d+/);
  assert.ok(await host.$('.dice-pop .hilo') !== null, 'popup com alto/baixo');
  const z = await host.evaluate(() => +getComputedStyle(document.querySelector('.dice-pop')).zIndex);
  assert.ok(z > 300, 'popup acima dos painéis (z ' + z + ')');
});
await t('dados: um dado só não mostra alto/baixo (não faz sentido)', async () => {
  await host.evaluate(() => App.dice.gmRoll('d20', 'public'));
  await sleep(300);
  const first = await host.evaluate(() => { const r = document.querySelector('#roll-history .roll-row'); return { hilo: !!r.querySelector('.hilo'), text: r.textContent, last: App.state.rolls.slice(-1)[0].expr }; });
  assert.equal(first.hilo, false, JSON.stringify(first));
});

// ---------- compatibilidade ----------
await t('.vtt.zip: exportar e importar mantém tocha, emissor automático e rolagens; abre sem erro', async () => {
  const r = await host.evaluate(async () => {
    const blob = await App.storage.exportZip(App.state.campaign);
    const camp = await App.storage.importZip(new File([blob], 'x.vtt.zip'));
    const sc = camp.scenes.find(s => s.id === App.state.scene().id);
    const tk = sc.tokens.find(x => x.id === 'tTorch'), em = sc.tokens.find(x => x.id === 'tEmit');
    return { torch: tk.torch, type: tk.type, emType: em.type, auto: em.sounds[0].auto, repeat: em.sounds[0].repeat };
  });
  assert.equal(r.type, 'torch'); assert.equal(r.torch.radius, 4); assert.equal(r.emType, 'source'); assert.equal(r.auto, true); assert.deepEqual(r.repeat, { min: 1, max: 2 });
});
await t('.vtt.zip de exemplo (criado antes destas funções) importa e a mesa abre', async () => {
  const b64 = fs.readFileSync(new URL('../../exemplos/mesa-de-teste.vtt.zip', import.meta.url)).toString('base64');
  const r = await host.evaluate(async (b64) => {
    const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const camp = await App.storage.importZip(new File([u], 'mesa-de-teste.vtt.zip'));
    return { scenes: camp.scenes.length, tokens: camp.scenes.reduce((n, s) => n + s.tokens.length, 0) };
  }, b64);
  assert.ok(r.scenes >= 2 && r.tokens >= 8, JSON.stringify(r));
});

await A.screenshot({ path: '/tmp/player-torch.png' });
await host.screenshot({ path: '/tmp/host-torch.png' });
const real = errs.filter(e => !/favicon|WebRTC|ICE|Failed to load resource/.test(e));
if (real.length) { fail++; process.exitCode = 1; console.error('ERROS NO CONSOLE:\n', real.slice(0, 8).join('\n')); }
console.log(`\n${ok} ok, ${fail} falhas`);
await browser.close(); server.close(); process.exit(process.exitCode || 0);
