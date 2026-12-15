// Testes rápidos em Node (sem navegador): node tests/run.mjs
import assert from 'node:assert/strict';
globalThis.document = { createElement() { return {}; }, addEventListener() {} };
globalThis.window = globalThis;
// localStorage em memória + ouvintes de 'storage' (exercita o transporte reserva do rbus)
const _store = {};
const _winListeners = {};
globalThis.addEventListener = (ev, fn) => { (_winListeners[ev] ||= []).push(fn); };
globalThis.localStorage = {
  getItem: (k) => (k in _store ? _store[k] : null),
  setItem(k, v) { _store[k] = String(v); for (const fn of (_winListeners.storage || [])) fn({ key: k, newValue: _store[k] }); },
  removeItem(k) { delete _store[k]; },
};
globalThis.matchMedia = () => ({ matches: false });

const { App } = await import('../js/util.js');
const { Walls } = await import('../js/walls.js');
const { Spatial } = await import('../js/spatial.js');
const { parseExpr, rollAst } = await import('../js/dice.js');
const { Fog } = await import('../js/fog.js');
const { State, safeInitiative, newCampaign, sanitizeSheet } = await import('../js/state.js');
const { detectGrid, snapValue, tokenSnapMode, snapToken, cellOf, cellCenter, resizeAround, normOff } = await import('../js/grid.js');
const { RBus } = await import('../js/rbus.js');
const { makeRemoteContext, applySnap, applyTick } = await import('../js/audio-remote.js');
const { AudioBridge } = await import('../js/audiobridge.js');
const { AudioEngine } = await import('../js/audio.js');

let ok = 0;
const t = (name, fn) => { try { fn(); ok++; console.log('ok  ', name); } catch (e) { console.error('FALHOU', name, '\n', e.message); process.exitCode = 1; } };

// ---------- dados ----------
t('2d20kl2 soma os dois dados', () => { const r = rollAst(parseExpr('2d20kl2')); assert.equal(r.parts[0].rolls.filter(x => x.kept).length, 2); });
t('4d6dh0 não descarta nada', () => { const r = rollAst(parseExpr('4d6dh0')); assert.equal(r.parts[0].rolls.filter(x => x.kept).length, 4); });
t('4d6kh3 mantém 3', () => { const r = rollAst(parseExpr('4d6kh3')); assert.equal(r.parts[0].rolls.filter(x => x.kept).length, 3); });
t('-1d4+5 aceita termo negativo no início', () => { const r = rollAst(parseExpr('-1d4+5')); assert.ok(r.total >= 1 && r.total <= 4); });
t('expressão inválida lança erro', () => assert.throws(() => parseExpr('xyz')));

// ---------- som espacial ----------
const cell = 100;
const mkScene = (walls = [], tokens = []) => ({ grid: { size: cell }, walls, tokens });
const wall = (kind, a, b, state = 'closed') => ({ id: 'w' + Math.random(), kind, pts: [a, b], segs: [{ a, b }], state });
App.walls = new Walls();
let scene = mkScene();
App.state = { isHost: true, scene: () => scene, participants: new Map(), ownsToken: () => true, part: () => null };
const sp = new Spatial(true);
for (let i = 1; i < 10000; i++) clearInterval(i); // evita manter o processo vivo
const listener = { id: 'L', x: 0, y: 0 };
const part = { listenerToken: 'L' };
scene.tokens = [listener];
const inst = (x, y, extra = {}) => ({ id: 'i', tokenId: 'E', hash: 'h', vol: 1, range: 12, loop: false, spatial: true, throughWalls: false, pos: { x, y }, ...extra });

t('perto e sem parede: audível e alto', () => { const r = sp.computeFor(part, inst(200, 0)); assert.ok(r.audible); assert.ok(r.vol > 0.5); });
t('fora do alcance: inaudível', () => { const r = sp.computeFor(part, inst(1500, 0)); assert.equal(r.audible, false); });
t('parede grossa abafa (volume e corte de agudos)', () => {
  const free = sp.computeFor(part, inst(400, 0));
  scene = mkScene([wall('wall', { x: 200, y: -300 }, { x: 200, y: 300 })], [listener]);
  const blocked = sp.computeFor(part, inst(400, 0));
  assert.ok(blocked.vol < free.vol * 0.2, 'volume deve cair');
  assert.ok(blocked.cutoff <= 900, 'corte deve ser <= 900 Hz');
});
t('porta aberta contorna: direção vem da porta', () => {
  const door = wall('door', { x: 200, y: 60 }, { x: 200, y: 140 }, 'open');
  const solid = wall('wall', { x: 200, y: -300 }, { x: 200, y: 60 });
  const solid2 = wall('wall', { x: 200, y: 140 }, { x: 200, y: 300 });
  scene = mkScene([door, solid, solid2], [listener]);
  const r = sp.computeFor(part, inst(400, 0));
  assert.ok(r.audible);
  assert.ok(r.cutoff > 900, 'porta aberta não abafa como parede');
  assert.ok(r.dir > 0.3, 'direção deve apontar para a porta (lado leste/sul), não reto');
});
t('através de paredes ignora o isolamento', () => {
  scene = mkScene([wall('wall', { x: 200, y: -300 }, { x: 200, y: 300 })], [listener]);
  const r = sp.computeFor(part, inst(400, 0, { throughWalls: true }));
  assert.ok(r.vol > 0.3);
});
t('o som segue o token emissor', () => {
  const em = { id: 'E', x: 300, y: 0 };
  scene = mkScene([], [listener, em]);
  const i = inst(1500, 0); // pos antiga, longe
  const r = sp.computeFor(part, i);
  assert.ok(r.audible, 'deve usar a posição atual do token');
});
t('sem ouvinte: nada é enviado', () => { scene = mkScene([], []); assert.equal(sp.computeFor({ listenerToken: 'X' }, inst(100, 0)), null); });

// ---------- névoa ----------
t('visão é cortada por uma parede', () => {
  const segs = [{ a: { x: 100, y: -500 }, b: { x: 100, y: 500 } }];
  const poly = Fog.visPolygon({ x: 0, y: 0 }, segs, 400);
  const east = poly.filter(p => p.x > 0 && Math.abs(p.y) < 300);
  assert.ok(east.length > 0 && east.every(p => p.x <= 100.5), 'nada além da parede');
  assert.ok(poly.some(p => p.x < -300), 'o lado oposto continua visível');
});

// ---------- iniciativa ----------
t('iniciativa não vaza nome, valor nem id de token oculto', () => {
  const sc = { tokens: [{ id: 'a', name: 'Orc', visibility: 'hidden' }, { id: 'b', name: 'Ana', visibility: 'visible' }] };
  const r = safeInitiative({ list: [{ tokenId: 'a', name: 'Orc', value: 15 }, { tokenId: 'b', name: 'Ana', value: 12 }], current: 0, round: 1 }, sc);
  assert.equal(r.list[0].name, '?'); assert.equal(r.list[0].value, null); assert.equal(r.list[0].tokenId, null);
  assert.equal(r.list[1].name, 'Ana'); assert.equal(r.list[1].value, 12);
});

// ---------- grade ----------
t('grade: detecção automática, encaixe por tamanho, células e redimensionar', () => {
// imagem sintética: ruído suave + linhas de grade a cada P px com deslocamento O
function synth(w,h,P,Ox,Oy,noise=18,lineVal=70) {
  const g=new Float32Array(w*h); let s=12345; const r=()=>((s=(s*1103515245+12345)&0x7fffffff)/0x7fffffff);
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    let v=140+noise*(r()-0.5)*2+ 20*Math.sin(x/37)+15*Math.cos(y/53);
    const dx=((x-Ox)%P+P)%P, dy=((y-Oy)%P+P)%P;
    if (dx<1.2||dx>P-0.2||dy<1.2||dy>P-0.2) v-=lineVal;
    g[y*w+x]=v;
  }
  return g;
}
for (const [P,Ox,Oy] of [[70,13,29],[100,0,0],[64,40,7],[120,55,90],[48,5,21]]) {
  const w=1400,h=1000; const d=detectGrid(w,h,synth(w,h,P,Ox,Oy));
  
  assert.ok(d && Math.abs(d.size-P)<0.8, 'tamanho');
  const dx=Math.min(Math.abs(d.offX-Ox%P), P-Math.abs(d.offX-Ox%P)), dy=Math.min(Math.abs(d.offY-Oy%P), P-Math.abs(d.offY-Oy%P));
  assert.ok(dx<2.5&&dy<2.5, 'offset '+dx+' '+dy);
}
// sem grade: ruído só
{ const w=800,h=600; const g=synth(w,h,70,0,0,30,0); const d=detectGrid(w,h,g); assert.ok(!d || d.confidence<0.35); }
// encaixe
const grid={size:100,offX:30,offY:-20};
assert.deepEqual(snapToken(grid,172,181,1),{x:180,y:230}); // linhas x:30,130,230 / y:80,180,280 → centros
assert.equal(tokenSnapMode(2),'vertex'); assert.equal(tokenSnapMode(3),'center'); assert.equal(tokenSnapMode(0.5),'half');
assert.deepEqual(cellOf(grid,35,85),{cx:0,cy:0}); assert.deepEqual(cellCenter(grid,0,0),{x:80,y:130});
assert.equal(snapValue(-170,100,30,'vertex'),-170); assert.equal(normOff(-20,100),80);
const rs=resizeAround({size:100,offX:30,offY:0},50,230,0); assert.ok(Math.abs(rs.offX-30)<1e-9,'ponto fixo coincide com uma linha'+rs.offX);
});

// ---------- barramento entre janelas (painel de áudio desacoplado) ----------
const hostSnap = (o = {}) => ({ role: 'host', tracks: [{ id: 'tr1', name: 'Luta', hash: 'h1', vol: 1 }], sfx: [], current: 0, repeat: false, shuffle: false, volumes: { master: .9, music: .8, sfx: .9, monitor: .35 }, mutes: { master: false, music: false, sfx: false, monitor: false }, transmitOn: true, capturing: false, bitrate: 96000, playing: true, spatial: [{ id: 'snd1', tokenId: 't1', tokenName: 'Ogro', loop: true, rows: [{ connId: 'c1', name: 'Ana', audible: true, vol: .6, cutoff: 12000 }] }], ...o });
t('rbus: mensagem endereçada chega só ao destinatário (transporte localStorage)', () => {
  let gotB = 0, gotC = 0;
  const a = new RBus('winA'), b = new RBus('popB'), c = new RBus('popC');
  b.on(m => { if (m.t === 'x') gotB++; });
  c.on(m => { if (m.t === 'x') gotC++; });
  a.send('popB', { t: 'x' });
  assert.equal(gotB, 1, 'destinatário recebeu');
  assert.equal(gotC, 0, 'outro popup não recebeu (endereçamento)');
});
t('rbus: mensagem duplicada (chegando pelos dois transportes) é entregue uma vez', () => {
  let n = 0;
  const a = new RBus('w1'), b = new RBus('p1');
  b.on(m => { if (m.t === 'dup') n++; });
  const m = a.send('p1', { t: 'dup' });
  b._recv(m); b._recv(m); // simula a segunda chegada (BroadcastChannel + storage)
  assert.equal(n, 1);
});
t('audio-remote: snapshot do mestre aplica nos stubs e distingue mudança estrutural', () => {
  const ctx = makeRemoteContext('host', () => {});
  assert.equal(applySnap(ctx, hostSnap()), 'structural');
  assert.equal(ctx.audio.tracks.length, 1);
  assert.equal(ctx.audio.playing(), true);
  assert.equal(ctx.state.campaign.settings.radioBitrate, 96000);
  assert.equal(ctx.spatial.active.size, 1);
  assert.equal(ctx.state.part('c1').name, 'Ana');
  assert.equal(ctx.state.scene().tokens[0].name, 'Ogro');
  assert.equal(applySnap(ctx, hostSnap({ volumes: { master: .9, music: .5, sfx: .9, monitor: .35 } })), 'light');
  assert.equal(ctx.audio.volumes.music, .5);
  assert.equal(applySnap(ctx, hostSnap({ tracks: [{ id: 'tr1', name: 'Luta', hash: 'h1', vol: 1 }, { id: 'tr2', name: 'Paz', hash: 'h2', vol: 1 }] })), 'structural');
  assert.equal(ctx.audio.tracks.length, 2);
});
t('audio-remote: ações remotas do mestre viram comandos com aplicação otimista', () => {
  const cmds = [];
  const ctx = makeRemoteContext('host', (fn, args) => cmds.push([fn, args]));
  applySnap(ctx, hostSnap({ tracks: [{ id: 'tr1', name: 'A', hash: 'h', vol: 1 }, { id: 'tr2', name: 'B', hash: 'h', vol: 1 }], current: 1, playing: false }));
  ctx.audio.pause();
  ctx.audio.setVolume('music', .5);
  ctx.audio.removeTrack(0);
  ctx.audio.setRepeat(true);
  assert.deepEqual(cmds.map(x => x[0]), ['pause', 'setVolume', 'removeTrack', 'setRepeat']);
  assert.deepEqual(cmds[1], ['setVolume', ['music', 0.5]]);
  assert.equal(ctx.audio.current, 0, 'índice da faixa atual acompanha a remoção');
  assert.equal(ctx.audio.tracks.length, 1);
  assert.equal(ctx.audio.repeat, true);
});
t('audio-remote: snapshot do jogador aplica rádio e espacialização', () => {
  const ctx = makeRemoteContext('client', () => {});
  applySnap(ctx, { role: 'client', radio: { vol: .7, muted: true, track: 'Luta', transmit: true }, spatial: { mode: 'stereo', volume: .6, muted: false, indicator: true } });
  assert.equal(ctx.audio.radioVol, .7);
  assert.equal(ctx.state.view.audio.track, 'Luta');
  assert.equal(ctx.spatial.settings.mode, 'stereo');
  assert.equal(ctx.spatial.settings.indicator, true);
});
t('audio-remote: tick alimenta progresso e medidores do stub', () => {
  const ctx = makeRemoteContext('host', () => {});
  applySnap(ctx, hostSnap());
  applyTick(ctx, { playing: true, pos: 12.5, dur: 95, levels: { master: .4, music: .3, sfx: 0 } });
  assert.equal(ctx.audio.playing(), true);
  assert.equal(ctx.audio._els[ctx.audio._activeEl].currentTime, 12.5);
  assert.equal(ctx.audio.levelOf('master'), .4);
  applyTick(ctx, { playing: false, pos: null, dur: 0, levels: { master: 0, music: 0, sfx: 0 } });
  assert.equal(ctx.audio.playing(), false);
  assert.equal(ctx.audio._els[ctx.audio._activeEl].src, null);
});
t('audiobridge: snapshot/tick espelham o motor e comandos inválidos não derrubam', () => {
  App.main = { winId: 'w-test' };
  App.state = { isHost: true, campaign: { settings: {} }, scene: () => ({ tokens: [{ id: 't1', name: 'Ogro' }] }), part: (c) => ({ name: 'Ana' }) };
  App.audio = { tracks: [{ id: 'tr1', name: 'Luta', hash: 'h1', vol: 1 }], sfx: [], current: 0, repeat: false, shuffle: false, volumes: { master: .9, music: .9, sfx: .9, monitor: .35 }, mutes: { master: false, music: false, sfx: false, monitor: false }, transmitOn: true, _capture: null, playing: () => true, progress: () => ({ pos: 5, dur: 100 }), levels: () => ({ master: .3, music: .2, sfx: 0 }), setRepeat: (b) => { App.audio.repeat = !!b; } };
  App.spatial = { active: new Map([['s1', { tokenId: 't1', loop: true }]]), lastAudit: new Map([['s1', new Map([['c1', { audible: true, vol: .6, cutoff: 12000 }]])]]) };
  const br = new AudioBridge();
  const snap = br.snapshot();
  assert.equal(snap.role, 'host');
  assert.equal(snap.tracks.length, 1);
  assert.equal(snap.playing, true);
  assert.equal(snap.spatial[0].tokenName, 'Ogro');
  assert.equal(snap.spatial[0].rows[0].name, 'Ana');
  assert.equal(br.tick().pos, 5);
  br._onMsg({ t: 'cmd', from: 'pX', fn: 'naoExiste', args: [] });
  br._onMsg({ t: 'cmd', from: 'pX', fn: 'setRepeat', args: [true] });
  assert.equal(App.audio.repeat, true, 'comando válido executou');
  assert.ok(br.peers.has('pX'), 'popup registrado como par');
});
t('audiobridge: papel jogador espelha rádio/espacial e aceita comandos locais', () => {
  App.main = { winId: 'w-cli' };
  App.state = { isHost: false, view: { audio: { track: 'Luta', transmit: true } } };
  const radioVol = { v: .9 };
  App.audio = { radioVol: .9, radioMuted: false, setRadioVolume: (v) => { App.audio.radioVol = v; }, setRadioMuted: (m) => { App.audio.radioMuted = m; } };
  App.spatial = { settings: { mode: 'hrtf', volume: .9, muted: false, indicator: false }, setVolume: (v) => { App.spatial.settings.volume = v; }, setMuted: (m) => { App.spatial.settings.muted = m; }, setMode: (m) => { App.spatial.settings.mode = m; }, _refreshIndicator: () => {} };
  const br = new AudioBridge();
  const snap = br.snapshot();
  assert.equal(snap.role, 'client');
  assert.equal(snap.radio.track, 'Luta');
  assert.equal(snap.spatial.volume, .9);
  br._onMsg({ t: 'cmd', from: 'pY', fn: 'setRadioVolume', args: [.6] });
  br._onMsg({ t: 'cmd', from: 'pY', fn: 'spatialSetMode', args: ['stereo'] });
  assert.equal(App.audio.radioVol, .6);
  assert.equal(App.spatial.settings.mode, 'stereo');
});
t('motor de áudio: addTrackRef/addSfxRef persistem referências na campanha', () => {
  const A = new AudioEngine(true);
  const camp = { audio: null };
  App.state = { campaign: camp, markDirty: () => {} };
  App.ui = { rebuildAudioList: () => {} };
  A.addTrackRef({ id: 'tr1', name: 'Luta', hash: 'h1' });
  A.addSfxRef({ id: 'sfx1', name: 'Trovão', hash: 'h2' });
  assert.equal(camp.audio.tracks.length, 1);
  assert.equal(camp.audio.tracks[0].vol, 1);
  assert.equal(camp.audio.sfx.length, 1);
});

// ---------- ficha de personagem (Ordem Paranormal) ----------
t('sanitizeSheet: normaliza PV/PD e mantém o resto', () => {
  const s = sanitizeSheet({ name: 'Ana', pv: { cur: 7.2, max: 12 }, pd: { cur: '3', max: 8 }, attrs: { fisico: 'd8' } });
  assert.equal(s.pv.cur, 7); assert.equal(s.pv.max, 12);
  assert.equal(s.pd.cur, 3); assert.equal(s.pd.max, 8);
  assert.equal(s.name, 'Ana'); assert.deepEqual(s.attrs, { fisico: 'd8' });
});
t('sanitizeSheet: retrato sai acima de 64 KB; acima de 256 KB recusa; lixo recusa', () => {
  const s = sanitizeSheet({ pv: { cur: 1, max: 10 }, pd: { cur: 1, max: 10 }, portrait: 'x'.repeat(70000) });
  assert.equal(s.portrait, '', 'retrato grande sai da cópia sincronizada');
  assert.equal(sanitizeSheet({ notas: 'y'.repeat(300000) }), null, 'acima de 256 KB recusa');
  assert.equal(sanitizeSheet('texto'), null);
  assert.equal(sanitizeSheet([1, 2]), null);
  assert.equal(sanitizeSheet(null), null);
});
t('hostSheetSync: cria barras PV/PD, atualiza sem duplicar e expõe a flag sheet', () => {
  App.state = new State(true);
  App.state.campaign = newCampaign('t');
  const rec = { id: 'p1', name: 'Ana', color: '#fff', iconHash: null, bars: [], linkIds: [], macros: [] };
  App.state.campaign.players.push(rec);
  App.storage = { autosave() {} }; App.ui = { toast() {}, refreshPlayers() {} };
  assert.equal(App.state.hostSheetSync('p1', { name: 'Ana', pv: { cur: 7, max: 12 }, pd: { cur: 3, max: 8 } }), true);
  const pv = rec.bars.find(b => b.title === 'PV'), pd = rec.bars.find(b => b.title === 'PD');
  assert.equal(pv.current, 7); assert.equal(pv.max, 12); assert.equal(pv.show, true);
  assert.equal(pd.current, 3); assert.equal(pd.max, 8);
  App.state.hostSheetSync('p1', { name: 'Ana', pv: { cur: 1, max: 12 }, pd: { cur: 3, max: 8 } });
  assert.equal(rec.bars.length, 2, 'não duplica barras');
  assert.equal(rec.bars.find(b => b.title === 'PV').current, 1);
  assert.equal(App.state.playersFor(null)[0].sheet, true);
  assert.equal(App.state.hostSheetSync('p1', null), false, 'ficha inválida recusada');
  assert.equal(App.state.hostSheetSync('px', {}), false, 'jogador inexistente recusado');
});
t('hostSheetSync: com 4 barras existentes não cria e não quebra', () => {
  App.state = new State(true);
  App.state.campaign = newCampaign('t2');
  const rec = { id: 'p1', name: 'Bia', color: '#fff', iconHash: null, linkIds: [], macros: [],
    bars: [1, 2, 3, 4].map(i => ({ id: 'b' + i, title: 'X' + i, color: '#fff', current: 1, max: 5, allowOver: false, show: false })) };
  App.state.campaign.players.push(rec);
  App.state.hostSheetSync('p1', { pv: { cur: 3, max: 9 }, pd: { cur: 2, max: 6 } });
  assert.equal(rec.bars.length, 4, 'limite respeitado');
  assert.ok(!rec.bars.some(b => b.title === 'PV'));
});

// ---------- sons ambiente (grupos aleatórios) ----------
{
  const A = new AudioEngine(true);
  const camp = { audio: null };
  App.state = { campaign: camp, markDirty: () => {} };
  App.ui = { rebuildAudioList: () => {}, toast: () => {} };
  A.sfx = [{ id: 's1', name: 'trovao1', hash: 'h1' }, { id: 's2', name: 'trovao2', hash: 'h2' }, { id: 's3', name: 'trovao3', hash: 'h3' }];
  // sanitização: min>max troca, modo inválido cai no padrão, id gerado
  const g2 = A.ambientAdd({ name: 'X', sfxIds: ['s1'], minSec: 90, maxSec: 30, mode: 'xxx' });
  assert.equal(g2.minSec, 30); assert.equal(g2.maxSec, 90, 'min>max é trocado');
  assert.equal(g2.mode, 'norepeat', 'modo inválido → sem repetir');
  assert.ok(g2.id, 'id gerado');
  assert.equal(camp.audio.ambient.length, 1, 'grupo salvo na campanha');
  assert.equal(g2.on, false, 'grupo novo nasce desligado');
  // volume: padrão 70–100%, fora da faixa é ajeitado, min>max troca
  assert.equal(g2.volMin, 70); assert.equal(g2.volMax, 100, 'faixa de volume padrão 70–100%');
  A.ambientUpdate(g2.id, { volMin: 95, volMax: 40 });
  assert.equal(g2.volMin, 40); assert.equal(g2.volMax, 95, 'volume min>max é trocado');
  A.ambientUpdate(g2.id, { volMin: 250, volMax: -10 });
  assert.equal(g2.volMin, 1); assert.equal(g2.volMax, 100, 'volume limitado a 1–100%');
  assert.equal(camp.audio.ambient[0].volMin, 1, 'faixa de volume persiste na campanha');
  // escolha dos sons
  const g = A.ambientAdd({ name: 'Trovões', sfxIds: ['s1', 's2', 's3'], minSec: 1, maxSec: 1, mode: 'norepeat' });
  A._ambLast.set(g.id, 's2');
  assert.notEqual(A._ambPick(g), 's2', 'sem repetir evita o último tocado');
  g.mode = 'sequence';
  assert.equal(A._ambPick(g), 's1'); assert.equal(A._ambPick(g), 's2');
  assert.equal(A._ambPick(g), 's3'); assert.equal(A._ambPick(g), 's1', 'sequência dá a volta');
  g.mode = 'random';
  assert.ok(['s1', 's2', 's3'].includes(A._ambPick(g)), 'aleatório pega um do grupo');
  g.sfxIds = ['s1'];
  assert.equal(A._ambPick(g), 's1', 'som único toca sempre ele');
  // remover efeito poda os grupos (e grupo sem sons não liga)
  A.removeSfx('s1');
  assert.ok(!g2.sfxIds.includes('s1'), 'som removido sai do grupo');
  g.sfxIds = ['s2', 's3'];
  g.mode = 'norepeat'; // volta ao modo sem repetir para a fase do timer
  A.ambientToggle(g2.id, true);
  assert.equal(A.ambient.find(x => x.id === g2.id).on, false, 'grupo sem sons não liga');
  // disparo real por timer (1 s) + persistência do estado + sorteio de volume
  const played = [];
  A.playSfx = (id, vol) => { played.push({ id, vol }); };
  A.ambientUpdate(g.id, { volMin: 30, volMax: 90 }); // faixa própria para conferir o sorteio
  A.ambientToggle(g.id, true);
  assert.equal(camp.audio.ambient.find(x => x.id === g.id).on, true, 'on persiste');
  await new Promise(r => setTimeout(r, 2400));
  assert.ok(played.length >= 1 && played.length <= 3, `timer de 1 s disparou (${played.length}x)`);
  for (let i = 1; i < played.length; i++) assert.notEqual(played[i].id, played[i - 1].id, 'nunca o mesmo som em sequência');
  for (const p of played) assert.ok(p.vol >= 0.3 && p.vol <= 0.9, `volume sorteado dentro de 30–90% (deu ${(p.vol * 100).toFixed(0)}%)`);
  assert.equal(new Set(played.map(p => p.vol)).size, played.length, 'cada tocar sorteia um volume diferente');
  A.ambientRemove(g.id);
  const n = played.length;
  await new Promise(r => setTimeout(r, 1200));
  assert.equal(played.length, n, 'grupo removido para de tocar');
  // troca de lista (carga/importação de campanha): para tudo e não auto-toca
  A.ambientToggle(A.ambient[0].id, true);
  A.setAmbientList([{ name: 'Novo', sfxIds: ['s2'], minSec: 5, maxSec: 5, on: true }]);
  assert.equal(A.ambient.length, 1);
  assert.equal(A.ambient[0].on, false, 'carga da campanha nunca auto-toca');
  assert.equal(A._ambTimers.size, 0, 'timers antigos cancelados');
}

// ---------- regressões ----------
const { pointInPoly, segSegIntersect, ptSegDist } = await import('../js/util.js');
t('visão: polígono bate com a linha de visão em disposições aleatórias', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const O = { x: 1000, y: 1000 }; let wrong = 0;
  for (let n = 0; n < 100; n++) {
    const segs = [0, 1, 2, 3].map(() => { const x = 600 + rnd() * 800, y = 600 + rnd() * 800; return { a: { x, y }, b: { x: x + rnd() * 300 - 150, y: y + rnd() * 300 - 150 } }; });
    const poly = Fog.visPolygon(O, segs, 500);
    for (let k = 0; k < 50; k++) {
      // pontos em cima de uma parede são borda (ambíguos) e ficam de fora
      const a = rnd() * 7, d = 30 + rnd() * 450, p = { x: 1000 + d * Math.cos(a), y: 1000 + d * Math.sin(a) };
      if (segs.some(w => ptSegDist(p, w.a, w.b) < 1)) continue;
      if (pointInPoly(p, poly) === segs.some(w => segSegIntersect(O, p, w.a, w.b))) wrong++;
    }
  }
  assert.ok(wrong <= 3, `${wrong} pontos divergentes em 5000 (frestas na ponta de parede são toleradas)`);
});
t('névoa: token fora da visão atual e não revelado some do jogador', () => {
  const st = new State(true); st.campaign = newCampaign(); let visible = true, revealed = false;
  App.fog = { ready: true, pointVisible: () => visible, pointRevealed: () => revealed };
  const tok = { x: 0, y: 0, visibility: 'visible', owners: [] }, part = { role: 'player', playerId: 'p' };
  assert.equal(st.canSeeToken(part, tok), true);
  visible = false; assert.equal(st.canSeeToken(part, tok), false);
  revealed = true; assert.equal(st.canSeeToken(part, tok), true);
});
{
  const nop = { setTargetAtTime() {}, value: 0 };
  const node = () => ({ connect() {}, gain: nop, frequency: nop, pan: nop, positionX: nop, positionZ: nop, start() {}, stop() {} });
  let started = 0;
  App.ui = { refreshSoundIndicator() {} };
  const sp = new Spatial(false); sp.settings.mode = 'stereo';
  sp._ctx = { state: 'running', currentTime: 0, decodeAudioData: async () => ({}), createBufferSource: () => ({ ...node(), start() { started++; } }), createBiquadFilter: node, createGain: node, createStereoPanner: node };
  App.storage = { getAsset: async () => ({ blob: { arrayBuffer: async () => 0 } }) };
  const msg = { id: 's', hash: 'h', vol: 1, loop: true, dir: 0 }, wait = () => new Promise(r => setTimeout(r, 10));
  sp.setMuted(true); sp.clientPlay(msg); sp.clientUpdate(msg); await wait();
  t('som: mudo segura as atualizações do mestre', () => assert.equal(started, 0));
  sp.setMuted(false); await wait();
  t('som: tirar o mudo religa o loop', () => assert.equal(sp.client.size, 1));
  sp.setMode('mono'); await wait();
  t('som: trocar o modo mantém o loop', () => assert.equal(sp.client.size, 1));
  sp.clientStop({ id: '*' }); sp.setMode('stereo'); await wait();
  t('som: som parado não volta', () => assert.equal(sp.client.size, 0));
}
{
  const tick = () => new Promise(r => real(r, 0));
  const real = globalThis.setTimeout; const timers = [];
  const emitter = () => { const h = {}; return { on: (e, f) => { h[e] = f; }, emit: (e, a) => h[e]?.(a) }; };
  const peers = [], dcs = [];
  globalThis.Peer = class { constructor(id) { Object.assign(this, emitter()); this.id = id; peers.push(this); } connect() { const d = Object.assign(emitter(), { send() {}, close() {} }); dcs.push(d); return d; } destroy() {} };
  globalThis.setTimeout = (f, ms) => { timers.push({ f, ms }); return timers.length; };
  const run = (ms) => { const i = timers.findIndex(x => x.ms === ms); timers.splice(i, 1)[0].f(); };
  const { ClientNet, HostNet } = await import('../js/net.js');
  const c = new ClientNet(); c.connect('sala');
  for (let i = 0; i < 3; i++) { peers.at(-1).emit('open'); peers.at(-1).emit('error', { type: 'peer-unavailable' }); run(3000); }
  t('rede: jogador continua tentando enquanto o mestre está fora', () => assert.equal(peers.length, 4));
  c.disconnect(); timers.length = 0; peers.length = 0;
  App.storage = { kvGet: async () => 'vtt-abc', kvSet: async () => {} };
  const h = new HostNet(); const room = h.start({}); await tick();
  for (let i = 0; i < 3; i++) { peers.at(-1).emit('error', { type: 'unavailable-id' }); run(3000); }
  peers.at(-1).emit('open'); const id = await room;
  t('rede: mestre reabre a sala com o mesmo ID', () => assert.equal(id, 'vtt-abc'));
  globalThis.setTimeout = real;
}
{
  const param = { value: 0, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {} };
  globalThis.Audio = class { constructor() { this.paused = true; } async play() { await new Promise(r => setTimeout(r, 5)); this.paused = false; } pause() { this.paused = true; } };
  const saved = [App.assets, App.state]; App.ui = null;
  App.assets = { getUrl: async (x) => x }; App.state = { isHost: false };
  const a = new AudioEngine(true);
  a.ctx = { state: 'running', currentTime: 0, createMediaElementSource: () => ({ connect() {} }), createGain: () => ({ gain: param, connect() {} }) };
  a.tracks = [{ hash: 'a' }, { hash: 'b' }, { hash: 'c' }];
  await a.play(0);
  const x = a.play(1); await Promise.resolve(); await Promise.resolve(); const y = a.play(2); await Promise.all([x, y]);
  t('rádio: trocas rápidas deixam o player na faixa certa', () => { assert.equal(a.current, 2); assert.equal(a.playing(), true); assert.equal(a._els[a._activeEl].src, 'c'); });
  [App.assets, App.state] = saved;
}

{
  const stopped = []; let gum = 0;
  const strm = (n) => ({ n, getTracks: () => [{ stop: () => stopped.push(n) }], getAudioTracks: () => [{ getSettings: () => ({}) }] });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: {
    enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'default', label: 'Padrão' }],
    getUserMedia: async (c) => { gum++; const id = c.audio.deviceId?.exact; if (id && id !== 'default') { const e = new Error('x'); e.name = 'OverconstrainedError'; throw e; } return strm('s' + gum); } } } });
  const par = { value: 0, cancelScheduledValues() {}, setTargetAtTime() {} };
  const nd = () => ({ connect() {}, disconnect() {}, gain: par, stream: {}, frequencyBinCount: 8, getByteFrequencyData() {} });
  const mctx = { state: 'running', currentTime: 0, createGain: nd, createMediaStreamDestination: nd, createAnalyser: nd, destination: {}, createMediaStreamSource: (s) => ({ s, connect() {}, disconnect() { this.off = true; } }) };
  const saved = [App.audio, App.net, App.ui, App.storage];
  App.audio = { ensureCtx: async () => mctx, ctx: mctx, broadcastState() {} }; App.net = { setVoiceStream() {} }; App.ui = { syncAudioUI() {}, toast() {} };
  App.storage = { kvGet: async () => ({ deviceId: 'usb-que-sumiu' }), kvSet() {} };
  const { MicEngine } = await import('../js/mic.js');
  const m = new MicEngine(); await new Promise(r => setTimeout(r, 5));
  const ok1 = await m.enable();
  t('mic: entrada salva que sumiu cai para o padrão', () => { assert.equal(ok1, true); assert.equal(m.deviceId, null); });
  m.disable(); await new Promise(r => setTimeout(r, 200));
  await m.enable(); m.disable(); await new Promise(r => setTimeout(r, 30)); await m.enable(); const novo = m._stream; await new Promise(r => setTimeout(r, 300));
  t('mic: desligar e ligar rápido não derruba a captura nova', () => { assert.equal(m.on, true); assert.ok(m._src && !m._src.off); assert.ok(!stopped.includes(novo.n)); });
  [App.audio, App.net, App.ui, App.storage] = saved;
}

{
  const nodes = []; const saved = globalThis.document;
  globalThis.document = { createElement: () => ({ children: [], style: {}, setAttribute() {}, addEventListener() {}, appendChild(c) { this.children.push(c); return c; } }), createTextNode: (x) => ({ text: x }) };
  const { el } = await import('../js/util.js');
  const n = el('span', {}, 12, 0, 'ok', null);
  t('el(): filhos numéricos viram texto (iniciativa do jogador quebrava)', () => assert.deepEqual(n.children.map(c => c.text), ['12', '0', 'ok']));
  globalThis.document = saved;
}

{
  const st = new State(true); st.campaign = newCampaign();
  st.campaign.players.push({ id: 'pl_ana', name: 'Ana', color: '#3498db', bars: [], linkIds: [], macros: [] });
  const saved = [App.net, App.spatial, App.state]; App.net = { send() {} }; App.spatial = null; App.state = st; st.sendSnapshot = () => {}; st.broadcastPlayers = () => {}; st.markDirty = () => {};
  st.joinParticipant('c1', { name: 'Ana', role: 'player', reconnectId: 'dev1' });
  st.linkDevice('c1', 'pl_ana');
  const again = st.joinParticipant('c2', { name: 'Ana', role: 'player', reconnectId: 'dev1' });
  t('vínculo: aparelho vinculado volta para o jogador certo ao reconectar', () => { assert.equal(again.playerId, 'pl_ana'); assert.equal(st.campaign.players.length, 1); });
  [App.net, App.spatial, App.state] = saved;
}

console.log(`\n${ok} testes ok`);
process.exit(process.exitCode || 0);
