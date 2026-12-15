// Microfone do mestre: transmissão da voz em stream própria (sala sem broker =
// mídia sinalizada pelo canal de dados), áudio PURO (sem efeitos embutidos —
// o pico do tom recebido fica onde entrou), mudo/PTT, volume do jogador,
// estado na UI e rádio no modo manual (regressão). Roda com dispositivo fake:
// --use-fake-device-for-media-stream +
// --use-file-for-fake-audio-capture (tom de 440 Hz, como se fosse o VoiceMeeter).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import chromium from '@sparticuz/chromium';
import { startServer, bootRoom, sleep, wav } from './common.mjs';

const server = await startServer();
const toneFile = path.join(os.tmpdir(), 'vtt-mic-tone.wav');
fs.writeFileSync(toneFile, wav(30, 'tone', 440)); // "microfone" que chega ao navegador
const browser = await puppeteer.launch({
  args: [...chromium.args, '--no-sandbox', '--autoplay-policy=no-user-gesture-required',
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    `--use-file-for-fake-audio-capture=${toneFile}`],
  executablePath: await chromium.executablePath(), headless: 'shell',
});
const errs = [];
let ok = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('ok  ', name); } catch (e) { fail++; process.exitCode = 1; console.error('FALHOU', name, '\n   ', String(e.message).split('\n').slice(0, 3).join('\n    ')); } };
const until = async (fn, ms = 9000, label = 'condição') => { const t0 = Date.now(); for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t0 > ms) throw new Error('timeout: ' + label); await sleep(80); } };

const { host, players } = await bootRoom(browser, ['Ana'], errs);
const P = players.Ana;
host.on('pageerror', e => errs.push('[host] ' + e.message));

// medidor no jogador: analisa a stream RECEBIDA (WebRTC) de voz/rádio
// (função serializável — não fecha sobre nada do Node)
function TAP(which) {
  const el = which === 'voice' ? App.audio.voiceEl : App.audio.radioEl;
  const st = el && el.srcObject;
  if (!st) return null;
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(st);
  const an = ctx.createAnalyser(); an.fftSize = 8192; an.smoothingTimeConstant = 0.5; src.connect(an);
  const td = new Float32Array(an.fftSize), fd = new Float32Array(an.frequencyBinCount);
  const m = {
    rms: () => { an.getFloatTimeDomainData(td); let s = 0; for (const v of td) s += v * v; return Math.sqrt(s / td.length); },
    peak: () => { an.getFloatFrequencyData(fd); let b = -1e9, bi = 0; for (let i = 2; i < fd.length; i++) if (fd[i] > b) { b = fd[i]; bi = i; } return bi * ctx.sampleRate / an.fftSize; },
  };
  (window.__meters ||= {})[which] = m;
  return ctx.state;
}

await t('mestre liga o microfone → jogador recebe a voz (tom 440 Hz)', async () => {
  assert.equal(await host.evaluate(() => App.mic.enable()), true, 'enable deve resolver true');
  await until(() => P.evaluate(() => !!App.audio.voiceEl && !!App.audio.voiceEl.srcObject && App.audio.voiceEl.srcObject.getAudioTracks().length), 9000, 'stream de voz no jogador');
  assert.equal(await P.evaluate(TAP, 'voice'), 'running', 'AudioContext do medidor');
  await until(async () => (await P.evaluate(() => window.__meters.voice.rms())) > 0.02, 9000, 'nível de voz audível');
});

await t('voz chega pura: pico permanece em ~440 Hz (sem efeitos no VTT)', async () => {
  await until(async () => Math.abs(await P.evaluate(() => window.__meters.voice.peak()) - 440) < 40, 6000, 'pico ~440 na entrada');
  // continua em 440 depois de um tempo: nenhuma etapa de processamento desloca o tom
  await sleep(1200);
  const f = await P.evaluate(() => window.__meters.voice.peak());
  assert.ok(Math.abs(f - 440) < 40, `pico deveria ficar ~440 Hz, deu ${f.toFixed(0)} Hz`);
});

await t('mudo silencia; PTT (segurar) abre e soltar fecha', async () => {
  host.evaluate(() => App.mic.setMute(true));
  await until(async () => (await P.evaluate(() => window.__meters.voice.rms())) < 0.004, 5000, 'silêncio no mudo');
  host.evaluate(() => App.mic.pttDown());
  await until(async () => (await P.evaluate(() => window.__meters.voice.rms())) > 0.02, 5000, 'PTT aberto');
  host.evaluate(() => App.mic.pttUp());
  await until(async () => (await P.evaluate(() => window.__meters.voice.rms())) < 0.004, 5000, 'PTT fechado');
  host.evaluate(() => App.mic.setMute(false));
  await until(async () => (await P.evaluate(() => window.__meters.voice.rms())) > 0.02, 5000, 'mudo retirado');
});

await t('desligar/ligar de novo mantém a mesma negociação (track do msd não muda)', async () => {
  host.evaluate(() => App.mic.disable());
  await until(() => host.evaluate(() => App.mic.on === false), 3000, 'mic off');
  const nTracks = await P.evaluate(() => App.audio.voiceEl.srcObject.getAudioTracks().length);
  assert.equal(await host.evaluate(() => App.mic.enable()), true, 're-enable');
  await until(async () => (await P.evaluate(() => window.__meters.voice.rms())) > 0.02, 9000, 'voz de volta');
  assert.equal(await P.evaluate(() => App.audio.voiceEl.srcObject.getAudioTracks().length), nTracks, 'mesma track/negociação');
});

await t('jogador controla o volume da voz e vê o estado (audio.state.mic)', async () => {
  P.evaluate(() => App.audio.setVoiceVolume(0.25));
  assert.equal(await P.evaluate(() => App.audio.voiceEl.volume), 0.25, 'volume da voz');
  await until(() => P.evaluate(() => !!App.state.view?.audio?.mic?.on), 5000, 'mic.on chegou via audio.state');
  host.evaluate(() => App.mic.disable());
  await until(() => P.evaluate(() => App.state.view?.audio?.mic?.on === false), 5000, 'mic desligado propagou');
  assert.equal(await host.evaluate(() => App.mic.enable()), true, 'religa');
  await until(() => P.evaluate(() => !!App.state.view?.audio?.mic?.on), 5000, 'mic ligado propagou');
});

await t('cartões de UI: Microfone no mestre (entrada, PTT, medidor) e Voz do mestre no jogador', async () => {
  await host.click('[data-tab="audio"]');
  const ui = await host.evaluate(() => {
    const card = [...document.querySelectorAll('#pane-audio .au-ttl')].find(e => e.textContent === 'Microfone')?.closest('.au-card');
    if (!card) return null;
    card.classList.remove('closed');
    return {
      switchOn: card.querySelector('.au-switch')?.classList.contains('on'),
      devices: card.querySelectorAll('select option').length,
      hasPTT: !!card.querySelector('.au-ptt'),
      opts: card.querySelectorAll('.mic-opts input[type=checkbox]').length,
    };
  });
  assert.ok(ui, 'cartão Microfone existe');
  assert.equal(ui.switchOn, true, 'switch ligado');
  assert.ok(ui.devices >= 2, 'seletor lista o padrão + a entrada (fake/VoiceMeeter)');
  assert.equal(ui.hasPTT, true);
  assert.equal(ui.opts, 3, 'cancel. eco / ruído / AGC');
  // medidor do mic acompanhando o tom (tom puro → média do espectro baixa, ~5%)
  await until(async () => {
    const w = await host.evaluate(() => { const c = [...document.querySelectorAll('#pane-audio .au-ttl')].find(e => e.textContent === 'Microfone')?.closest('.au-card'); return parseFloat(c?.querySelector('.au-vu-fill')?.style.width) || 0; });
    return w >= 1;
  }, 5000, 'medidor do microfone subiu');
  // jogador
  await P.click('[data-tab="audio"]');
  const pui = await P.evaluate(() => {
    const card = [...document.querySelectorAll('#pane-audio .au-ttl')].find(e => e.textContent === 'Voz do mestre')?.closest('.au-card');
    if (!card) return null;
    card.classList.remove('closed');
    return { line: card.querySelector('#voice-now')?.textContent, hasFader: !!card.querySelector('input[type=range]') };
  });
  assert.ok(pui, 'cartão Voz do mestre no jogador');
  assert.equal(pui.hasFader, true);
  assert.match(pui.line, /No ar/);
});

await t('painel em janela separada espelha e comanda o microfone', async () => {
  const winId = await host.evaluate(() => App.main.winId);
  const hostCtx = (typeof host.browserContext === 'function' ? host.browserContext() : null) || browser.contexts().find(c => c.pages().includes(host)) || browser.defaultBrowserContext();
  const pop = await hostCtx.newPage();
  await pop.setViewport({ width: 430, height: 780 });
  pop.on('pageerror', e => errs.push('[pop] ' + e.message));
  await pop.goto(`http://127.0.0.1:8123/audio.html?win=${winId}&role=host`, { waitUntil: 'load' });
  await pop.waitForFunction('window.App && App.mic && App.mic.devices');
  await until(() => pop.evaluate(() => App.mic.on === true && App.mic.devices.length >= 1), 6000, 'snapshot do mic no pop-out');
  pop.evaluate(() => App.mic.setGain(1.5));
  await until(() => host.evaluate(() => Math.abs(App.mic.gain - 1.5) < 0.001), 5000, 'comando do pop-out aplicou ganho');
  const cardOk = await pop.evaluate(() => [...document.querySelectorAll('#pane-audio .au-ttl')].some(e => e.textContent === 'Microfone'));
  assert.equal(cardOk, true, 'cartão de mic renderizado no pop-out');
  await pop.close();
  host.evaluate(() => App.mic.setGain(1));
});

await t('regressão: rádio (música) também transmite na sala sem broker', async () => {
  const toneB64 = wav(6, 'tone', 330).toString('base64');
  await host.evaluate(async (b64) => {
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    await App.audio.addTrack(new File([u8], 'faixa.wav'));
    await App.audio.play(0);
  }, toneB64);
  await until(() => P.evaluate(() => !!App.audio.radioEl && !!App.audio.radioEl.srcObject && App.audio.radioEl.srcObject.getAudioTracks().length), 9000, 'stream de rádio no jogador');
  assert.equal(await P.evaluate(TAP, 'radio'), 'running');
  await until(async () => (await P.evaluate(() => window.__meters.radio.rms())) > 0.01, 9000, 'música audível');
  await host.evaluate(() => App.audio.pause());
});

await sleep(400);
console.log(`\n${ok} ok, ${fail} falhou${errs.length ? ' — erros de página: ' + errs.join(' | ') : ''}`);
await browser.close(); server.close();
if (errs.length) process.exitCode = 1;
