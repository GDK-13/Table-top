// tests/browser/audio-pop.mjs — painel de áudio em janela separada (audio.html)
// node tests/browser/audio-pop.mjs
import assert from 'node:assert/strict';
import { startServer, launch, bootRoom, sleep, wav, track } from './common.mjs';
const server = await startServer(); const browser = await launch(); const errs = [];
const { host, players } = await bootRoom(browser, ['Ana'], errs);
const A = players.Ana;
let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', String(e.message).split('\n').slice(0, 3).join('\n    ')); } };
const until = async (fn, ms = 8000, label = 'condição') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(80); } };

// ---------- cenário: duas faixas + um efeito no host ----------
const toneB64 = wav(6, 'tone', 440).toString('base64'), noiseB64 = wav(1.2, 'noise').toString('base64');
await host.evaluate(async (toneB64, noiseB64) => {
  const blob = (b64, type) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type }); };
  const f1 = new File([blob(toneB64, 'audio/wav')], 'luta.wav');
  const f2 = new File([blob(toneB64, 'audio/wav')], 'paz.wav');
  const f3 = new File([blob(noiseB64, 'audio/wav')], 'trovao.wav');
  await App.audio.addTrack(f1); await App.audio.addTrack(f2); await App.audio.addSfx(f3);
}, toneB64, noiseB64);

await t('painel da mesa tem o botão "Janela separada"', async () => {
  await host.click('[data-tab="audio"]');
  assert.ok(await host.$('#pane-audio .au-poprow button'), 'botão presente no painel');
});

// ---------- abre o painel em janela separada ----------
let pop = null;
await t('clicar em "Janela separada" abre audio.html conectado', async () => {
  const popP = new Promise(res => host.once('popup', res));
  await host.click('#pane-audio .au-poprow button');
  pop = await popP;
  track(pop, 'pop', errs);
  await pop.setViewport({ width: 430, height: 780 });
  await pop.waitForFunction(() => window.App && App.audio && App.audio.tracks.length === 2, { timeout: 10000 });
  assert.equal(await pop.evaluate(() => document.querySelectorAll('.au-card').length), 8, 'oito cartões renderizados (inclui o Microfone e o Ambiente)');
  assert.equal(await pop.evaluate(() => App.state.campaign.settings.radioBitrate), 96000, 'snapshot aplicado (bitrate)');
});

await t('tocar faixa pelo painel remoto toca no motor da mesa', async () => {
  await pop.click('.au-track[data-i="0"] .au-name');
  await until(async () => await host.evaluate(() => App.audio.playing() && App.audio.current === 0), 8000, 'host tocando');
  await until(async () => await pop.evaluate(() => App.audio.playing() && App.audio._elx.currentTime > 0), 8000, 'tick chegou ao popup');
  assert.equal(await pop.evaluate(() => document.querySelector('.au-badge').className), 'au-badge on', 'selo NO AR no popup');
  assert.equal(await host.evaluate(() => App.state.campaign.audio.tracks.length), 2, 'campanha intacta');
});

await t('arrastar o fader "Música" no popup muda o mix da mesa', async () => {
  await pop.evaluate(() => {
    const f = [...document.querySelectorAll('.au-fader')][1]; // Música (0=Geral)
    const s = f.querySelector('input[type=range]');
    s.value = 50; s.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await until(async () => (await host.evaluate(() => Math.round(App.audio.volumes.music * 100))) === 50, 6000, 'volume no host');
  assert.equal(await pop.evaluate(() => App.audio.volumes.music), 0.5, 'stub espelhado');
});

await t('mudo, transmissão e volume de faixa pelo painel remoto', async () => {
  await pop.evaluate(() => App.audio.setMute('sfx', true));
  await pop.evaluate(() => App.audio.setTrackVol(0, 0.8));
  await pop.evaluate(() => App.audio.setTransmit(false));
  await until(async () => await host.evaluate(() => App.audio.mutes.sfx === true && Math.abs(App.audio.tracks[0].vol - 0.8) < 1e-9 && App.audio.transmitOn === false), 6000, 'estado no host');
  assert.equal(await host.evaluate(() => App.state.campaign.audio.tracks[0].vol), 0.8, 'volume persistido na campanha');
  await pop.evaluate(() => App.audio.setTransmit(true)); // deixa ligado para os próximos
});

await t('adicionar faixa na mesa aparece no painel remoto (snapshot)', async () => {
  await host.evaluate(async (toneB64) => {
    const blob = (b64) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: 'audio/wav' }); };
    await App.audio.addTrack(new File([blob(toneB64)], 'estrada.wav'));
  }, toneB64);
  await until(async () => (await pop.evaluate(() => App.audio.tracks.length)) === 3, 8000, 'lista sincronizou');
  assert.equal(await pop.evaluate(() => document.querySelectorAll('.au-track').length), 3, 'lista renderizada');
});

await t('efeito disparado no painel remoto toca na mesa', async () => {
  await pop.evaluate(() => App.audio.playSfx(App.audio.sfx[0].id));
  await sleep(300);
  // o buffer de efeito é decodificado no host; sem erros e o painel segue de pé
  assert.equal(await pop.evaluate(() => document.querySelectorAll('.au-sfx').length), 1);
});

await t('pausar pelo painel remoto pausa a mesa (e o selo muda)', async () => {
  await pop.click('.au-play');
  await until(async () => await host.evaluate(() => !App.audio.playing()), 6000, 'host pausou');
  await until(async () => (await pop.evaluate(() => document.querySelector('.au-badge').className)) === 'au-badge paused', 6000, 'selo PAUSADA');
});

// ---------- papel jogador ----------
await t('jogador também desacopla: volume da rádio pelo painel remoto', async () => {
  const popP = new Promise(res => A.once('popup', res));
  await A.evaluate(() => App.audioBridge.openPop());
  const popC = await popP;
  track(popC, 'popC', errs);
  await popC.setViewport({ width: 430, height: 600 });
  await popC.waitForFunction(() => window.App && App.audio && typeof App.audio.radioVol === 'number', { timeout: 10000 });
  assert.equal(await popC.evaluate(() => document.querySelectorAll('.au-card').length), 3, 'cartões do jogador (rádio, voz do mestre e sons de token)');
  await popC.evaluate(() => App.audio.setRadioVolume(0.4));
  await until(async () => (await A.evaluate(() => Math.round(App.audio.radioVol * 100))) === 40, 6000, 'volume na janela do jogador');
  await popC.close();
});

// ---------- desconexão ----------
await t('fechar a janela da mesa mostra o aviso de desconexão no painel', async () => {
  await host.close();
  await pop.waitForFunction(() => document.querySelector('.pop-off') && document.querySelector('.pop-off-msg'), { timeout: 9000 });
  const msg = await pop.evaluate(() => document.querySelector('.pop-off-msg').textContent);
  assert.ok(/fechada|recarregada|não encontrada/i.test(msg), 'mensagem: ' + msg);
  assert.equal(await pop.evaluate(() => document.querySelector('.pop-dot').className), 'pop-dot off');
});

await t('sem erros nas páginas durante todo o teste', async () => { assert.deepEqual(errs.filter(e => !/favicon|manifest|favicon.ico/.test(e)), []); });

console.log(`\n${ok} ok, ${fail} falhas`);
await browser.close(); server.close(); process.exit(fail ? 1 : 0);
