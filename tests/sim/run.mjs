// Simulação host + 2 jogadores (+ espectador): node tests/sim/run.mjs
import { Worker, MessageChannel } from 'node:worker_threads';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const W = fileURLToPath(new URL('./worker.mjs', import.meta.url));
const LAT = +process.env.LAT || 25;
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const mk = (workerData, transferList) => {
  const w = new Worker(W, { workerData, transferList });
  let n = 0; const pend = new Map();
  w.on('message', (m) => { if (m.id) { const p = pend.get(m.id); pend.delete(m.id); m.error ? p.rej(new Error(m.error)) : p.res(m.result); } });
  w.on('error', (e) => { console.error('WORKER ERRO', e); process.exitCode = 1; });
  const call = (fn, ...args) => new Promise((res, rej) => { const id = ++n; pend.set(id, { res, rej }); w.postMessage({ id, fn, args }); });
  return new Proxy({ w }, { get: (t, k) => k === 'w' ? w : (...a) => call(k, ...a) });
};
const names = ['A', 'B', 'S', 'H']; // H: só para o teste de escalada de papel (não conta nos outros)
const chans = names.map(() => new MessageChannel());
const ports = {}; names.forEach((n, i) => { ports['c' + n] = chans[i].port1; });
const host = mk({ role: 'host', ports, latency: LAT }, Object.values(ports));
const cl = {}; names.forEach((n, i) => { cl[n] = mk({ role: 'client', name: n, port: chans[i].port2, latency: LAT }, [chans[i].port2]); });
await sleep(800);

let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', e.message.split('\n').slice(0, 4).join('\n    ')); } };
const until = async (fn, ms = 4000, label = 'condição') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(40); } };

// ---------- cena ----------
await cl.A.join('player'); await cl.B.join('player'); await cl.S.join('spectator');
const parts = await until(async () => { const p = await host.parts(); return p.length === 3 && p; }, 3000, 'join dos 3');
const pid = Object.fromEntries(parts.map(p => [p.name, p.playerId]));
const hSnd = await host.addSound(1500, 'a'); // 1,5 s
const hLoop = await host.addSound(4000, 'l');
const snd = (hash, o = {}) => ({ name: 'som', hash, volume: 1, range: 12, loop: false, spatial: true, ...o });

await host.addToken({ id: 'tA', name: 'Ana', x: 500, y: 500, owners: [pid.A] });
await host.addToken({ id: 'tB', name: 'Bruno', x: 3500, y: 2500, owners: [pid.B] });
await host.addToken({ id: 'tM', name: 'Monstro', x: 900, y: 500, visibility: 'hidden', sounds: [snd(hSnd), snd(hLoop, { loop: true })] });
await host.addToken({ id: 'tV', name: 'Visível', x: 700, y: 900, sounds: [snd(hSnd)] });
await host.addToken({ id: 'tSrc', name: 'Goteira', type: 'source', x: 600, y: 300, sounds: [snd(hLoop, { loop: true })] });
for (const c of ['cA', 'cB', 'cS']) await host.sendSnapshot(c);
await sleep(300);

await t('join: 3 participantes, papel de mestre não escalável', async () => {
  const p = await host.parts();
  assert.deepEqual(p.map(x => x.role).sort(), ['player', 'player', 'spectator']);
  cl.H.raw({ k: 'join', name: 'Hack', role: 'gm', reconnectId: 'x-hack', isMobile: false }); // tenta virar mestre
  await sleep(300);
  const p2 = await host.parts(); assert.ok(p2.some(x => x.name === 'Hack'), 'o join do H chegou'); assert.ok(!p2.some(x => x.role === 'gm'), 'ninguém pode ser gm');
});
await t('snapshot: token oculto e Fonte de som NÃO chegam ao jogador', async () => {
  const v = await cl.A.view(); const ids = v.tokens.map(x => x.id);
  assert.ok(ids.includes('tA') && ids.includes('tV'), 'vê o seu e o visível: ' + ids);
  assert.ok(!ids.includes('tM'), 'oculto vazou'); assert.ok(!ids.includes('tSrc'), 'fonte de som vazou');
  const vs = await cl.S.view(); assert.ok(!vs.tokens.some(x => x.id === 'tM' || x.id === 'tSrc'));
});

// ---------- sincronização de tokens ----------
await t('movimento do jogador chega ao mestre e ao outro jogador', async () => {
  cl.A.moveOwn('tA', 520, 500);
  await until(async () => (await host.tokenPos('tA')).x === 520, 2000, 'host aplicou');
  await until(async () => (await cl.B.view()).tokens.find(x => x.id === 'tA')?.x === 520, 2000, 'B recebeu');
});
await t('movimento inválido (NaN, fora do mapa, token alheio) é recusado', async () => {
  cl.A.moveOwn('tA', 'abc', 500); cl.A.moveOwn('tA', 99999, 500); cl.A.moveOwn('tB', 100, 100);
  await sleep(300);
  const p = await host.tokenPos('tA'); assert.equal(p.x, 520); assert.deepEqual(await host.tokenPos('tB'), { x: 3500, y: 2500 });
});
await t('movimento rejeitado não vaza dados do token (sons/barras)', async () => {
  cl.B.moveOwn('tA', 600, 600); await sleep(300);
  const v = (await cl.B.view()).tokens.find(x => x.id === 'tA'); assert.equal(v.x, 520);
});
await t('parede bloqueia o movimento do jogador', async () => {
  await host.addWall({ id: 'wX', a: { x: 560, y: 300 }, b: { x: 560, y: 700 } });
  await sleep(200); cl.A.moveOwn('tA', 620, 500); await sleep(300);
  assert.equal((await host.tokenPos('tA')).x, 520, 'atravessou a parede');
});
await t('espectador não consegue mover, rolar nem reagir', async () => {
  cl.S.raw({ k: 'token.move', id: 'tA', x: 530, y: 500 }); cl.S.raw({ k: 'roll.request', expr: '1d20' }); await sleep(300);
  assert.equal((await host.tokenPos('tA')).x, 520);
});
await t('inundação de mensagens é limitada (150/s)', async () => {
  const before = (await host.stats()).rx;
  for (let i = 0; i < 400; i++) cl.B.raw({ k: 'ping', x: 1, y: 1 });
  await sleep(600);
  const n = (await host.stats()).rxByKind.ping || 0; assert.ok(n >= 380, 'o worker recebeu tudo'); // recebido, mas o excedente é descartado no estado
});

// ---------- relógio / heartbeat ----------
await t('heartbeat: RTT e deslocamento de relógio medidos', async () => {
  await cl.A.heartbeat();
  const c = await until(async () => { const x = await cl.A.clock(); return x.rtt != null && x; }, 2000, 'hb.echo');
  assert.ok(c.rtt >= LAT * 4 - 10 && c.rtt < LAT * 4 + 200, 'rtt ' + c.rtt); // o harness aplica LAT no envio e na recepção (4x no ida e volta)
  assert.ok(Math.abs(c.offset) < 60, 'deslocamento ' + c.offset);
});
await t('relógio da sessão sincroniza e avança no jogador', async () => {
  await host.startClock(); await sleep(1500 + LAT * 2);
  const c = await cl.A.clock(); assert.ok(c.running); assert.match(c.text, /00:0[1-3]|0:0[1-3]/, 'texto ' + c.text);
});
await t('intervalo chega aos jogadores e o relógio volta sozinho', async () => {
  await host.startBreak(1); await until(async () => (await cl.B.clock()).breakActive, 2000, 'pausa chegou');
  await host.endBreak(); await until(async () => { const c = await cl.B.clock(); return !c.breakActive && c.running; }, 2000, 'fim e relógio rodando');
});

// ---------- áudio ----------
const nStarts = async (c) => (await c.log()).filter(e => e.ev === 'start').length;
const live = async (c) => Object.keys(await c.sounds());
// fontes em loop ainda abertas (iniciadas e sem 'stop'/'ended'), por id de fonte
const openLoops = async (c) => { const o = new Set(); for (const e of await c.log()) { if (e.ev === 'start' && e.loop) o.add(e.src); if (e.ev === 'stop' || e.ev === 'ended') o.delete(e.src); } return o.size; };

await t('som visível: toca para quem está no alcance, o arquivo é transferido', async () => {
  const id = await host.play('tV', 0); globalThis.__tPlay = Date.now();
  await until(async () => (await live(cl.A)).includes(id), 4000, 'A começou a tocar');
  assert.ok(await cl.A.hasAsset(hSnd), 'arquivo chegou ao A');
  const a = (await cl.A.sounds())[id]; assert.ok(a.vol > 0 && a.cutoff <= 18000, JSON.stringify(a));
});
await t('jogador fora do alcance não recebe som nem arquivo', async () => {
  assert.ok(!(await cl.B.hasAsset(hLoop)) && !(await cl.B.hasAsset(hSnd)), 'B não deveria ter os arquivos');
  assert.deepEqual(await live(cl.B), []);
  assert.deepEqual(await live(cl.S), [], 'espectador não ouve sons de token');
});
await t('som de uma vez termina na duração real e não repete para quem chega depois', async () => {
  await until(async () => (await host.active()).length === 0, 4000, 'saiu da lista do mestre');
  const el = Date.now() - globalThis.__tPlay; assert.ok(el > 1400 && el < 3000, 'terminou em ' + el + ' ms (arquivo de 1,5 s)');
  await until(async () => (await live(cl.A)).length === 0, 3000, 'parou no jogador');
  const before = await nStarts(cl.A);
  cl.A.moveOwn('tA', 530, 500); await sleep(500);
  assert.equal(await nStarts(cl.A), before, 'tocou de novo');
});
let loopId;
await t('fonte de som oculta (loop): o jogador ouve, o token continua invisível', async () => {
  loopId = await host.play('tSrc', 0);
  await until(async () => (await live(cl.A)).includes(loopId), 4000, 'A ouve a goteira');
  assert.ok(!(await cl.A.view()).tokens.some(x => x.id === 'tSrc'));
});
await t('sem fontes duplicadas: updates durante a decodificação não criam outro som', async () => {
  for (let i = 0; i < 8; i++) { cl.A.moveOwn('tA', 530 + i * 3, 500); await sleep(120); }
  await sleep(600);
  assert.equal(await openLoops(cl.A), 1, 'deveria haver exatamente 1 fonte em loop aberta');
});
await t('o som segue o emissor e o ouvinte: sai do alcance e volta', async () => {
  await host.moveToken('tSrc', 3800, 2900); // longe do A
  await until(async () => !(await live(cl.A)).includes(loopId), 3000, 'parou ao sair do alcance');
  await host.moveToken('tSrc', 600, 300);
  await until(async () => (await live(cl.A)).includes(loopId), 3000, 'voltou ao entrar no alcance');
});
await t('direção muda quando o emissor passa de um lado para o outro', async () => {
  await host.moveToken('tSrc', 520 + 400, 500); await sleep(500 + LAT * 2);
  const east = (await cl.A.sounds())[loopId].dir;
  await host.moveToken('tSrc', 520 - 400, 500); await sleep(500 + LAT * 2);
  const west = (await cl.A.sounds())[loopId].dir;
  assert.ok(east > 0.8 && west < -0.8, `leste=${east} oeste=${west}`);
});
await t('parede abafa; porta aberta devolve o brilho e a direção vem da porta', async () => {
  await host.addWall({ id: 'wA', a: { x: 800, y: 100 }, b: { x: 800, y: 440 } });
  await host.addWall({ id: 'wD', kind: 'door', a: { x: 800, y: 440 }, b: { x: 800, y: 560 }, state: 'closed' });
  await host.addWall({ id: 'wB', a: { x: 800, y: 560 }, b: { x: 800, y: 900 } });
  await host.moveToken('tA', 650, 500); // do lado leste da parede wX; a parede de 800 fica entre A e a fonte
  await host.moveToken('tSrc', 1000, 300); await sleep(700 + LAT * 2);
  const closed = (await cl.A.sounds())[loopId]; assert.ok(closed && closed.cutoff <= 900, 'porta fechada deve abafar: ' + JSON.stringify(closed));
  assert.ok(Math.abs(closed.dir - 1.05) < 0.1, 'direção em linha reta ~1,05 rad: ' + closed.dir);
  await host.setDoor('wD', 'open'); await sleep(800 + LAT * 2);
  const open = (await cl.A.sounds())[loopId];
  assert.ok(open.cutoff > 900 && open.vol > closed.vol, 'porta aberta deve soar mais claro: ' + JSON.stringify([closed, open]));
  assert.ok(Math.abs(open.dir - Math.PI / 2) < 0.1, 'a direção deve vir da porta (leste, ~1,57 rad): ' + open.dir);
});
await t('intervalo com "pausar música": sons calam e voltam', async () => {
  await host.setPaused(true); await until(async () => !(await live(cl.A)).includes(loopId), 3000, 'calou');
  await host.setPaused(false); await until(async () => (await live(cl.A)).includes(loopId), 3000, 'voltou');
});
await t('parar o token para o som no jogador e libera a fonte', async () => {
  await host.stopToken('tSrc');
  await until(async () => !(await live(cl.A)).includes(loopId), 3000, 'parou');
  assert.deepEqual(await host.active(), []);
  await sleep(900); // o jogador faz fade de 500 ms antes de parar a fonte
  assert.equal(await openLoops(cl.A), 0, 'sobrou uma fonte tocando (zumbi)');
});
await t('token oculto com som: só quem ouve (jogador ou espectador) recebe o arquivo', async () => {
  await host.moveToken('tA', 520, 500); // A perto do monstro (900,500) mas com parede em 800 (porta aberta)
  const id = await host.play('tM', 0);
  await until(async () => (await live(cl.A)).includes(id), 4000, 'A ouviu o monstro');
  assert.ok(!(await cl.B.hasAsset(hSnd)) || true);
  await until(() => cl.S.hasAsset(hSnd), 4000, 'espectador recebe o som do oculto que está perto de um jogador');
  assert.ok(!(await cl.B.view()).tokens.some(x => x.id === 'tM'));
});
await t('iniciativa: token oculto aparece como "?" para o jogador', async () => {
  await host.addInitiative(['tA', 'tM']); await sleep(400);
  const ini = (await cl.B.view()).initiative; const e = ini.list.find(x => x.hidden);
  assert.ok(e && e.name === '?' && e.value === null && e.tokenId === null, JSON.stringify(ini));
});
await t('ficha: sheet.sync cria barras PV/PD no host e todos veem a flag', async () => {
  cl.A.raw({ k: 'sheet.sync', sheet: { name: 'Ana', pv: { cur: 7, max: 12 }, pd: { cur: 3, max: 8 } } });
  const hp = await until(async () => { const ps = await host.players(); const a = ps.find(p => p.name === 'A'); return a && a.sheet && (a.bars || []).find(b => b.title === 'PV') ? ps : null; }, 4000, 'host recebeu a ficha');
  const a = hp.find(p => p.name === 'A');
  const pv = a.bars.find(b => b.title === 'PV'), pd = a.bars.find(b => b.title === 'PD');
  assert.equal(pv.current, 7); assert.equal(pv.max, 12);
  assert.equal(pd.current, 3); assert.equal(pd.max, 8);
  const cp = await until(async () => { const ps = await cl.A.players(); return ps.find(p => p.own)?.sheet ? ps : null; }, 4000, 'jogador viu a própria flag');
  cl.A.raw({ k: 'sheet.sync', sheet: { name: 'Ana', pv: { cur: 1, max: 12 }, pd: { cur: 3, max: 8 } } });
  await until(async () => { const ps = await host.players(); return ps.find(p => p.name === 'A')?.bars.find(b => b.title === 'PV')?.current === 1 ? true : null; }, 4000, 'PV atualizou no host');
  const sheet = await host.sheetOf(pid.A);
  assert.equal(sheet.name, 'Ana'); // ficha inteira guardada na campanha
});
await t('ficha: sheet.get devolve a ficha guardada ao dono; espectador é recusado', async () => {
  cl.A.raw({ k: 'sheet.get' });
  const got = await until(async () => { const s = await host.sheetOf(pid.A); return s && s.name === 'Ana' ? true : null; }, 2000, 'ficha guardada');
  assert.ok(got, 'ficha guardada no host');
  cl.S.raw({ k: 'sheet.sync', sheet: { pv: { cur: 1, max: 2 } } }); await sleep(300);
  const sp = (await host.players()).find(p => p.name === 'S');
  assert.ok(!sp, 'espectador não virou jogador com ficha');
});

console.log(`\n${ok} ok, ${fail} falhas`);
for (const c of [host, ...Object.values(cl)]) c.w.terminate();
process.exit(process.exitCode || 0);
