// audio-pop.js — boot do painel de áudio em janela separada (audio.html).
// Esta janela é um CONTROLE REMOTO: o motor de áudio continua na janela da
// mesa; tudo aqui vira comando (rbus) e o estado chega por snapshot/tick.
import { App, el, uid } from './util.js';
import { UI } from './ui.js';
import * as storage from './storage.js';
import { svgIcon } from './icons.js';
import { RBus } from './rbus.js';
import { makeRemoteContext, applySnap, applyTick } from './audio-remote.js';

const $ = (sel) => document.querySelector(sel);

const q = new URLSearchParams(location.search);
const WIN = q.get('win') || '';
const ROLE = q.get('role') === 'client' ? 'client' : 'host';
const popId = uid('pop');
const bus = new RBus(popId);
const send = (fn, args) => bus.send(WIN, { t: 'cmd', fn, args });

document.title = ROLE === 'host' ? 'Rádio da mesa — VTT' : 'Meu áudio — VTT';

// o "App" do popup: os mesmos objetos que o painel espera, só que espelhados
const ctx = makeRemoteContext(ROLE, send);
App.state = ctx.state;
App.audio = ctx.audio;
App.mic = ctx.mic; // RemoteMic (papel mestre) — o cartão de microfone do painel usa a mesma API
App.spatial = ctx.spatial;
App.storage = storage;
App.ui = new UI();
window.App = App; // depuração/testes

const pane = $('#pane-audio');
pane.append(el('p', { class: 'hint', style: { padding: '18px 4px' } }, 'Conectando ao painel da mesa…'));

// ---------- cabeçalho / status ----------
const dot = el('span', { class: 'pop-dot wait' });
const stTxt = el('span', { class: 'pop-sttxt' }, 'Procurando a mesa…');
$('#pop-head').append(
  el('div', { class: 'pop-title' },
    svgIcon('music', 17),
    el('b', {}, ROLE === 'host' ? 'Rádio da mesa' : 'Meu áudio'),
    el('span', { class: 'pop-role' }, ROLE === 'host' ? 'mestre' : 'jogador')),
  el('div', { class: 'pop-status' }, dot, stTxt),
);

let ov = null;
function offline(msg) {
  if (ov) { ov.querySelector('.pop-off-msg').textContent = msg; return; }
  ov = el('div', { class: 'pop-off' }, el('div', { class: 'pop-off-box' },
    svgIcon('wifi', 30),
    el('p', { class: 'pop-off-msg' }, msg),
    el('p', { class: 'hint' }, 'Esta janela é só um controle — o áudio toca na janela da mesa.')));
  document.body.appendChild(ov);
}
function online() { if (ov) { ov.remove(); ov = null; } }

// ---------- aplicação de estado ----------
function onSnap(s) {
  if (dragging) { deferred = s; return; } // arrastando um fader: aplica ao soltar
  const kind = applySnap(ctx, s);
  if (ROLE === 'host') {
    if (kind === 'structural') App.ui.refreshAudioPanel();
    else { App.ui.syncAudioUI(); App.ui.refreshAudibility(); }
  } else {
    App.ui.refreshAudioClient(pane);
  }
}

bus.on((m) => {
  if (m.t === 'snap') { lastSeen = Date.now(); everSeen = true; onSnap(m.s); }
  else if (m.t === 'tick') {
    lastSeen = Date.now(); everSeen = true;
    if (ROLE === 'host') { applyTick(ctx, m); App.ui._audioSyncPlayer(); }
  }
  else if (m.t === 'toast') App.ui.toast(m.msg, m.type, m.ms);
});

// ---------- conexão: hello / ping / watchdog ----------
let lastSeen = 0, everSeen = false, lastHello = 0, lastPing = 0, dragging = false, deferred = null;
const t0 = Date.now();
function hello() { lastHello = Date.now(); bus.send(WIN, { t: 'hello' }); }
hello();

setInterval(() => {
  const now = Date.now();
  if (everSeen && now - lastSeen > 4500) {
    offline('Conexão perdida — a janela da mesa foi fechada ou recarregada.');
    dot.className = 'pop-dot off'; stTxt.textContent = 'Sem conexão';
  } else if (!everSeen && now - t0 > 3500) {
    offline('Janela da mesa não encontrada. Abra a mesa e clique em “Janela separada” de novo.');
    dot.className = 'pop-dot off'; stTxt.textContent = 'Mesa não encontrada';
  } else {
    online();
    if (everSeen) { dot.className = 'pop-dot on'; stTxt.textContent = 'Conectado à mesa'; }
    else { dot.className = 'pop-dot wait'; stTxt.textContent = 'Procurando a mesa…'; }
  }
  if (everSeen && now - lastSeen < 4500) {
    if (now - lastPing > 1500) { lastPing = now; bus.send(WIN, { t: 'ping' }); }
  } else if (now - lastHello > 2000) hello(); // mesa ainda subindo: tenta de novo
}, 1000);

// ---------- não reconstruir o painel no meio de um arraste ----------
document.addEventListener('pointerdown', (e) => { if (e.target.closest?.('input[type=range]')) dragging = true; }, true);
document.addEventListener('pointerup', () => {
  if (!dragging) return;
  dragging = false;
  if (deferred) { const s = deferred; deferred = null; onSnap(s); }
}, true);
addEventListener('blur', () => { dragging = false; });

// ---------- despedida ----------
addEventListener('pagehide', () => bus.send(WIN, { t: 'bye' }));
