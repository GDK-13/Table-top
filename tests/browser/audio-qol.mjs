import assert from 'node:assert/strict';
import { startServer, launch, bootRoom, sleep, wav } from './common.mjs';
// audio-qol.mjs — mesa de som (filtro, reordenar, volume/atalho por efeito, silêncio total), controle dos sons de token
// (volume geral, volume ao vivo, ligar/desligar emissor) e arrastar tocha/emissor da biblioteca para o mapa.
const server = await startServer(); const browser = await launch(); const errs = [];
const { host } = await bootRoom(browser, [], errs);
host.on('pageerror', e => errs.push('pageerror: ' + e.message));
let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', String(e.message).split('\n').slice(0, 4).join('\n    ')); } };
const until = async (fn, ms = 6000, label = 'condição') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(80); } };
const toneB64 = wav(2, 'tone', 330).toString('base64');

await host.evaluate(async (toneB64) => {
  const bin = atob(toneB64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  window.__tone = (await App.storage.putAsset(new Blob([u], { type: 'audio/wav' }), 'audio', { name: 'tom' })).hash;
  const A = App.audio;
  ['Água corrente', 'Batalha', 'Taverna', 'Floresta', 'Chuva', 'Masmorra', 'Vento'].forEach((n, i) => A.addTrackRef({ id: 'tr' + i, name: n, hash: window.__tone }));
  ['Porta', 'Espada', 'Passos', 'Trovão', 'Grito', 'Sino', 'Moedas', 'Fogo', 'Gota', 'Corvo'].forEach((n, i) => A.addSfxRef({ id: 'sf' + i, name: n, hash: window.__tone }));
  const { newToken } = await import('/js/tokens.js');
  const tk = newToken(400, 400, { type: 'source', name: 'Gotejar', size: .5, sounds: [{ name: 'gota', hash: window.__tone, volume: 1, range: 12, loop: true, auto: true, spatial: true }] }); tk.id = 'tEm';
  App.state.hostAddToken(tk);
  window.__played = []; const orig = A.playSfx.bind(A); A.playSfx = (id, v) => { window.__played.push(id); return orig(id, v).catch(() => {}); };
  document.querySelector('[data-tab="audio"]').click();
}, toneB64);
await host.waitForSelector('.au-panic', { timeout: 5000 });

await t('mesa de som: filtro de músicas ignora acento/caixa e some quando não há resultado', async () => {
  assert.equal(await host.$$eval('.au-track', e => e.length), 7);
  await host.type('input[aria-label="Filtrar músicas"]', 'agua');
  assert.equal(await host.$$eval('.au-track', e => e.length), 1);
  assert.match(await host.$eval('.au-track .au-name', e => e.textContent), /Água/);
  await host.$eval('input[aria-label="Filtrar músicas"]', e => { e.value = 'zzz'; e.dispatchEvent(new Event('input')); });
  assert.equal(await host.$$eval('.au-track', e => e.length), 0);
  assert.match(await host.$eval('.au-empty', e => e.textContent), /Nenhuma faixa com esse nome/);
  await host.$eval('input[aria-label="Filtrar músicas"]', e => { e.value = ''; e.dispatchEvent(new Event('input')); });
  assert.equal(await host.$$eval('.au-track', e => e.length), 7);
});
await t('mesa de som: reordenar faixas (▲/▼) mantém a que está tocando marcada e persiste na campanha', async () => {
  await host.evaluate(() => { App.audio.current = 1; App.ui._renderTracks(); });
  await host.evaluate(() => document.querySelectorAll('.au-track')[1].querySelectorAll('.au-mv')[0].click()); // sobe a faixa 2
  const r = await host.evaluate(() => ({ order: App.audio.tracks.slice(0, 3).map(x => x.name), cur: App.audio.current, saved: App.state.campaign.audio.tracks.slice(0, 2).map(x => x.name), mark: [...document.querySelectorAll('.au-track')].findIndex(e => e.classList.contains('now')) }));
  assert.deepEqual(r.order, ['Batalha', 'Água corrente', 'Taverna']); assert.equal(r.cur, 0); assert.equal(r.mark, 0);
  assert.deepEqual(r.saved, ['Batalha', 'Água corrente']);
  assert.equal(await host.evaluate(() => document.querySelector('.au-track .au-mv').disabled), true, 'o primeiro não sobe');
});
await t('mesa de som: efeitos com atalho ⇧1…⇧9, volume próprio e filtro', async () => {
  assert.equal(await host.$$eval('.au-hk', e => e.length), 9);
  assert.equal(await host.$$eval('.au-sfx', e => e.length), 10);
  await host.evaluate(() => document.activeElement?.blur());
  await host.keyboard.down('Shift'); await host.keyboard.press('Digit3'); await host.keyboard.up('Shift');
  assert.deepEqual(await host.evaluate(() => window.__played), ['sf2']);
  await host.evaluate(() => App.audio.setSfxVol('sf0', 0.5)); await host.evaluate(() => App.ui._renderSfx());
  assert.match(await host.$eval('.au-sfx .au-tvol', e => e.textContent), /50%/);
  assert.equal(await host.evaluate(() => App.state.campaign.audio.sfx[0].vol), 0.5);
  await host.$eval('input[aria-label="Filtrar efeitos"]', e => { e.value = 'gOTA'; e.dispatchEvent(new Event('input')); });
  assert.equal(await host.$$eval('.au-sfx', e => e.length), 1);
  await host.$eval('input[aria-label="Filtrar efeitos"]', e => { e.value = ''; e.dispatchEvent(new Event('input')); });
});
await t('sons de token: o emissor aparece na lista, com interruptor e volume ao vivo', async () => {
  await until(() => host.evaluate(() => App.spatial.active.size === 1), 5000, 'emissor tocando');
  await host.waitForSelector('.au-tk .au-switch.on', { timeout: 4000 });
  assert.match(await host.$eval('.au-tk .au-tk-name', e => e.textContent), /Gotejar/);
  const before = await host.evaluate(() => [...App.spatial.active.values()][0].id);
  await host.evaluate(() => { const r = document.querySelector('.au-tk-snd input[type=range]'); r.value = 40; r.dispatchEvent(new Event('input', { bubbles: true })); });
  const st = await host.evaluate(() => ({ vol: [...App.spatial.active.values()][0].vol, id: [...App.spatial.active.values()][0].id, saved: App.state.scene().tokens.find(x => x.id === 'tEm').sounds[0].volume, same: !!document.querySelector('.au-tk-snd input[type=range]') }));
  assert.equal(st.vol, 0.4); assert.equal(st.saved, 0.4); assert.equal(st.id, before, 'sem reiniciar'); assert.ok(st.same);
});
await t('sons de token: volume geral e silenciar tudo (loop continua, só fica mudo)', async () => {
  await host.evaluate(() => { const r = document.querySelector('.au-card [aria-label], .au-fader input[type=range]'); });
  await host.evaluate(() => App.spatial.setMaster(0.5));
  assert.equal(await host.evaluate(() => App.state.campaign.settings.tokenSoundVol), 0.5);
  await host.evaluate(() => { const f = [...document.querySelectorAll('.au-fader')].find(x => /sons de token/.test(x.textContent)); f.querySelector('.au-mute').click(); });
  assert.equal(await host.evaluate(() => App.spatial.silenced), true);
  assert.equal(await host.evaluate(() => App.spatial.active.size), 1);
  await host.evaluate(() => { const f = [...document.querySelectorAll('.au-fader')].find(x => /sons de token/.test(x.textContent)); f.querySelector('.au-mute').click(); });
  assert.equal(await host.evaluate(() => App.spatial.silenced), false);
  await host.evaluate(() => App.spatial.setMaster(1));
});
await t('sons de token: desligar o emissor pelo interruptor cala; ligar volta', async () => {
  await host.evaluate(() => document.querySelector('.au-tk .au-switch').click());
  await until(() => host.evaluate(() => App.spatial.active.size === 0), 5000, 'calou');
  await host.waitForSelector('.au-tk.off', { timeout: 3000 });
  await host.evaluate(() => document.querySelector('.au-tk .au-switch').click());
  await until(() => host.evaluate(() => App.spatial.active.size === 1), 6000, 'voltou');
});
await t('silêncio total (botão e Shift+0): para sons de token e ambiente; o volume geral é restaurado', async () => {
  await host.evaluate(() => document.querySelector('.au-panic').click());
  await until(() => host.evaluate(() => App.spatial.active.size === 0), 4000, 'sons de token param');
  await sleep(300);
  assert.equal(await host.evaluate(() => App.audio.master ? App.audio.master.gain.value > 0.5 : true), true, 'master voltou');
  // Shift+0 também
  await host.evaluate(() => { App.ui.toggleEmitter(App.state.scene().tokens.find(x => x.id === 'tEm')); }); // desliga (estava ligado→ já parado: religa abaixo)
  await host.evaluate(() => { const tk = App.state.scene().tokens.find(x => x.id === 'tEm'); if (tk.emitOn === false) App.ui.toggleEmitter(tk); });
  await until(() => host.evaluate(() => App.spatial.active.size === 1), 6000, 'religou');
  await host.evaluate(() => document.activeElement?.blur());
  await host.keyboard.down('Shift'); await host.keyboard.press('Digit0'); await host.keyboard.up('Shift');
  await until(() => host.evaluate(() => App.spatial.active.size === 0), 4000, 'Shift+0');
});

// ---------- arrastar da biblioteca (regressão: draggable="" não arrasta div) ----------
await t('biblioteca: tocha e emissor (sem imagem) são arrastáveis com o mouse e criam o token no mapa', async () => {
  await host.evaluate(() => document.querySelector('[data-tab="tokens"]').click());
  for (const kind of ['torch', 'source']) {
    await host.evaluate((k) => App.ui.tokenDialog(null, null, false, k), kind);
    await host.waitForSelector('.modal', { timeout: 3000 });
    await host.evaluate(() => [...document.querySelectorAll('.modal .btn.primary')].find(b => b.textContent === 'Salvar').click());
    await sleep(300);
  }
  assert.deepEqual(await host.$$eval('.token-card', c => c.map(x => x.getAttribute('draggable'))), ['true', 'true']);
  for (const [name, type] of [['Tocha', 'torch'], ['Emissor de som', 'source']]) {
    const box = await host.evaluate((n) => { const c = [...document.querySelectorAll('.token-card')].find(x => x.textContent.includes(n)); const r = c.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, name);
    const before = await host.evaluate(() => App.state.scene().tokens.length);
    await host.mouse.move(box.x, box.y); await host.mouse.down(); await host.mouse.move(box.x - 60, box.y, { steps: 5 }); await host.mouse.move(500, 350, { steps: 15 }); await host.mouse.up();
    await until(() => host.evaluate((b) => App.state.scene().tokens.length === b + 1, before), 3000, 'token criado pelo arrasto');
    assert.equal(await host.evaluate(() => App.state.scene().tokens.slice(-1)[0].type), type);
  }
});

const real = errs.filter(e => !/favicon|WebRTC|ICE|Failed to load resource/.test(e));
if (real.length) { fail++; process.exitCode = 1; console.error('ERROS NO CONSOLE:\n', real.slice(0, 8).join('\n')); }
console.log(`\n${ok} ok, ${fail} falhas`);
process.exit(process.exitCode || 0);
