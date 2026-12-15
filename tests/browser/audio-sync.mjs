import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startServer, launch, bootRoom, sleep, wav } from './common.mjs';
const server = await startServer(); const browser = await launch(); const errs = [];
const { host, players } = await bootRoom(browser, ['Ana', 'Bruno'], errs);
const A = players.Ana, B = players.Bruno;
let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', String(e.message).split('\n').slice(0, 3).join('\n    ')); } };
const until = async (fn, ms = 6000, label = 'condição') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(60); } };

// ---------- cenário ----------
const mapB64 = fs.readFileSync(new URL('./map.png', import.meta.url)).toString('base64');
const noiseB64 = wav(8, 'noise').toString('base64'), toneB64 = wav(1.0, 'tone', 440).toString('base64');
const ids = await host.evaluate(async (mapB64, noiseB64, toneB64) => {
  const blob = (b64, type) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }); };
  const sc = App.state.scene(); const map = await App.storage.putAsset(blob(mapB64, 'image/png'), 'image', { name: 'map' });
  sc.mapAsset = map.hash; sc.mapW = 1600; sc.mapH = 1000; sc.grid = { size: 100, offX: 30, offY: 30, unit: 'm', scale: 1.5 };
  const noise = (await App.storage.putAsset(blob(noiseB64, 'audio/wav'), 'audio', { name: 'ruido' })).hash;
  const tone = (await App.storage.putAsset(blob(toneB64, 'audio/wav'), 'audio', { name: 'tom' })).hash;
  const { newToken } = await import('/js/tokens.js');
  const pid = (n) => [...App.state.participants.values()].find(p => p.name === n).playerId;
  const snd = (hash, o = {}) => ({ name: 's', hash, volume: 1, range: 8, loop: false, spatial: true, throughWalls: false, ...o });
  const add = (id, spec) => { const t = newToken(spec.x, spec.y, spec); t.id = id; App.state.hostAddToken(t); };
  add('tA', { name: 'Ana', x: 380, y: 480, owners: [pid('Ana')], size: 1 });
  add('tB', { name: 'Bruno', x: 1480, y: 880, owners: [pid('Bruno')], size: 1 });
  add('tOgre', { name: 'Ogro', x: 780, y: 480, sounds: [snd(tone, { loop: true }), snd(tone)] });
  add('tMon', { name: 'Monstro', x: 980, y: 480, visibility: 'hidden', sounds: [snd(noise, { loop: true, range: 6 })] });
  const w = (id, kind, a, b, state = 'closed') => sc.walls.push({ id, kind, pts: [a, b], segs: [{ a, b }], state });
  w('w1', 'wall', { x: 880, y: 130 }, { x: 880, y: 430 }); w('wd', 'door', { x: 880, y: 430 }, { x: 880, y: 530 }); w('w2', 'wall', { x: 880, y: 530 }, { x: 880, y: 800 });
  App.state.broadcastWalls();
  sc.fog.mode = 'manual'; App.fog.paint({ shape: 'rect', a: { x: 0, y: 0 }, b: { x: 1600, y: 1000 }, reveal: true }); // mapa todo revelado: o teste é de áudio/sync
  for (const [id] of App.net.conns) App.state.sendSnapshot(id);
  return { noise, tone };
}, mapB64, noiseB64, toneB64);
// medidores de saída nas páginas dos jogadores (analisadores ligados ao destino do AudioContext real)
const METER = () => {
  const ctx = App.spatial.spatialCtx(), dest = ctx.destination, orig = AudioNode.prototype.connect;
  const tap = ctx.createGain(), sp = ctx.createChannelSplitter(2), aL = ctx.createAnalyser(), aR = ctx.createAnalyser(), hp = ctx.createBiquadFilter(), aH = ctx.createAnalyser();
  hp.type = 'highpass'; hp.frequency.value = 4000; [aL, aR, aH].forEach(a => { a.fftSize = 2048; });
  tap.connect(sp); sp.connect(aL, 0); sp.connect(aR, 1); tap.connect(hp); hp.connect(aH);
  AudioNode.prototype.connect = function (d, ...r) { if (d === dest) orig.call(this, tap); return orig.call(this, d, ...r); };
  const buf = new Float32Array(2048), rms = (a) => { a.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v; return Math.sqrt(s / buf.length); };
  window.__rms = () => { let L = 0, R = 0, H = 0; for (let i = 0; i < 6; i++) { L = Math.max(L, rms(aL)); R = Math.max(R, rms(aR)); H = Math.max(H, rms(aH)); } return { L, R, H, total: Math.max(L, R) }; };
  return ctx.state;
};
console.log('ctx estado (Ana, Bruno):', await A.evaluate(METER), await B.evaluate(METER));
const rms = (p) => p.evaluate(() => window.__rms());
const hostDo = (fn, ...a) => host.evaluate(fn, ...a);
const sleepMs = sleep;

await t('jogadores recebem cena, mapa e só o que podem ver', async () => {
  await until(async () => (await A.evaluate(() => App.state.view.tokens.size)) >= 2, 8000, 'tokens chegaram');
  const va = await A.evaluate(() => [...App.state.view.tokens.keys()].sort()), vb = await B.evaluate(() => [...App.state.view.tokens.keys()].sort());
  assert.ok(va.includes('tA') && va.includes('tOgre') && !va.includes('tMon'), 'Ana vê: ' + va);
  assert.ok(vb.includes('tB') && !vb.includes('tMon'), 'Bruno vê: ' + vb);
  assert.ok(await A.evaluate(() => App.state.view.walls.length) >= 3, 'paredes');
});
await t('Ana arrasta o token com o mouse: mestre e Bruno veem, encaixado no centro da célula', async () => {
  await A.evaluate(() => App.render.fitMap()); await sleep(300);
  const s0 = await A.evaluate(() => App.render.mapToScreen(380, 480)), s1 = await A.evaluate(() => App.render.mapToScreen(463, 372));
  await A.mouse.move(s0.x, s0.y); await A.mouse.down(); await A.mouse.move(s1.x, s1.y, { steps: 8 }); await A.mouse.up();
  const p = await until(async () => { const q = await hostDo(() => { const x = App.state.scene().tokens.find(z => z.id === 'tA'); return [x.x, x.y]; }); return q[0] !== 380 && q; }, 4000, 'host recebeu');
  assert.deepEqual(p, [480, 380], 'encaixe no centro da célula: ' + p); // centros: 30+50+100k
  await until(async () => (await B.evaluate(() => { const x = App.state.view.tokens.get('tA'); return x && x.x === 480 && x.y === 380; })), 4000, 'Bruno viu');
});
await hostDo(() => { const x = App.state.scene().tokens.find(z => z.id === 'tA'); x.x = 380; x.y = 480; App.state.broadcastToken(x); });
await sleep(400);

await t('ÁUDIO REAL: som do ogro chega a Ana (arquivo transferido, saída audível) e não a Bruno', async () => {
  const id = await hostDo(() => App.spatial.play(App.state.scene().tokens.find(z => z.id === 'tOgre'), 0).id);
  await until(async () => (await A.evaluate(() => App.spatial.client.size)) === 1, 8000, 'Ana começou a tocar');
  await sleep(500); const r = await rms(A);
  assert.ok(r.total > 0.01, 'saída de Ana deveria ser audível: ' + JSON.stringify(r));
  assert.equal(await B.evaluate(() => App.spatial.client.size), 0, 'Bruno (longe) não deveria tocar');
});
const ids0 = ids;
await t('ÁUDIO REAL: o arquivo do som não está no cache de Bruno', async () => { assert.equal(await B.evaluate((h) => App.storage.getAsset(h).then(Boolean), ids.tone), false); });
await t('ÁUDIO REAL: emissor à direita soa mais no canal direito; à esquerda, no esquerdo (HRTF e estéreo)', async () => {
  for (const mode of ['hrtf', 'stereo']) {
    await A.evaluate((m) => { App.spatial.setMode(m); }, mode); await sleep(900);
    await hostDo(() => { const o = App.state.scene().tokens.find(z => z.id === 'tOgre'); o.x = 780; o.y = 480; App.state.broadcastToken(o); }); await sleep(1100);
    const east = await rms(A);
    await hostDo(() => { const o = App.state.scene().tokens.find(z => z.id === 'tOgre'); o.x = 100; o.y = 480; App.state.broadcastToken(o); }); await sleep(1100);
    const west = await rms(A);
    assert.ok(east.R > east.L * 1.3, `${mode}: leste deveria favorecer R: ${JSON.stringify(east)}`);
    assert.ok(west.L > west.R * 1.3, `${mode}: oeste deveria favorecer L: ${JSON.stringify(west)}`);
  }
});
await t('ÁUDIO REAL: mais perto = mais alto', async () => {
  await hostDo(() => { const o = App.state.scene().tokens.find(z => z.id === 'tOgre'); o.x = 580; o.y = 480; App.state.broadcastToken(o); }); await sleep(1200); const near = await rms(A);
  await hostDo(() => { const o = App.state.scene().tokens.find(z => z.id === 'tOgre'); o.x = 1000; o.y = 480; App.state.broadcastToken(o); }); await sleep(1200); const far = await rms(A);
  assert.ok(near.total > far.total * 1.5, `perto ${near.total.toFixed(4)} longe ${far.total.toFixed(4)}`);
});
await t('ÁUDIO REAL: parar o token silencia a saída de Ana', async () => {
  await hostDo(() => { const o = App.state.scene().tokens.find(z => z.id === 'tOgre'); o.x = 580; o.y = 480; App.state.broadcastToken(o); App.spatial.stopToken('tOgre'); });
  await until(async () => (await A.evaluate(() => App.spatial.client.size)) === 0, 4000, 'client vazio'); await sleep(900);
  const r = await rms(A); assert.ok(r.total < 0.003, 'ainda há som: ' + JSON.stringify(r));
});
await t('ÁUDIO REAL: monstro OCULTO atrás de porta fechada soa abafado; porta aberta, nítido e vindo da porta', async () => {
  await hostDo(() => { App.state.scene().tokens.find(z => z.id === 'tA').x = 780; App.state.broadcastToken(App.state.scene().tokens.find(z => z.id === 'tA')); });
  await sleep(300);
  await hostDo(() => { App.spatial.play(App.state.scene().tokens.find(z => z.id === 'tMon'), 0); });
  await until(async () => (await A.evaluate(() => App.spatial.client.size)) === 1, 8000, 'Ana ouve o monstro'); await sleep(1100);
  const closed = await rms(A);
  await hostDo(() => { const d = App.state.scene().walls.find(w => w.id === 'wd'); d.state = 'open'; App.state.broadcastWalls(); }); await sleep(1500);
  const open = await rms(A);
  const hiC = closed.H / Math.max(closed.total, 1e-9), hiO = open.H / Math.max(open.total, 1e-9);
  assert.ok(closed.total > 0.0005, 'abafado mas audível: ' + JSON.stringify(closed));
  assert.ok(hiO > hiC * 2.5 && open.total > closed.total * 2, `porta aberta: agudos ${hiO.toFixed(3)} vs ${hiC.toFixed(3)}; volume ${open.total.toFixed(4)} vs ${closed.total.toFixed(4)}`);
  assert.equal(await A.evaluate(() => App.state.view.tokens.has('tMon')), false, 'o token oculto continua invisível');
  assert.equal(await B.evaluate((h) => App.storage.getAsset(h).then(Boolean), ids.noise), false, 'Bruno não recebeu o arquivo do oculto');
});
await t('ÁUDIO REAL: intervalo silencia e retomar devolve o som', async () => {
  await hostDo(() => App.spatial.setPaused(true)); await sleep(1500); const quiet = await rms(A);
  await hostDo(() => App.spatial.setPaused(false)); await until(async () => (await A.evaluate(() => App.spatial.client.size)) === 1, 5000, 'voltou'); await sleep(900);
  const back = await rms(A);
  assert.ok(quiet.total < 0.003 && back.total > 0.0008, `pausado ${quiet.total.toFixed(4)} / voltou ${back.total.toFixed(4)}`);
});
await t('ÁUDIO REAL: som de uma vez toca e termina sozinho (1 s) em todos os lados', async () => {
  await hostDo(() => App.spatial.stopToken('tMon'));
  await until(async () => (await A.evaluate(() => App.spatial.client.size)) === 0, 4000, 'limpou');
  await hostDo(() => { App.state.scene().tokens.find(z => z.id === 'tOgre').x = 580; App.state.broadcastToken(App.state.scene().tokens.find(z => z.id === 'tOgre')); App.spatial.play(App.state.scene().tokens.find(z => z.id === 'tOgre'), 1); });
  await until(async () => (await A.evaluate(() => App.spatial.client.size)) === 1, 5000, 'tocou'); const t0 = Date.now();
  await until(async () => (await A.evaluate(() => App.spatial.client.size)) === 0, 4000, 'terminou');
  const dur = Date.now() - t0; assert.ok(dur < 2500, 'demorou ' + dur);
  await until(async () => (await hostDo(() => App.spatial.active.size)) === 0, 3000, 'saiu da lista do mestre');
});

// ---------- sincronização ----------
await t('relógio da sessão: mestre inicia, os dois jogadores acompanham (<1,5 s de diferença)', async () => {
  await hostDo(() => App.clock.start()); await sleep(2600);
  const texts = [await hostDo(() => App.clock.display()), await A.evaluate(() => App.clock.display()), await B.evaluate(() => App.clock.display())];
  const sec = (x) => { const m = x.match(/(\d+):(\d+)/); return +m[1] * 60 + +m[2]; };
  assert.ok(Math.abs(sec(texts[0]) - sec(texts[1])) <= 1 && Math.abs(sec(texts[0]) - sec(texts[2])) <= 1, JSON.stringify(texts));
  assert.ok(sec(texts[0]) >= 2, 'relógio avançou: ' + texts);
});
await t('batimento: RTT real medido em localhost (<100 ms) e relógio compensado', async () => {
  await A.evaluate(() => App.session.heartbeat()); await sleep(400);
  const c = await A.evaluate(() => ({ rtt: App.clock._rtt, off: App.clock._offset }));
  assert.ok(c.rtt != null && c.rtt < 100 && Math.abs(c.off) < 80, JSON.stringify(c));
});
await t('movimento do mestre chega aos jogadores em < 300 ms (média de 10)', async () => {
  const lat = [];
  for (let i = 0; i < 10; i++) {
    const x = 600 + i * 7, t0 = Date.now();
    await hostDo((x) => { const o = App.state.scene().tokens.find(z => z.id === 'tOgre'); o.x = x; App.state.broadcastToken(o); }, x);
    await until(async () => (await A.evaluate((x) => App.state.view.tokens.get('tOgre')?.x === x, x)), 3000, 'chegou ' + i); lat.push(Date.now() - t0);
  }
  const avg = lat.reduce((a, b) => a + b, 0) / lat.length; assert.ok(avg < 300, 'média ' + avg.toFixed(0) + ' ms: ' + lat);
});
await t('sem erros nas páginas durante todo o teste', async () => { assert.deepEqual(errs.filter(e => !/favicon|manifest/.test(e)), []); });

console.log(`\n${ok} ok, ${fail} falhas`);
await browser.close(); server.close(); process.exit(fail ? 1 : 0);
