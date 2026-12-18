// Testes rápidos (Node, sem navegador) de: tocha (luz na névoa), emissor de som automático e dados alto/baixo,
// além de compatibilidade com campanhas .vtt.zip antigas.   node tests/torch-emissor-dados.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
globalThis.document = { createElement() { return {}; }, addEventListener() {} };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
globalThis.matchMedia = () => ({ matches: false });

const { App } = await import('../js/util.js');
const { Walls } = await import('../js/walls.js');
const { Spatial } = await import('../js/spatial.js');
const { Fog } = await import('../js/fog.js');
const { State, newCampaign } = await import('../js/state.js');
const { newToken, newTorch } = await import('../js/tokens.js');
const { rollStats, parseExpr, rollAst } = await import('../js/dice.js');

let ok = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { console.error('FALHOU', name, '\n', e.stack); process.exitCode = 1; } };
const wall = (a, b, kind = 'wall') => ({ id: 'w' + Math.random(), kind, pts: [a, b], segs: [{ a, b }], state: 'closed' });

// ---------------- dados: alto / baixo ----------------
await t('rollStats: maior e menor entre os dados que contam', () => {
  const st = rollStats({ detail: [{ kind: 'dice', rolls: [{ v: 3, kept: true }, { v: 8, kept: true }] }, { kind: 'num', value: 2 }] });
  assert.deepEqual([st.hi, st.lo, st.n], [8, 3, 2]);
});
await t('rollStats: dado descartado (kh/dl) não conta', () => {
  const st = rollStats({ detail: [{ kind: 'dice', rolls: [{ v: 2, kept: false }, { v: 5, kept: true }, { v: 6, kept: true }] }] });
  assert.deepEqual([st.hi, st.lo], [6, 5]);
});
await t('rollStats: sem dados (só número) → null; rolagem real d8+d6 dá 2 dados e alto>=baixo', () => {
  assert.equal(rollStats({ detail: [{ kind: 'num', value: 3 }] }), null);
  for (let i = 0; i < 200; i++) {
    const r = rollAst(parseExpr('d8+d6 Acrobacia')); const st = rollStats({ detail: r.parts });
    assert.equal(st.n, 2); assert.ok(st.hi >= st.lo); assert.equal(r.total, st.hi + st.lo);
  }
});

// ---------------- tocha: luz na névoa ----------------
const mkScene = (walls = [], tokens = []) => ({ grid: { size: 100 }, mapW: 2000, mapH: 2000, walls, tokens, fog: { mode: 'auto', scope: 'shared' } });
App.walls = new Walls();
let scene = mkScene();
App.state = { isHost: true, scene: () => scene, participants: new Map() };
const torchTok = (x, y, torch = {}) => { const tk = newToken(x, y, { type: 'torch', name: 'Tocha', size: 0.5, torch }); return tk; };

await t('tocha acesa gera luz (polígono de luz plena e de penumbra) e ilumina pontos dentro do raio', () => {
  scene = mkScene([], [torchTok(1000, 1000, { radius: 4, dim: 2 })]);
  const fog = new Fog(); fog.computeVis(true);
  assert.equal(fog.lights.length, 1);
  const L = fog.lights[0];
  assert.equal(L.R, 400); assert.equal(L.D, 200); assert.ok(L.poly.length > 20 && L.dpoly.length > 20);
  assert.ok(fog.pointVisible({ role: 'player', playerId: 'p1' }, 1200, 1000), 'dentro da luz plena');
  assert.ok(fog.pointVisible({ role: 'player', playerId: 'p1' }, 1500, 1000), 'dentro da penumbra');
  assert.ok(!fog.pointVisible({ role: 'player', playerId: 'p1' }, 1700, 1000), 'fora do alcance');
});
await t('tocha apagada não ilumina', () => {
  scene = mkScene([], [torchTok(1000, 1000, { on: false })]);
  const fog = new Fog(); fog.computeVis(true);
  assert.equal(fog.lights.length, 0);
  assert.ok(!fog.pointVisible({ role: 'player', playerId: 'p1' }, 1100, 1000));
});
await t('parede bloqueia a luz da tocha', () => {
  scene = mkScene([wall({ x: 1200, y: 600 }, { x: 1200, y: 1400 })], [torchTok(1000, 1000, { radius: 5, dim: 0 })]);
  const fog = new Fog(); fog.computeVis(true);
  const p = { role: 'player', playerId: 'p1' };
  assert.ok(fog.pointVisible(p, 1150, 1000), 'antes da parede');
  assert.ok(!fog.pointVisible(p, 1350, 1000), 'depois da parede');
});
await t('a luz vale para todos (escopo individual): cada jogador a recebe no payload', () => {
  scene = mkScene([], [torchTok(800, 800)]);
  scene.fog.scope = 'individual';
  App.state.participants = new Map([['c1', { role: 'player', playerId: 'p1' }], ['c2', { role: 'player', playerId: 'p2' }]]);
  App.state.nextSeq = () => 1;
  const fog = new Fog(); fog.ready = true; fog.maskW = 10; fog.maskH = 10; fog.revealedCanvas = {}; // evita criar canvas no Node
  fog.ensureCanvases = () => {};
  for (const pid of ['p1', 'p2']) {
    const pl = fog.fogPayload({ role: 'player', playerId: pid });
    assert.equal(pl.lights.length, 1); assert.ok(pl.lights[0].poly.length > 20);
    assert.deepEqual(JSON.parse(JSON.stringify(pl)).lights[0].poly.length, pl.lights[0].poly.length, 'sobrevive à serialização');
    assert.ok(Math.abs(pl.lights[0].i - 1) < 1e-9);
  }
  App.state.participants = new Map();
});
await t('intensidade e oscilação ficam dentro dos limites (10–100% / 0–100%)', () => {
  assert.equal(newTorch({ intensity: 5 }).intensity, 1);
  assert.equal(newTorch({ intensity: 0 }).intensity, 0.1);     // piso de 10%: nunca fica totalmente apagada por intensidade
  assert.equal(newTorch({ intensity: 0.02 }).intensity, 0.1);
  assert.equal(newTorch({ flicker: 0 }).flicker, 0);
  assert.equal(newTorch({ flicker: 7 }).flicker, 1);
});
await t('tocha oculta continua iluminando (luz não depende de o token estar visível)', () => {
  const tk = torchTok(1000, 1000); tk.visibility = 'hidden';
  scene = mkScene([], [tk]);
  const fog = new Fog(); fog.computeVis(true);
  assert.equal(fog.lights.length, 1);
});

// ---------------- compatibilidade com campanhas antigas ----------------
await t('campanha antiga (.vtt.zip de exemplo) abre sem tochas e sem erro; tokens de som ficam intactos', async () => {
  const require = createRequire(import.meta.url);
  const JSZip = require('../vendor/jszip.min.js');
  const zip = await JSZip.loadAsync(readFileSync(new URL('../exemplos/mesa-de-teste.vtt.zip', import.meta.url)));
  const camp = JSON.parse(await zip.file(/campaign\.json$/)[0].async('string'));
  const before = JSON.stringify(camp.scenes.map(s => s.tokens.map(t => [t.id, t.type, t.sounds?.length])));
  const st = new State(true);
  await st.initHost(camp);
  assert.equal(JSON.stringify(st.campaign.scenes.map(s => s.tokens.map(t => [t.id, t.type, t.sounds?.length]))), before);
  assert.ok(st.campaign.scenes.every(s => s.tokens.every(t => t.type !== 'torch')));
  // a névoa dessas cenas calcula normalmente, sem luzes
  App.state = { isHost: true, scene: () => st.campaign.scenes[0], participants: new Map() };
  const fog = new Fog(); fog.computeVis(true); assert.equal(fog.lights.length, 0);
});
await t('token torch sem parâmetros (arquivo de outra versão) ganha os padrões ao carregar', async () => {
  const camp = newCampaign(); camp.scenes[0].tokens = [{ id: 'x', type: 'torch', name: 'T', x: 1, y: 1, size: 1 }];
  const st = new State(true); await st.initHost(camp);
  assert.deepEqual(st.campaign.scenes[0].tokens[0].torch, newTorch());
});
await t('export → import mantém tocha e sons automáticos (JSON puro)', () => {
  const tk = newToken(5, 5, { type: 'torch', torch: { radius: 6, intensity: 0.4, flicker: 0.2, color: '#ffaa00' }, emitOn: false });
  const back = JSON.parse(JSON.stringify(tk));
  assert.deepEqual(back.torch, { on: true, radius: 6, dim: 3, intensity: 0.4, flicker: 0.2, color: '#ffaa00' });
  assert.equal(back.emitOn, false);
});

// ---------------- emissor de som automático ----------------
const sent = [];
App.net = { send: (...a) => sent.push(a), broadcast() {} };
App.audio = { ensureCtx: async () => { throw new Error('sem áudio no Node'); } }; // o áudio local do mestre é opcional: erro engolido
App.assets = { sendAsset() {} };
const emitter = (sounds, extra = {}) => newToken(300, 300, { type: 'source', name: 'Emissor', sounds, ...extra });
const snd = (extra = {}) => ({ name: 'vento', hash: 'h1', volume: 1, range: 12, loop: true, auto: true, spatial: true, throughWalls: false, ...extra });
const mkHost = (tokens) => {
  scene = mkScene([], tokens);
  App.state = { isHost: true, scene: () => scene, participants: new Map(), ownsToken: () => false, part: () => null };
  const sp = new Spatial(true);
  for (let i = 1; i < 10000; i++) clearInterval(i);
  App.spatial = sp;
  return sp;
};

await t('emissor com som automático em loop começa sozinho e é constante', () => {
  const sp = mkHost([emitter([snd()])]);
  sp.autoSync();
  assert.equal(sp.active.size, 1);
  const inst = [...sp.active.values()][0];
  assert.equal(inst.loop, true); assert.ok(inst.autoKey);
  sp.autoSync(); sp.autoSync(); assert.equal(sp.active.size, 1, 'não duplica');
  sp.stopAll();
});
await t('desligar o emissor para o som; ligar de novo recomeça', () => {
  const tk = emitter([snd()]); const sp = mkHost([tk]);
  sp.autoSync(); assert.equal(sp.active.size, 1);
  tk.emitOn = false; sp.autoSync(); assert.equal(sp.active.size, 0);
  delete tk.emitOn; sp.autoSync(); assert.equal(sp.active.size, 1);
  sp.stopAll();
});
await t('parar à mão um som automático o mantém parado até desligar/ligar o emissor', () => {
  const tk = emitter([snd()]); const sp = mkHost([tk]);
  sp.autoSync(); sp.stopSlot(tk.id, 0);
  assert.equal(sp.active.size, 0);
  sp.autoSync(); assert.equal(sp.active.size, 0, 'não ressuscita sozinho');
  tk.emitOn = false; sp.autoSync(); delete tk.emitOn; sp.autoSync();
  assert.equal(sp.active.size, 1); sp.stopAll();
});
await t('som automático sem loop e sem repetição toca uma vez e não recomeça', () => {
  const tk = emitter([snd({ loop: false })]); const sp = mkHost([tk]);
  sp.autoSync(); const inst = [...sp.active.values()][0]; assert.ok(inst);
  sp.stop(inst.id, 'end'); // terminou sozinho
  sp.autoSync(); assert.equal(sp.active.size, 0);
});
await t('som automático com repetição agenda a próxima rodada dentro do intervalo sorteado', async () => {
  const tk = emitter([snd({ loop: false, repeat: { min: 0.05, max: 0.1 } })]); const sp = mkHost([tk]);
  sp.autoSync(); const inst = [...sp.active.values()][0];
  sp.stop(inst.id, 'end');
  assert.equal(sp.active.size, 0); assert.equal(sp._autoTimers.size, 1);
  await new Promise(r => setTimeout(r, 250));
  assert.equal(sp.active.size, 1, 'tocou de novo sozinho');
  sp.stopAll(); for (const tm of sp._autoTimers.values()) clearTimeout(tm.h);
});
await t('editar volume/alcance de um som automático vale ao vivo (sem reiniciar); trocar loop/arquivo reinicia; apagar o token para', () => {
  const tk = emitter([snd()]); const sp = mkHost([tk]);
  sp.autoSync(); const id1 = [...sp.active.keys()][0];
  tk.sounds[0].volume = 0.5; tk.sounds[0].range = 20; sp.autoSync();
  assert.equal(sp.active.size, 1); assert.equal([...sp.active.keys()][0], id1, 'mesma instância');
  assert.equal(sp.active.get(id1).vol, 0.5); assert.equal(sp.active.get(id1).range, 20);
  tk.sounds[0].loop = false; sp.autoSync(); assert.notEqual([...sp.active.keys()][0], id1, 'loop mudou: recria');
  scene.tokens = []; sp.autoSync(); assert.equal(sp.active.size, 0);
});
await t('som sem "automático" não toca sozinho (tokens antigos continuam manuais)', () => {
  const sp = mkHost([emitter([snd({ auto: false })])]);
  sp.autoSync(); assert.equal(sp.active.size, 0);
});
await t('trocar de cena limpa temporizadores e o "já tocou"', () => {
  const tk = emitter([snd({ loop: false })]); const sp = mkHost([tk]);
  sp.autoSync(); sp.stop([...sp.active.keys()][0], 'end'); assert.equal(sp._autoDone.size, 1);
  sp.onSceneChange(); assert.equal(sp._autoDone.size, 0);
  sp.autoSync(); assert.equal(sp.active.size, 1); sp.stopAll();
});
await t('emissor nunca chega ao jogador (token invisível) e a luz da tocha não depende dele', () => {
  const tk = emitter([snd()]);
  const st = new State(true); st.campaign = newCampaign(); st.campaign.scenes[0].tokens = [tk]; st.campaign.activeSceneId = st.campaign.scenes[0].id;
  App.fog = { ready: false };
  assert.equal(st.canSeeToken({ role: 'player' }, tk), false);
});

// ---------------- QoL do áudio ----------------
const { AudioEngine: Audio } = await import('../js/audio.js');
await t('volume do som e volume geral valem para quem ouve pela rede (antes só o monitor do mestre era afetado)', () => {
  const tk = emitter([snd()]); const sp = mkHost([tk]);
  const sc = scene, L = { x: 400, y: 300 };
  const mk = (vol) => ({ tokenId: tk.id, pos: { x: tk.x, y: tk.y }, range: 12, vol, loop: true, throughWalls: false, spatial: true });
  const full = sp._computeFrom(sc, L, mk(1)).vol, half = sp._computeFrom(sc, L, mk(0.5)).vol;
  assert.ok(full > 0.5 && full < 1); assert.ok(Math.abs(half - full * 0.5) < 1e-6, `${half} ≈ ${full / 2}`);
  sp.master = 0.5; assert.ok(Math.abs(sp._computeFrom(sc, L, mk(1)).vol - full * 0.5) < 1e-6);
  sp.master = 0; assert.equal(sp._computeFrom(sc, L, mk(1)).audible, false);
});
await t('setSoundVol muda a instância tocando e o token; setMaster persiste na campanha', () => {
  const tk = emitter([snd()]); const sp = mkHost([tk]);
  App.state.campaign = { settings: {} }; App.state.markDirty = () => {};
  sp.autoSync(); const inst = [...sp.active.values()][0];
  sp.setSoundVol(tk, 0, 0.3); assert.equal(inst.vol, 0.3); assert.equal(tk.sounds[0].volume, 0.3);
  sp.setSoundVol(tk, 0, 9); assert.equal(tk.sounds[0].volume, 1.4, 'limite de 140%');
  sp.setMaster(0.6); assert.equal(App.state.campaign.settings.tokenSoundVol, 0.6);
  sp.setMaster(7); assert.equal(sp.master, 1);
  sp.stopAll();
});
await t('silenciar tudo: o som segue ativo (só mudo para os jogadores) e volta ao desligar; intervalo e silêncio se combinam', () => {
  const tk = emitter([snd()]); const sp = mkHost([tk]);
  sp.autoSync(); sp.setSilenced(true);
  assert.equal(sp._paused, true); assert.equal(sp.active.size, 1);
  sp.setPaused(true); sp.setSilenced(false); assert.equal(sp._paused, true, 'intervalo ainda pausa');
  sp.setPaused(false); assert.equal(sp._paused, false);
  sp.stopAll();
});
if (Audio) {
  const mkA = () => { const a = Object.create(Audio.prototype); a.tracks = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }, { id: 'c', name: 'C' }]; a.sfx = [{ id: 's1', name: 'x' }]; a.current = 1; a._persistAudio = () => {}; return a; };
  await t('reordenar faixas: a que está tocando continua marcada; limites respeitados', () => {
    const a = mkA();
    assert.equal(a.moveTrack(1, -1), true); assert.deepEqual(a.tracks.map(x => x.id), ['b', 'a', 'c']); assert.equal(a.current, 0);
    assert.equal(a.moveTrack(0, -1), false); assert.equal(a.moveTrack(2, 1), false);
    a.moveTrack(1, 1); assert.deepEqual(a.tracks.map(x => x.id), ['b', 'c', 'a']); assert.equal(a.current, 0);
    a.current = 2; a.moveTrack(1, 1); assert.equal(a.current, 1, 'faixa trocada com a tocando acompanha');
  });
  await t('volume por efeito: limites 10–140% e persistência no registro', () => {
    const a = mkA(); let saved = 0; a._persistAudio = () => saved++;
    a.setSfxVol('s1', 0.01); assert.equal(a.sfx[0].vol, 0.1);
    a.setSfxVol('s1', 5); assert.equal(a.sfx[0].vol, 1.4); assert.equal(saved, 2);
  });
}

console.log(`\n${ok} testes ok`);
process.exit(process.exitCode || 0); // temporizadores do Spatial/autosave não seguram o processo
