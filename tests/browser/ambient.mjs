// Sons ambiente: grupos de efeitos que tocam sozinhos em intervalo sorteado
// entre min e max segundos (p.ex. trovões a cada 40–60 s), alternando os sons
// para não ficar repetitivo — e com volume sorteado numa faixa min–max% a cada
// tocar (perto/longe). Aqui: intervalo respeitado, modo sem repetir nunca
// encadeia o mesmo som, modo sequência cicla a lista, volume fica na faixa e
// varia, jogador ouve pela rádio, cartão Ambiente na UI e comando pelo painel
// em janela separada.
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import { startServer, bootRoom, sleep, wav } from './common.mjs';

const server = await startServer();
const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
  executablePath: await chromium.executablePath(), headless: 'shell',
});
const errs = [];
let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', String(e.message).split('\n').slice(0, 3).join('\n    ')); } };
const until = async (fn, ms = 9000, label = 'condição') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(80); } };

const { host, players } = await bootRoom(browser, ['Ana'], errs);
const P = players.Ana;

// medidor no jogador: analisa a stream RECEBIDA (WebRTC) da rádio
function TAP() {
  const st = App.audio.radioEl && App.audio.radioEl.srcObject;
  if (!st) return null;
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(st);
  const an = ctx.createAnalyser(); an.fftSize = 4096; an.smoothingTimeConstant = 0.3; src.connect(an);
  const td = new Float32Array(an.fftSize);
  (window.__meters ||= {}).radio = { rms: () => { an.getFloatTimeDomainData(td); let s = 0; for (const v of td) s += v * v; return Math.sqrt(s / td.length); } };
  return ctx.state;
}

// 3 "trovões" (tons curtos de 1,2 s em frequências diferentes)
for (const [i, hz] of [220, 330, 440].entries()) {
  const b64 = wav(1.2, 'tone', hz).toString('base64');
  await host.evaluate(async (b64, i) => {
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let j = 0; j < bin.length; j++) u8[j] = bin.charCodeAt(j);
    await App.audio.addSfx(new File([u8], `trovao${i + 1}.wav`));
  }, b64, i);
}

await t('grupo ambiente toca sozinho em intervalo sorteado (1–1,6 s), sem repetir o último', async () => {
  assert.equal(await host.evaluate(() => App.audio.sfx.length), 3, 'efeitos no soundboard');
  // registra cada tocar (id + instante)
  await host.evaluate(() => {
    App.audio.__log = [];
    const orig = App.audio.playSfx.bind(App.audio);
    App.audio.playSfx = (id, vol) => { App.audio.__log.push({ t: performance.now(), id, vol }); return orig(id, vol); };
  });
  const g = await host.evaluate(() => App.audio.ambientAdd({ name: 'Trovões', sfxIds: App.audio.sfx.map(s => s.id), minSec: 1, maxSec: 1.6, mode: 'norepeat' }));
  assert.equal(g.on, false, 'grupo novo nasce desligado');
  assert.equal(await host.evaluate(() => App.state.campaign.audio.ambient.length), 1, 'grupo salvo na campanha');
  host.evaluate((id) => App.audio.ambientToggle(id, true), g.id);
  await until(() => host.evaluate(() => App.audio.__log.length >= 3), 12000, '3 tocadas automáticas');
  const log = await host.evaluate(() => App.audio.__log);
  for (let i = 1; i < log.length; i++) {
    assert.notEqual(log[i].id, log[i - 1].id, 'modo sem repetir: nunca o mesmo som em sequência');
    const gap = (log[i].t - log[i - 1].t) / 1000;
    assert.ok(gap >= 0.85 && gap <= 4, `intervalo entre tocadas deveria ser ~1–1,6 s, deu ${gap.toFixed(2)} s`);
  }
});

await t('modo sequência cicla os sons na ordem da lista', async () => {
  const gid = await host.evaluate(() => { App.audio.ambientToggle(App.audio.ambient[0].id, false); return App.audio.ambient[0].id; });
  await host.evaluate((gid) => { App.audio.__log = []; App.audio.ambientUpdate(gid, { mode: 'sequence', minSec: 1, maxSec: 1 }); }, gid);
  host.evaluate((gid) => App.audio.ambientToggle(gid, true), gid);
  await until(() => host.evaluate(() => App.audio.__log.length >= 4), 12000, '4 tocadas em sequência');
  const [ids, order] = await host.evaluate(() => [App.audio.__log.map(x => x.id), App.audio.sfx.map(s => s.id)]);
  const expected = [0, 1, 2, 0].map((k) => order[k]);
  assert.deepEqual(ids, expected, `sequência deveria ser s1,s2,s3,s1 — deu ${ids.join(',')}`);
});

await t('volume sorteado a cada tocar fica na faixa 20–100% e varia', async () => {
  await host.evaluate(() => {
    const gid = App.audio.ambient[0].id;
    App.audio.ambientToggle(gid, false); // para o timer da fase anterior na mesma passada
    App.audio.__log = [];
    App.audio.ambientUpdate(gid, { minSec: 1, maxSec: 1, volMin: 20, volMax: 100, mode: 'sequence' });
  });
  host.evaluate(() => App.audio.ambientToggle(App.audio.ambient[0].id, true));
  await until(() => host.evaluate(() => App.audio.__log.length >= 3), 12000, '3 tocadas para medir o volume');
  const vols = await host.evaluate(() => App.audio.__log.map((x) => x.vol));
  for (const v of vols) assert.ok(v >= 0.2 && v <= 1, `volume ${v.toFixed(3)} deveria estar em 20–100%`);
  assert.ok(new Set(vols).size >= 2, `volumes deveriam variar entre as tocadas — deu ${vols.map((v) => (v * 100).toFixed(0) + '%').join(', ')}`);
});

await t('jogador ouve os sons ambiente pela rádio', async () => {
  await until(() => P.evaluate(() => !!App.audio.radioEl && !!App.audio.radioEl.srcObject && App.audio.radioEl.srcObject.getAudioTracks().length), 9000, 'stream de rádio no jogador');
  assert.equal(await P.evaluate(TAP), 'running', 'AudioContext do medidor');
  await until(async () => (await P.evaluate(() => window.__meters.radio.rms())) > 0.01, 9000, 'som ambiente audível no jogador');
});

await t('cartão Ambiente na UI: grupo listado, switch liga/pausa, editor abre', async () => {
  await host.click('[data-tab="audio"]');
  const ui = await host.evaluate(() => {
    const card = [...document.querySelectorAll('#pane-audio .au-ttl')].find(e => e.textContent === 'Ambiente')?.closest('.au-card');
    if (!card) return null;
    card.classList.remove('closed');
    return {
      name: card.querySelector('.amb-name')?.textContent,
      info: card.querySelector('.amb-grp .hint')?.textContent,
      switchOn: card.querySelector('.au-switch')?.classList.contains('on'),
    };
  });
  assert.ok(ui, 'cartão Ambiente existe');
  assert.equal(ui.name, 'Trovões');
  assert.match(ui.info, /1 s/);
  assert.match(ui.info, /vol 20–100%/, 'linha do grupo mostra a faixa de volume');
  assert.match(ui.info, /Sequência/);
  assert.equal(ui.switchOn, true, 'switch ligado');
  // pausa e religa pela UI
  await host.evaluate(() => document.querySelector('#pane-audio .amb-grp .au-switch')?.click());
  await until(() => host.evaluate(() => App.audio.ambient[0].on === false), 4000, 'switch pausou o grupo');
  await host.evaluate(() => document.querySelector('#pane-audio .amb-grp .au-switch')?.click());
  await until(() => host.evaluate(() => App.audio.ambient[0].on === true), 4000, 'switch religou o grupo');
  // editor abre com os chips dos 3 sons
  await host.evaluate(() => [...document.querySelectorAll('#pane-audio .amb-grp .ibtn-s')].find(b => b.title === 'Editar grupo')?.click());
  const ed = await host.evaluate(() => {
    const e = document.querySelector('#pane-audio .amb-edit');
    return e ? { chips: [...e.querySelectorAll('.amb-chip')].map(c => ({ txt: c.textContent, on: c.classList.contains('on') })), modes: [...e.querySelectorAll('.au-seg button')].map(b => b.textContent), nums: [...e.querySelectorAll('input[type=number]')].map(i => i.value) } : null;
  });
  assert.ok(ed, 'editor abriu');
  assert.equal(ed.chips.filter(c => c.on).length, 3, '3 sons marcados');
  assert.deepEqual(ed.modes, ['Sem repetir', 'Aleatório', 'Sequência']);
  assert.deepEqual(ed.nums, ['1', '1', '20', '100'], 'editor: intervalo 1–1 s e volume 20–100%');
});

await t('painel em janela separada espelha e comanda o grupo ambiente', async () => {
  const winId = await host.evaluate(() => App.main.winId);
  const hostCtx = (typeof host.browserContext === 'function' ? host.browserContext() : null) || browser.contexts().find(c => c.pages().includes(host)) || browser.defaultBrowserContext();
  const pop = await hostCtx.newPage();
  await pop.setViewport({ width: 430, height: 780 });
  pop.on('pageerror', e => errs.push('[pop] ' + e.message));
  pop.on('console', m => { if (m.type() === 'error') errs.push('[pop] CONSOLE ' + m.text()); });
  await pop.goto(`http://127.0.0.1:8123/audio.html?win=${winId}&role=host`, { waitUntil: 'load' });
  await pop.waitForFunction('window.App && App.audio && App.audio.ambient');
  await until(() => pop.evaluate(() => App.audio.ambient.length >= 1 && App.audio.ambient[0].name === 'Trovões'), 6000, 'grupo no pop-out');
  await until(() => pop.evaluate(() => [...document.querySelectorAll('#pane-audio .au-ttl')].some(e => e.textContent === 'Ambiente')), 6000, 'cartão Ambiente no pop-out');
  pop.evaluate(() => App.audio.ambientToggle(App.audio.ambient[0].id, false));
  await until(() => host.evaluate(() => App.audio.ambient[0].on === false), 5000, 'comando do pop-out pausou o grupo');
  await pop.close();
});

await t('grupo sem sons não liga; remover efeito poda o grupo', async () => {
  const gid = await host.evaluate(() => App.audio.ambient[0].id);
  const empty = await host.evaluate(() => App.audio.ambientAdd({ name: 'Vazio', sfxIds: [], minSec: 5, maxSec: 5 }));
  host.evaluate((id) => App.audio.ambientToggle(id, true), empty.id);
  assert.equal(await host.evaluate((id) => App.audio.ambient.find(g => g.id === id).on, empty.id), false, 'grupo sem sons não liga');
  // remove um efeito → sai da lista do grupo (poda automática)
  const someId = await host.evaluate(() => App.audio.sfx[0].id);
  await host.evaluate((id) => App.audio.removeSfx(id), someId);
  const inGroup = await host.evaluate((gid, someId) => App.audio.ambient.find(g => g.id === gid).sfxIds.includes(someId), gid, someId);
  assert.equal(inGroup, false, 'efeito removido saiu do grupo');
  await host.evaluate((gid) => App.audio.ambientToggle(gid, false), gid);
  await host.evaluate(() => App.audio.ambientRemove(App.audio.ambient.find(g => g.name === 'Vazio').id));
  assert.equal(await host.evaluate(() => App.audio.ambient.length), 1, 'grupo vazio removido');
});

await sleep(400);
console.log(`\n${ok} ok, ${fail} falhou${errs.length ? ' — erros de página: ' + errs.join(' | ') : ''}`);
await browser.close(); server.close();
if (errs.length) process.exitCode = 1;
