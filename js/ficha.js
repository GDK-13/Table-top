// ficha.js — painel da ficha de personagem embutida (ficha/index.html).
// A ficha continua standalone (funciona sozinha, com Exportar/Importar próprios);
// no VTT ela é aberta num iframe e conversa por postMessage:
//   own  (jogador): salva no navegador dele e sincroniza com o mestre (sheet.sync)
//   view (mestre) : espelha a ficha guardada na campanha; edições aplicam direto
// PV/PD da ficha viram barras do jogador; o botão de perícia rola no chat de dados.
import { App, el, uid } from './util.js';
import { svgIcon } from './icons.js';
import { sanitizeSheet } from './state.js';
import { rollStats } from './dice.js';

// rolagem pedida pela ficha (ex.: "d8+d6 Acrobacia") vai pelo mesmo caminho do chat de dados
const rollFromSheet = (m) => {
  const expr = String(m.expr || '').slice(0, 200).trim();
  if (!expr) return;
  const label = String(m.label || '').slice(0, 60).trim();
  const full = label ? `${expr} ${label}` : expr;
  if (App.state.isHost) App.dice.gmRoll(full, 'public');
  else App.dice.playerRoll(full, 'public');
};

export class Ficha {
  constructor() { this._ov = null; this._frame = null; this._onMsg = null; this._helloEmpty = false; }

  // ---------- painel ----------
  _open({ mode, title, onMsg, importBtn = false }) {
    this.close();
    const frame = el('iframe', { class: 'ficha-frame', title: 'Ficha de personagem' });
    frame.src = 'ficha/index.html?mode=' + mode;
    const ov = el('div', { class: 'overlay ficha-ov' },
      el('div', { class: 'modal ficha-modal' },
        el('div', { class: 'row spread ficha-head' },
          el('h3', {}, title),
          el('div', { class: 'row' },
            importBtn ? el('button', { class: 'btn small', title: 'Carregar um JSON exportado pela ficha standalone', onclick: async () => { const d = await this._readJSON(); if (d) this._post({ t: 'ficha.load', data: d }); } }, svgIcon('upload', 13), ' Importar…') : null,
            mode === 'own' ? el('button', { class: 'btn small', title: 'Abrir a ficha numa guia própria (ela continua standalone)', onclick: () => window.open('ficha/index.html', '_blank') }, svgIcon('external', 13), ' Guia própria') : null,
            el('button', { class: 'ibtn mclose', title: 'Fechar', 'aria-label': 'Fechar ficha', onclick: () => this.close() }, svgIcon('cross', 16)))),
        frame));
    ov.addEventListener('click', (e) => { if (e.target === ov) this.close(); });
    document.body.appendChild(ov);
    const fn = (ev) => {
      if (!frame.isConnected) { this.close(); return; }
      if (ev.source !== frame.contentWindow) return; // só a ficha desta janela
      onMsg(ev.data || {});
    };
    window.addEventListener('message', fn);
    this._ov = ov; this._frame = frame; this._onMsg = fn; this._helloEmpty = false;
  }
  _post(m) { try { this._frame?.contentWindow?.postMessage(m, '*'); } catch (e) {} }
  isOpen() { return !!(this._ov && this._ov.isConnected); }

  // resultado de dado por cima da ficha: o painel da ficha cobre o histórico e o popup da mesa,
  // então quem rola pela ficha precisa ver o resultado aqui (total + dado mais alto e mais baixo)
  onRoll(r) {
    const modal = this._ov?.querySelector('.ficha-modal');
    if (!modal || !r) return;
    let stack = modal.querySelector('.ficha-rolls');
    if (!stack) { stack = el('div', { class: 'ficha-rolls', 'aria-live': 'polite' }); modal.appendChild(stack); }
    const st = rollStats(r);
    const dice = (r.detail || []).filter(p => p.kind === 'dice').map(p => p.rolls.map(x => el('span', { class: `fr-die ${x.kept ? '' : 'drop'}` }, String(x.v))));
    const card = el('div', { class: `ficha-roll ${r.nat20 ? 'nat20' : ''} ${r.nat1 ? 'nat1' : ''}` },
      el('div', { class: 'fr-who' }, `${r.roller}${r.label ? ' — ' + r.label : ''}`, el('span', { class: 'fr-expr' }, r.expr)),
      el('div', { class: 'fr-main' },
        el('div', { class: 'fr-total' }, String(r.total)),
        st && st.n > 1 ? el('div', { class: 'fr-hilo' },
          el('div', { class: 'fr-hi' }, el('small', {}, 'alto'), String(st.hi)),
          el('div', { class: 'fr-lo' }, el('small', {}, 'baixo'), String(st.lo))) : null),
      dice.length ? el('div', { class: 'fr-dice' }, dice.flat()) : null);
    stack.prepend(card);
    while (stack.children.length > 3) stack.lastChild.remove();
    setTimeout(() => { card.classList.add('out'); setTimeout(() => card.remove(), 400); }, 7000);
  }
  close() {
    if (this._onMsg) window.removeEventListener('message', this._onMsg);
    this._ov?.remove();
    this._ov = null; this._frame = null; this._onMsg = null; this._helloEmpty = false;
  }

  // ---------- jogador: a própria ficha (navegador dele), sincroniza com o mestre ----------
  openOwn() {
    if (App.state.isHost) { App.ui?.toast('A ficha local é dos jogadores — use o menu do jogador para ver a dele.', 'info'); return; }
    const me = (App.state.view?.players || []).find(p => p.own);
    if (!me) { App.ui?.toast('Espectador não tem ficha.', 'warn'); return; }
    this._open({
      mode: 'own', title: 'Minha ficha',
      onMsg: (m) => {
        if (m.t === 'ficha.hello') {
          this._helloEmpty = !!m.empty;
          if (m.empty) App.net.send({ k: 'sheet.get' }); // navegador vazio: pega a ficha guardada no mestre, se houver
        } else if (m.t === 'ficha.change') {
          App.net.send({ k: 'sheet.sync', sheet: m.data });
        } else if (m.t === 'ficha.roll') rollFromSheet(m);
      },
    });
  }
  // o mestre devolveu a ficha guardada (sheet.data) — carrega só se o navegador local estava vazio
  onHostSheet(sheet) { if (this._frame && this._helloEmpty && sheet) this._post({ t: 'ficha.load', data: sheet }); }

  // ---------- mestre: ver/editar a ficha guardada de um jogador ----------
  openView(playerId) {
    const rec = App.state.campaign.players.find(p => p.id === playerId);
    if (!rec) { App.ui?.toast('Jogador não encontrado.', 'warn'); return; }
    this._open({
      mode: 'view', title: `Ficha — ${rec.name}`, importBtn: true,
      onMsg: (m) => {
        if (m.t === 'ficha.hello') this._post({ t: 'ficha.init', data: rec.sheet || null });
        else if (m.t === 'ficha.change') {
          if (App.state.hostSheetSync(playerId, m.data)) App.ui?.toast(`Ficha de ${rec.name} atualizada (barras PV/PD seguem a ficha).`, 'ok', 1800);
          else App.ui?.toast('Ficha inválida ou grande demais.', 'warn');
        } else if (m.t === 'ficha.roll') rollFromSheet(m);
      },
    });
  }

  // ---------- mestre: importar JSON para um jogador ----------
  async importFor(playerId) {
    const rec = App.state.campaign.players.find(p => p.id === playerId);
    if (!rec) return;
    const data = await this._readJSON();
    if (!data) return;
    if (!App.state.hostSheetSync(playerId, data)) { App.ui?.toast('Ficha inválida ou grande demais (retrato embutido?). Exporte sem retrato ou menor.', 'warn', 6000); return; }
    App.ui?.toast(`Ficha de ${rec.name} importada; barras PV/PD criadas/atualizadas.`, 'ok');
    this.openView(playerId);
  }

  // ---------- mestre: importar JSON para um token (barras PV/PD no token) ----------
  async applyToToken(tok) {
    const data = await this._readJSON();
    if (!data) return;
    const sheet = sanitizeSheet(data);
    if (!sheet) { App.ui?.toast('Ficha inválida ou grande demais.', 'warn'); return; }
    tok.sheet = sheet;
    tokenBarsFromSheet(tok, sheet);
    App.state.hostUpdateTokens([tok]);
    App.ui?.toast(`Ficha aplicada a "${tok.name}" — barras PV/PD no token.`, 'ok');
    this.openToken(tok);
  }
  openToken(tok) {
    this._open({
      mode: 'view', title: `Ficha — ${tok.name}`, importBtn: true,
      onMsg: (m) => {
        if (m.t === 'ficha.hello') this._post({ t: 'ficha.init', data: tok.sheet || null });
        else if (m.t === 'ficha.change') {
          const sheet = sanitizeSheet(m.data);
          if (sheet) { tok.sheet = sheet; tokenBarsFromSheet(tok, sheet); App.state.hostUpdateTokens([tok]); App.ui?.toast(`Ficha de "${tok.name}" atualizada.`, 'ok', 1800); }
          else App.ui?.toast('Ficha inválida ou grande demais.', 'warn');
        } else if (m.t === 'ficha.roll') rollFromSheet(m);
      },
    });
  }

  // lê um .json exportado pela ficha standalone; resolve null se cancelado/inválido
  _readJSON() {
    return new Promise((res) => {
      const inp = el('input', { type: 'file', accept: 'application/json,.json' });
      inp.addEventListener('change', () => {
        const f = inp.files && inp.files[0];
        if (!f) return res(null);
        const r = new FileReader();
        r.onload = () => {
          try {
            const v = JSON.parse(r.result);
            if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('não é uma ficha');
            res(v);
          } catch (e) { App.ui?.toast('Arquivo JSON inválido — use o Exportar da ficha.', 'warn'); res(null); }
        };
        r.onerror = () => res(null);
        r.readAsText(f);
      });
      inp.click();
    });
  }
}

// barras do token derivadas da ficha (barras de token são visíveis só ao mestre)
export function tokenBarsFromSheet(tok, sheet) {
  const norm = (t) => String(t || '').trim().toLowerCase().replace(/\s+/g, '');
  tok.bars = tok.bars || [];
  const sync = (key, cur, max, color) => {
    if (!max && !cur) return;
    let b = tok.bars.find(x => norm(x.title) === key);
    if (!b) { b = { id: uid('bar'), title: key.toUpperCase(), color, current: 0, max: 10, allowOver: false }; tok.bars.push(b); }
    b.max = Math.max(1, Math.round(+max || 10) || 10);
    b.current = Math.max(0, Math.min(Math.round(+cur || 0), b.max));
  };
  sync('pv', sheet.pv?.cur, sheet.pv?.max, '#e74c3c');
  sync('pd', sheet.pd?.cur, sheet.pd?.max, '#3498db');
}
