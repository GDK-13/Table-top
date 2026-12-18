import { detectGrid, normOff as gridNormOff } from './grid.js';
// ui.js — interface: lobby, tela de entrada, barras, painéis, menus e diálogos
import { App, el, escapeHtml, clamp, COLORS8, uid, deepClone, formatClock } from './util.js';
import { CONDITIONS, newTorch } from './tokens.js';
import { WALL_KINDS, ISO_LEVELS } from './walls.js';
import { BAR_PRESETS } from './resources.js';
import { rollStats } from './dice.js';
import { svgIcon } from './icons.js';
import { AMB_MODES, ambModeTip } from './audio.js';

const $ = (sel) => document.querySelector(sel);
const auIcon = svgIcon; // o painel de áudio usa a mesma biblioteca de ícones

const normQ = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

export class UI {
  constructor() {
    this.root = $('#ui');
    this._toasts = [];
    this._lastRolls = [];
  }

  // ================= base =================
  toast(msg, type = 'info', ms = 2600) {
    let host = document.getElementById('toasts');
    if (!host) { host = el('div', { id: 'toasts' }); (this.root || document.body).appendChild(host); }
    const t = el('div', { class: `toast ${type}` }, svgIcon({ info: 'infocircle', ok: 'checkcircle', warn: 'alert', err: 'xcircle' }[type] || 'infocircle', 16), el('span', { class: 'toast-txt' }, msg));
    host.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 350); }, ms);
  }
  confirm(msg) {
    return new Promise((res) => {
      const ov = el('div', { class: 'overlay' },
        el('div', { class: 'modal' },
          el('p', {}, msg),
          el('div', { class: 'row' },
            el('button', { class: 'btn', onclick: () => { ov.remove(); res(false); } }, 'Cancelar'),
            el('button', { class: 'btn primary', onclick: () => { ov.remove(); res(true); } }, 'Confirmar'))));
      ov.addEventListener('click', (e) => { if (e.target === ov) { ov.remove(); res(false); } });
      document.body.appendChild(ov);
    });
  }
  promptText(title, def = '', hint = '') {
    return new Promise((res) => {
      const inp = el('input', { class: 'inp', value: def });
      const ov = el('div', { class: 'overlay' },
        el('div', { class: 'modal' },
          el('h3', {}, title),
          hint ? el('p', { class: 'hint' }, hint) : null,
          inp,
          el('div', { class: 'row' },
            el('button', { class: 'btn', onclick: () => { ov.remove(); res(null); } }, 'Cancelar'),
            el('button', { class: 'btn primary', onclick: () => { ov.remove(); res(inp.value); } }, 'OK'))));
      ov.addEventListener('click', (e) => { if (e.target === ov) { ov.remove(); res(null); } });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { ov.remove(); res(inp.value); } });
      document.body.appendChild(ov);
      setTimeout(() => inp.focus(), 30);
    });
  }
  modal(title, bodyEl, actions = []) {
    const ov = el('div', { class: 'overlay' },
      el('div', { class: 'modal lg' },
        el('div', { class: 'row spread' }, el('h3', {}, title), el('button', { class: 'ibtn mclose', title: 'Fechar', 'aria-label': 'Fechar', onclick: () => ov.remove() }, svgIcon('cross', 16))),
        bodyEl,
        actions.length ? el('div', { class: 'row end', style: { marginTop: '10px' } }, ...actions) : null));
    ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
    document.body.appendChild(ov);
    return ov;
  }
  closeMenus() { document.querySelectorAll('.ctx-menu').forEach(m => m.remove()); }

  // ================= lobby do mestre =================
  buildLobby() {
    this.root.innerHTML = '';
    const storedRadmin = localStorage.getItem('radminIp') || '';
    const roomName = el('input', { class: 'inp', value: localStorage.getItem('tableName') || 'Mesa de RPG', maxlength: 60 });
    const radminIp = el('input', { class: 'inp', placeholder: 'Ex.: 26.12.34.56 (IP mostrado no app Radmin)', value: storedRadmin });
    const vpnOnly = el('input', { type: 'checkbox' });
    const manual = el('input', { type: 'checkbox' });
    vpnOnly.checked = localStorage.getItem('vpnOnly') === '1';
    manual.checked = localStorage.getItem('manualRoom') === '1';
    const status = el('p', { class: 'hint' });
    const current = el('p', { class: 'hint', 'aria-live': 'polite' });
    // mostra qual campanha será aberta e traz o nome dela para o campo
    const refresh = () => {
      const c = App.state.campaign;
      if (!c) { current.textContent = 'Nenhuma campanha salva: será criada uma nova.'; return; }
      const n = c.scenes?.length || 0;
      current.textContent = `Campanha atual: ${c.name} (${n} ${n === 1 ? 'cena' : 'cenas'})`;
      if (c.name && c.name !== 'Nova campanha') roomName.value = c.name;
    };
    this.refreshLobby = refresh;
    const pick = (isNew, silent) => App.main.chooseCampaign(isNew, silent).then(refresh);
    const go = el('button', { class: 'btn primary big', onclick: start }, 'Criar sala');
    const ipWarn = el('p', { class: 'hint warn-text', 'aria-live': 'polite' });
    const checkIp = () => {
      const v = radminIp.value.trim();
      const ok = /^(\d{1,3}\.){3}\d{1,3}$/.test(v) && v.split('.').every(n => Number(n) <= 255);
      ipWarn.textContent = v && !ok ? 'Esse IP parece incompleto. O formato é como 26.12.34.56.'
        : !v && vpnOnly.checked ? 'Com "Somente VPN", preencha o IP do Radmin.' : '';
    };
    radminIp.addEventListener('input', checkIp);
    vpnOnly.addEventListener('change', checkIp);
    checkIp();
    async function start() {
      go.disabled = true;
      status.textContent = 'Criando sala…';
      localStorage.setItem('radminIp', radminIp.value.trim());
      localStorage.setItem('tableName', roomName.value.trim());
      localStorage.setItem('vpnOnly', vpnOnly.checked ? '1' : '0');
      localStorage.setItem('manualRoom', manual.checked ? '1' : '0');
      App.main.startHost({
        name: roomName.value.trim() || 'Mesa de RPG',
        radminIp: radminIp.value.trim(),
        vpnOnly: vpnOnly.checked,
        manual: manual.checked,
      }).catch(() => { status.textContent = 'Não foi possível criar a sala. Verifique a internet (o broker de sinalização precisa estar acessível).'; go.disabled = false; });
    }
    const card = el('div', { class: 'lobby' },
      el('h1', {}, 'VTT Pessoal'),
      el('p', { class: 'hint' }, 'Mestre — crie a sala e compartilhe o link com os jogadores.'),
      el('label', {}, 'Nome da mesa'), roomName,
      el('label', {}, 'Campanha'),
      el('div', { class: 'row' },
        el('button', { class: 'btn', onclick: () => pick(true) }, 'Nova'),
        el('button', { class: 'btn', onclick: () => pick(false) }, 'Continuar salva'),
        el('button', { class: 'btn', onclick: () => App.main.importCampaign() }, 'Importar .vtt.zip'),
      ),
      current,
      el('label', {}, 'Rede Radmin VPN (opcional, Windows)'),
      radminIp,
      ipWarn,
      el('label', { class: 'chk' }, vpnOnly, ' Somente VPN (desliga o STUN)'),
      el('label', { class: 'chk' }, manual, ' Sala sem broker (sinalização manual por código)'),
      status, go,
      el('p', { class: 'hint' }, 'O navegador não descobre sozinho o IP do Radmin; cole o IP exibido no app Radmin.'),
    );
    card.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && !go.disabled) start(); });
    this.root.appendChild(card);
    pick(false, true).then(() => { if (matchMedia('(pointer: fine)').matches) roomName.select(); });
  }

  showRoomReady(roomId, manual) {
    const base = location.origin + location.pathname;
    const join = `${base}#/join/${roomId}`;
    const watch = `${base}#/watch/${roomId}`;
    const copy = async (txt) => {
      try { await navigator.clipboard.writeText(txt); this.toast('Copiado!', 'ok', 1200); }
      catch { this.toast('Não deu para copiar. Selecione o link e copie manualmente.', 'err'); }
    };
    const selectAll = (e) => e.target.select();
    const body = el('div', {},
      el('p', { class: 'hint' }, 'Sala criada. Compartilhe os links:'),
      el('label', {}, 'Jogadores'),
      el('div', { class: 'row' }, el('input', { class: 'inp grow', readonly: true, value: join, onclick: selectAll }), el('button', { class: 'btn', onclick: () => copy(join) }, 'Copiar')),
      el('label', {}, 'Espectadores (visão do Grupo, sem controlar)'),
      el('div', { class: 'row' }, el('input', { class: 'inp grow', readonly: true, value: watch, onclick: selectAll }), el('button', { class: 'btn', onclick: () => copy(watch) }, 'Copiar')),
      el('button', { class: 'btn', onclick: () => copy(`Entre na mesa "${App.state.campaign.name}": ${join}`) }, 'Copiar convite com o nome da mesa'),
      manual ? el('p', { class: 'hint warn-text' }, 'Modo sem broker: gere um código para cada jogador no painel "Testar conexão" durante a mesa.') : null,
    );
    const openAction = App.render
      ? el('button', { class: 'btn primary', onclick: () => document.querySelectorAll('.overlay').forEach(o => o.remove()) }, 'Continuar')
      : el('button', { class: 'btn primary', onclick: () => App.main.openTable() }, 'Abrir mesa');
    this.modal('Sala pronta', body, [openAction]);
  }

  // ================= tela de entrada do jogador =================
  buildJoinScreen(role = 'player') {
    this.root.innerHTML = '';
    const name = el('input', { class: 'inp big', placeholder: 'Seu nome', value: localStorage.getItem('playerName') || '' });
    const status = el('p', { class: 'hint' });
    const manualBox = el('textarea', { class: 'inp mono', placeholder: 'Cole aqui o código do mestre (modo sem broker, se aplicável)', rows: 3 });
    const manualRow = el('div', { class: 'col hidden' },
      el('label', {}, 'Código do mestre'), manualBox,
      el('button', { class: 'btn', onclick: manualConnect }, 'Conectar por código'));
    const enter = el('button', { class: 'btn primary big', onclick: () => join() }, 'Entrar na mesa');
    const manualToggle = el('button', { class: 'btn small ghost', onclick: () => manualRow.classList.toggle('hidden') }, 'Tenho um código do mestre');
    const join = async () => {
      const nm = name.value.trim();
      if (!nm) { status.textContent = 'Digite seu nome.'; return; }
      localStorage.setItem('playerName', nm);
      enter.disabled = true;
      status.textContent = 'Conectando…';
      await App.main.joinAs(nm, role, { onStatus: (s, d) => { status.textContent = d || ({ connecting: 'Conectando…', open: 'Conectado!', closed: 'Reconectando…', error: 'Falha na conexão.' }[s] || ''); } });
    };
    async function manualConnect() {
      const code = manualBox.value.trim();
      if (!code) return;
      status.textContent = 'Gerando resposta…';
      try {
        const nm = name.value.trim() || 'Jogador';
        localStorage.setItem('playerName', nm);
        status.textContent = 'Conectando…';
        const answer = await App.main.manualJoin(nm, role, code);
        manualBox.value = '';
        status.textContent = 'Conectado! Envie o código de resposta ao mestre.';
        const ta = el('textarea', { class: 'inp mono', rows: 6, readonly: true }, answer);
        App.ui.modal('Código de resposta', el('div', { class: 'col' },
          el('p', { class: 'hint' }, 'Envie este código de volta ao mestre (qualquer chat).'),
          ta,
          el('button', { class: 'btn', onclick: () => { navigator.clipboard?.writeText(answer); App.ui.toast('Copiado!', 'ok'); } }, 'Copiar')));
      } catch (e) { status.textContent = 'Código inválido.'; }
    }
    const card = el('div', { class: 'lobby small' },
      el('h1', {}, role === 'spectator' ? 'Entrar como espectador' : 'Entrar na mesa'),
      el('p', { class: 'hint' }, 'Nada para instalar. O botão abaixo também libera o áudio da mesa.'),
      el('label', {}, 'Nome'), name,
      role === 'player' ? manualToggle : null,
      role === 'player' ? manualRow : null,
      enter, status,
      el('p', { class: 'hint' }, 'Celular e tablet usam a conexão pela internet; o modo Radmin VPN vale para computadores Windows na VPN.'),
    );
    this.root.appendChild(card);
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
  }

  // ================= montagem da mesa =================
  buildTable() {
    this.root.innerHTML = '';
    this.root.appendChild(el('div', { id: 'viewas-banner', class: 'banner hidden' }));
    this.root.appendChild(el('div', { id: 'break-banner', class: 'banner warn hidden' }));
    if (App.state.isHost) this.buildToolbar();
    this.buildSidePanel();
    this.buildBottomBar();
    this.root.appendChild(el('div', { id: 'toasts' }));
    this.root.appendChild(el('div', { id: 'sound-indicator' }));
    this.root.appendChild(el('div', { id: 'reactions-layer' }));
    if (App.state.isHost) { this.refreshScenes(); this.refreshTokensLib(); this.refreshHandouts(); this.refreshAudioPanel(); this.refreshDicePanel(); this.refreshChecklist(); this.refreshUndoButtons(); }
    this.refreshPlayers();
    this.refreshClock();
  }

  // ---------- barra de ferramentas (mestre) ----------
  buildToolbar() {
    const bar = el('div', { id: 'toolbar', class: 'toolbar dock' });
    const btn = (id, label, title, onclick, cls = '') => el('button', { id: `tool-${id}`, class: `tbtn ${cls}`, title, 'data-tip': title.replace(/\s*\(.*$/, ''), 'aria-label': title, onclick }, label);
    const setTool = (t) => {
      App.input.tool = t;
      bar.querySelectorAll('.tbtn').forEach(b => b.classList.remove('active'));
      const map = { select: 'select', pan: 'pan', ruler: 'ruler', 'tpl-circle': 'tpl', 'tpl-cone': 'tpl', 'tpl-square': 'tpl', wall: 'wall', fog: 'fog', note: 'note' };
      const b = bar.querySelector(`#tool-${map[t] || t}`) || bar.querySelector(`#tool-${t}`);
      if (b) b.classList.add('active');
      this.refreshSubtools();
    };
    this._setTool = setTool;

    bar.append(
      btn('undo', svgIcon('undo'), 'Desfazer (Ctrl+Z)', () => App.undo.undo()),
      btn('redo', svgIcon('redo'), 'Refazer (Ctrl+Shift+Z)', () => App.undo.redo()),
      el('span', { class: 'tsep' }),
      btn('select', svgIcon('select'), 'Selecionar / mover (arrasta tokens, clica portas)', () => setTool('select'), 'active'),
      btn('pan', svgIcon('pan'), 'Mover mapa (ou botão do meio / espaço + arrastar)', () => setTool('pan')),
      btn('ruler', svgIcon('ruler'), 'Régua (G alterna vértice/centro)', () => setTool('ruler')),
      btn('tpl', svgIcon('shapes'), 'Gabaritos de área', () => setTool('tpl-circle')),
      btn('wall', svgIcon('wall'), 'Paredes, portas, janelas e arcos', () => setTool('wall')),
      btn('fog', svgIcon('fog'), 'Pincel de névoa', () => setTool('fog')),
      btn('note', svgIcon('pencil'), 'Anotações do mestre', () => setTool('note')),
      btn('token', svgIcon('token'), 'Novo token (cria no centro da tela)', () => this.tokenDialog(null, App.render.screenToMap(innerWidth / 2, innerHeight / 2))),
      btn('torch', svgIcon('flame'), 'Nova tocha — ilumina a névoa para todos (cria no centro da tela)', () => this.tokenDialog(null, App.render.screenToMap(innerWidth / 2, innerHeight / 2), false, 'torch')),
      btn('emitter', svgIcon('music'), 'Novo emissor de som — sempre oculto para os jogadores (cria no centro da tela)', () => this.tokenDialog(null, App.render.screenToMap(innerWidth / 2, innerHeight / 2), false, 'source')),
      el('span', { class: 'tsep' }),
      btn('lock', svgIcon('lock'), 'Travar/destravar seleção (L)', () => { App.tokens.selectedTokens().forEach(t => App.undo.toggleLockToken(t.id)); }),
      btn('viewas', svgIcon('eye'), 'Ver como… (V)', () => this.cycleViewAs()),
    );
    const sub = el('div', { id: 'subtools', class: 'subtools hidden' });
    this.root.appendChild(bar);
    this.root.appendChild(sub);
    this._sub = sub;
    setTool('select');
  }

  refreshSubtools() {
    const sub = this._sub; if (!sub) return;
    sub.innerHTML = '';
    sub.classList.add('hidden');
    const t = App.input.tool;
    const chip = (label, opts, cur, cb) => {
      const wrap = el('div', { class: 'chiprow' }, el('span', { class: 'chiplabel' }, label));
      for (const [v, txt] of opts) {
        wrap.appendChild(el('button', { class: `chip ${cur === v ? 'on' : ''}`, onclick: () => { cb(v); this.refreshSubtools(); } }, txt));
      }
      return wrap;
    };
    if (t.startsWith('tpl')) {
      sub.classList.remove('hidden');
      sub.append(
        chip('Forma', [['tpl-circle', 'Círculo'], ['tpl-cone', 'Cone'], ['tpl-square', 'Cubo']], t, (v) => this._setTool(v)),
        el('p', { class: 'hint' }, 'Clique na origem e arraste. G alterna encaixe no vértice/centro. Fixe na lista de gabaritos.'),
      );
    } else if (t === 'wall') {
      sub.classList.remove('hidden');
      sub.append(
        chip('Tipo', [['wall', 'Parede'], ['door', 'Porta'], ['secret', 'Secreta'], ['window', 'Janela'], ['invisible', 'Invisível']], App.input.sub.wallKind, (v) => App.input.sub.wallKind = v),
        chip('Desenho', [['line', 'Linha'], ['poly', 'Poli-linha'], ['rect', 'Retângulo'], ['arc', 'Arco']], App.input.sub.wallMode, (v) => App.input.sub.wallMode = v),
        chip('Encaixe', [['free', 'Livre'], ['grid', 'Grade'], ['griddiag', 'Grade+diag']], App.walls.snapMode, (v) => App.walls.snapMode = v),
        chip('Ângulo', [['0', 'Livre'], ['15', '15°'], ['45', '45°']], String(App.walls.angleLock), (v) => App.walls.angleLock = +v),
        chip('Ímã', [['on', [svgIcon('check', 12), 'Ímã']], ['off', [svgIcon('cross', 12), 'Ímã']]], App.walls.magnet ? 'on' : 'off', (v) => App.walls.magnet = v === 'on'),
        el('p', { class: 'hint' }, 'Clique para pontos; Esc cancela; Enter/duplo clique fecha a poli-linha. Shift alterna o encaixe.'),
      );
    } else if (t === 'fog') {
      sub.classList.remove('hidden');
      const sc = App.state.scene();
      sub.append(
        chip('Ferramenta', [['brush', 'Pincel'], ['cells', 'Células'], ['rect', 'Retângulo'], ['poly', 'Polígono']], App.input.sub.fogShape, (v) => App.input.sub.fogShape = v),
        chip('Encaixe', [['1', 'Na grade'], ['0', 'Livre']], App.input.sub.fogSnap ? '1' : '0', (v) => App.input.sub.fogSnap = v === '1'),
        chip('Ação', [['reveal', 'Revelar'], ['cover', 'Cobrir']], App.input.sub.fogReveal ? 'reveal' : 'cover', (v) => App.input.sub.fogReveal = v === 'reveal'),
        chip('Pincel', [['1', '1 cel.'], ['2', '2'], ['3', '3'], ['5', '5']], String(App.input.sub.brushCells), (v) => App.input.sub.brushCells = +v),
        chip('Modo', [['manual', 'Manual'], ['auto', 'Automático'], ['mixed', 'Misto']], sc.fog.mode, (v) => { sc.fog.mode = v; App.state.markDirty(); App.fog.invalidate(true); }),
        chip('Escopo', [['shared', 'Compartilhada'], ['individual', 'Individual']], sc.fog.scope, (v) => { sc.fog.scope = v; App.state.markDirty(); App.fog.invalidate(true); }),
        chip('Bordas', [['1', 'Suaves'], ['0', 'Duras']], sc.fog.soft === false ? '0' : '1', (v) => { sc.fog.soft = v === '1'; App.state.markDirty(); App.fog.invalidate(true); }),
        el('div', { class: 'row' },
          el('button', { class: 'btn small', onclick: () => { const op = App.fog.revealAll(); App.undo.pushFog(op); } }, 'Revelar tudo'),
          el('button', { class: 'btn small', onclick: () => { const op = App.fog.coverAll(); App.undo.pushFog(op); } }, 'Cobrir tudo'),
        ),
      );
    } else if (t === 'note') {
      sub.classList.remove('hidden');
      sub.append(
        chip('Tipo', [['path', 'Desenho'], ['text', 'Texto']], App.input.sub.noteMode || 'path', (v) => App.input.sub.noteMode = v),
        el('button', { class: 'btn small warn', onclick: async () => { if (await this.confirm('Apagar todas as anotações do mestre nesta cena?')) { App.state.scene().notes = []; App.state.markDirty(); App.render.dirty(); } } }, 'Apagar anotações'),
      );
    }
  }
  refreshHint() { this.refreshSubtools(); }

  // ---------- painel lateral ----------
  buildSidePanel() {
    const isGm = App.state.isHost;
    const tabs = isGm
      ? [['scenes', 'map', 'Cenas'], ['tokens', 'circledot', 'Tokens'], ['handouts', 'image', 'Handouts'], ['audio', 'music', 'Áudio'], ['dice', 'dice', 'Dados'], ['tpl', 'shapes', 'Gabaritos'], ['conn', 'wifi', 'Conexão']]
      : [['dice', 'dice', 'Dados'], ['tpl', 'shapes', 'Gabaritos'], ['audio', 'music', 'Áudio'], ['notes', 'book', 'Notas']];
    let saved = null, savedTab = null;
    try { saved = localStorage.getItem('vtt-panel'); savedTab = localStorage.getItem('vtt-panel-tab'); } catch (e) {}
    const first = tabs.find(t => t[0] === savedTab) || tabs[0];
    const body = el('div', { class: 'sp-body tab-' + first[0] },
      el('div', { class: 'sp-title', id: 'sp-title' }, svgIcon(first[1], 16), first[2]),
      el('div', { class: 'tabpane', id: 'pane-scenes' }),
      el('div', { class: 'tabpane', id: 'pane-tokens' }),
      el('div', { class: 'tabpane', id: 'pane-handouts' }),
      el('div', { class: 'tabpane', id: 'pane-audio' }),
      el('div', { class: 'tabpane', id: 'pane-dice' }),
      el('div', { class: 'tabpane', id: 'pane-conn' }),
      el('div', { class: 'tabpane', id: 'pane-notes' }),
      el('div', { class: 'tabpane', id: 'pane-tpl' }),
    );
    const panel = el('div', { id: 'sidepanel', class: (isGm ? '' : 'player') + (saved === 'open' ? '' : ' collapsed') });
    const setCollapsed = (c) => { panel.classList.toggle('collapsed', c); try { localStorage.setItem('vtt-panel', c ? 'closed' : 'open'); } catch (e) {} };
    const select = (id, label) => {
      rail.querySelectorAll('.tab').forEach(t => t.classList.toggle('on', t.dataset.tab === id));
      body.className = `sp-body tab-${id}`;
      const ttl = body.querySelector('#sp-title');
      ttl.innerHTML = '';
      ttl.append(svgIcon((tabs.find(x => x[0] === id) || ['', 'circledot'])[1], 16), label);
      try { localStorage.setItem('vtt-panel-tab', id); } catch (e) {}
      this._onTab(id);
    };
    const rail = el('div', { class: 'sp-head' },
      el('button', { class: 'sp-toggle', title: 'Recolher / expandir o painel', 'data-tip': 'Painel', onclick: () => setCollapsed(!panel.classList.contains('collapsed')) }, svgIcon('panel', 18)),
      ...tabs.map(([id, icon, label]) => el('button', {
        class: `tab ${id === first[0] ? 'on' : ''}`, 'data-tab': id, title: label, 'data-tip': label,
        onclick: () => { // clicar numa aba recolhida abre; clicar na aba ativa de um painel aberto recolhe
          if (panel.classList.contains('collapsed')) { setCollapsed(false); select(id, label); }
          else if (body.classList.contains('tab-' + id)) setCollapsed(true);
          else select(id, label);
        } }, svgIcon(icon, 19))));
    panel.append(body, rail);
    this.root.appendChild(panel);
    this._onTab(first[0]);
  }
  _onTab(id) {
    if (id === 'scenes') this.refreshScenes();
    else if (id === 'tokens') this.refreshTokensLib();
    else if (id === 'handouts') this.refreshHandouts();
    else if (id === 'audio') this.refreshAudioPanel();
    else if (id === 'dice') this.refreshDicePanel();
    else if (id === 'conn') this.refreshChecklist();
    else if (id === 'notes') this.refreshNotes();
    else if (id === 'tpl') this.refreshTemplateList();
  }

  // ================= aba Cenas =================
  refreshScenes() {
    const pane = $('#pane-scenes'); if (!pane || !App.state.isHost) return;
    pane.innerHTML = '';
    const camp = App.state.campaign;
    const list = el('div', { class: 'scene-list' });
    camp.scenes.forEach((sc, i) => {
      const row = el('div', { class: `scene-row ${sc.id === camp.activeSceneId ? 'active' : ''}`, draggable: true, 'data-id': sc.id },
        el('button', { class: 'sc-name', title: sc.name, onclick: () => { camp.activeSceneId = sc.id; App.state.markDirty(); App.fog.resetMasks(); App.state.hostActivateScene(sc.id); this.refreshScenes(); } }, (i + 1) + '. ' + sc.name),
        el('span', { class: 'sc-flags' },
          sc.mapAsset ? svgIcon('map', 13) : null,
          sc.walls.length ? el('span', { class: 'sc-flag', title: `${sc.walls.length} segmentos de parede` }, svgIcon('wall', 13), String(sc.walls.length)) : null),
        el('button', { class: 'ibtn', title: 'Preparar (pré-carregar para os jogadores)', onclick: () => { App.state.hostPrepareScene(sc.id); this.toast(`Cena "${sc.name}" sendo enviada em segundo plano.`, 'ok'); } }, svgIcon('clouddownload', 16)),
        el('button', { class: 'ibtn', title: 'Renomear', onclick: async () => { const n = await this.promptText('Renomear cena', sc.name); if (n) { sc.name = n; App.state.markDirty(); this.refreshScenes(); } } }, svgIcon('pencil', 15)),
        el('button', { class: 'ibtn', title: 'Duplicar', onclick: () => { const c = structuredClone(sc); c.id = 'scene-' + Date.now().toString(36); c.name = sc.name + ' (cópia)'; camp.scenes.push(c); App.state.markDirty(); this.refreshScenes(); } }, svgIcon('copy', 15)),
        el('button', { class: 'ibtn warn', title: 'Excluir', onclick: async () => { if (camp.scenes.length <= 1) { this.toast('Precisa de ao menos uma cena.', 'warn'); return; } if (await this.confirm(`Excluir a cena "${sc.name}"?`)) { camp.scenes = camp.scenes.filter(s => s.id !== sc.id); if (camp.activeSceneId === sc.id) App.state.hostActivateScene(camp.scenes[0].id); App.state.markDirty(); this.refreshScenes(); } } }, svgIcon('trash', 15)),
      );
      row.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'scene:' + sc.id));
      row.addEventListener('dragover', (e) => e.preventDefault());
      row.addEventListener('drop', (e) => {
        e.preventDefault();
        const data = e.dataTransfer.getData('text/plain');
        if (data.startsWith('scene:')) {
          const from = camp.scenes.findIndex(s => s.id === data.slice(6));
          const to = camp.scenes.findIndex(s => s.id === sc.id);
          if (from >= 0 && to >= 0 && from !== to) { camp.scenes.splice(to, 0, camp.scenes.splice(from, 1)[0]); App.state.markDirty(); this.refreshScenes(); }
        }
      });
      list.appendChild(row);
    });
    const sc = App.state.scene();
    pane.append(
      el('div', { class: 'row' },
        el('button', { class: 'btn', onclick: async () => { const n = await this.promptText('Nome da nova cena', 'Nova cena'); if (n) { const s = (await import('./state.js')).newScene(n); camp.scenes.push(s); App.state.markDirty(); this.refreshScenes(); } } }, svgIcon('plus', 14), ' Cena'),
        el('button', { class: 'btn', onclick: () => this.mapDialog() }, svgIcon('image', 14), ' Mapa…'),
        el('button', { class: 'btn', onclick: () => this.gridDialog() }, svgIcon('settings', 14), ' Grade…'),
      ),
      list,
      el('h4', {}, 'Marcadores de câmera'),
      el('div', { id: 'markers' }),
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: async () => { const n = await this.promptText('Nome do marcador', 'Taverna'); if (n && sc.markers.length < 20) { sc.markers.push({ id: 'mk' + Date.now(), name: n, x: App.render.cam.x, y: App.render.cam.y, zoom: App.render.cam.zoom }); App.state.markDirty(); this.refreshScenes(); } } }, '+ Marcador (posição atual)'),
        el('button', { class: 'btn small', onclick: () => App.state.broadcast({ k: 'camera.pull', x: App.render.cam.x, y: App.render.cam.y, zoom: App.render.cam.zoom }) }, 'Puxar todos para cá'),
      ),
      el('p', { class: 'hint' }, 'Atalhos Alt+1…Alt+9 para os marcadores.'),
    );
    const mk = $('#markers');
    sc.markers.forEach((m, i) => {
      mk.appendChild(el('div', { class: 'row marker' },
        el('span', { class: 'grow' }, `${i < 9 ? 'Alt+' + (i + 1) + '  ' : ''}${m.name}`),
        el('button', { class: 'ibtn', title: 'Ir', onclick: () => App.render.panTo(m.x, m.y, m.zoom) }, svgIcon('arrowright', 15)),
        el('button', { class: 'ibtn', title: 'Puxar todos', onclick: () => App.state.broadcast({ k: 'camera.pull', x: m.x, y: m.y, zoom: m.zoom }) }, svgIcon('users', 15)),
        el('button', { class: 'ibtn warn', onclick: () => { sc.markers = sc.markers.filter(x => x.id !== m.id); App.state.markDirty(); this.refreshScenes(); } }, svgIcon('trash', 14)),
      ));
    });
  }

  mapDialog() {
    const sc = App.state.scene();
    const file = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', class: 'inp' });
    const status = el('p', { class: 'hint' }, `Mapa atual: ${sc.mapAsset ? 'definido' : 'nenhum'} — ${sc.mapW}×${sc.mapH}px`);
    file.addEventListener('change', async () => {
      const f = file.files[0]; if (!f) return;
      status.textContent = 'Processando…';
      const { resizeImageBlob } = await import('./util.js');
      const img = await resizeImageBlob(f, 4096, 'image/webp', 0.9);
      const rec = await App.storage.putAsset(img.blob, 'image', { name: f.name });
      sc.mapAsset = rec.hash; sc.mapW = img.w; sc.mapH = img.h;
      if (!sc.grid.size) sc.grid.size = Math.round(img.w / 30);
      App.state.markDirty();
      App.fog.resetMasks();
      App.state.hostPrepareScene(sc.id);
      App.render.fitMap();
      status.textContent = `Mapa: ${img.w}×${img.h}px (reduzido p/ celulares: automático)`;
      this.refreshScenes();
    });
    const remove = el('button', { class: 'btn warn', onclick: async () => { if (await this.confirm('Remover o mapa da cena?')) { sc.mapAsset = null; sc.mapW = sc.mapH = 0; App.fog.resetMasks(); App.state.markDirty(); App.state.hostPrepareScene(sc.id); App.render.dirty(); ov.remove(); } } }, 'Remover mapa'); // avisa os jogadores (antes só o mestre via a mudança)
    const ov = this.modal('Mapa da cena', el('div', { class: 'col' },
      el('p', { class: 'hint' }, 'PNG, JPG ou WebP. Acima de 4096 px é redimensionado automaticamente.'),
      file, status, remove));
  }

  // ---------- alinhar a grade ----------
  showGridAlignBar() {
    this.hideGridAlignBar();
    const bar = el('div', { class: 'align-bar', id: 'align-bar' },
      el('b', {}, 'Alinhar grade'),
      el('span', { class: 'align-info', id: 'align-info' }),
      el('span', { class: 'hint' }, 'Arraste para mover · Alt+roda ou + / − muda a célula · setas ajustam 1 px (Shift: 10)'),
      el('button', { class: 'btn', onclick: () => this.detectGridFromMap() }, 'Detectar'),
      el('button', { class: 'btn', onclick: () => { App.input.endGridAlign(); this.startGridCalibrate(); } }, '2 pontos'),
      el('button', { class: 'btn primary', onclick: () => App.input.endGridAlign() }, 'Concluir'));
    document.body.appendChild(bar);
    this.updateGridAlignBar();
  }
  hideGridAlignBar() { document.getElementById('align-bar')?.remove(); }
  updateGridAlignBar() {
    const i = document.getElementById('align-info'); if (!i) return;
    const g = App.state.scene().grid;
    i.textContent = `${g.size.toFixed(1)} px · deslocamento ${gridNormOff(g.offX, g.size).toFixed(0)}, ${gridNormOff(g.offY, g.size).toFixed(0)}`;
  }
  startGridCalibrate() {
    App.input._calibrate = { pts: [], n: null };
    this.promptText('Quantas células há entre os dois pontos?', '10').then(n => { if (App.input._calibrate) App.input._calibrate.n = parseFloat(n) || 10; });
  }
  async detectGridFromMap() { // procura a repetição das linhas no mapa e entra no modo de alinhar para o ajuste fino
    const sc = App.state.scene();
    if (!sc.mapAsset) { this.toast('Envie o mapa da cena primeiro.', 'warn'); return; }
    this.toast('Procurando a grade no mapa…', 'info');
    const img = await App.assets.getImage(sc.mapAsset);
    if (!img || !img.naturalWidth) { this.toast('Não consegui ler o mapa.', 'warn'); return; }
    const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(img, 0, 0, w, h);
    const px = cx.getImageData(0, 0, w, h).data, gray = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) gray[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
    const r = detectGrid(w, h, gray, { minSize: Math.max(10, 24 * k), maxSize: 400 * k });
    if (!r || r.confidence < 0.3) { this.toast('Não achei uma grade nítida neste mapa. Alinhe à mão (arraste) ou calibre com 2 pontos.', 'warn'); App.input.startGridAlign(); return; }
    const mapK = (sc.mapW || img.naturalWidth) / img.naturalWidth / k; // pixels analisados → pixels do mapa da cena
    const size = Math.round(r.size * mapK * 10) / 10;
    Object.assign(sc.grid, { size, offX: gridNormOff(r.offX * mapK, size), offY: gridNormOff(r.offY * mapK, size) });
    App.input._gridChanged();
    this.toast(`Grade detectada: ${size} px (confiança ${Math.round(r.confidence * 100)}%). Ajuste fino se precisar.`, 'ok');
    App.input.startGridAlign();
  }

  gridDialog() {
    const sc = App.state.scene(); const g = sc.grid;
    const num = (label, val, cb, step = 1) => {
      const i = el('input', { class: 'inp', type: 'number', value: val, step });
      i.addEventListener('input', () => { cb(parseFloat(i.value) || 0); App.state.markDirty(); App.render.dirty(); });
      return el('label', { class: 'gridrow' }, el('span', {}, label), i);
    };
    const unit = el('input', { class: 'inp', value: g.unit });
    unit.addEventListener('input', () => { g.unit = unit.value; App.state.markDirty(); });
    const cal = el('button', { class: 'btn', onclick: () => {
      this.toast('Clique em dois pontos distantes (cruzamento de grade) para calibrar.', 'info', 4000);
      ov.remove(); this.startGridCalibrate();
    } }, 'Calibrar (2 pontos)');
    const alignBtn = el('button', { class: 'btn primary', onclick: () => { ov.remove(); App.input.startGridAlign(); } }, 'Alinhar no mapa (arrastar)');
    const detectBtn = el('button', { class: 'btn', onclick: () => { ov.remove(); this.detectGridFromMap(); } }, 'Detectar automaticamente');
    const ov = this.modal('Grade', el('div', { class: 'col' },
      num('Tamanho da célula (px)', g.size, v => { g.size = Math.max(8, v); App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty(); }, 5),
      num('Deslocamento X (px)', g.offX, v => { g.offX = v; App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty(); }),
      num('Deslocamento Y (px)', g.offY, v => { g.offY = v; App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty(); }),
      el('label', { class: 'gridrow' }, el('span', {}, 'Unidade'), unit),
      num('Escala (unidades por célula)', g.scale, v => { g.scale = v || 1; App.state.markDirty(); App.state.broadcastGrid(); App.render.dirty(); }, 0.5),
      el('div', { class: 'row' }, alignBtn, detectBtn),
      cal,
      el('p', { class: 'hint' }, 'Padrão: 1 célula = 1,5 m. A calibragem mede dois pontos e ajusta o tamanho da célula.'),
    ));
  }

  // ================= aba Tokens (biblioteca) =================
  refreshTokensLib() {
    const pane = $('#pane-tokens'); if (!pane || !App.state.isHost) return;
    pane.innerHTML = '';
    const lib = App.state.campaign.tokenLib;
    const search = el('input', { class: 'inp', placeholder: 'Buscar por nome…', value: App.tokens.libFilter });
    search.addEventListener('input', () => { App.tokens.libFilter = search.value; this._refocusSearch = true; this.refreshTokensLib(); });
    const folderSel = el('select', { class: 'inp' }, el('option', { value: '' }, 'Todas as pastas'));
    lib.folders.forEach(f => folderSel.appendChild(el('option', { value: f.id, selected: App.tokens.libFolder === f.id ? true : null }, f.name)));
    folderSel.addEventListener('change', () => { App.tokens.libFolder = folderSel.value || null; this.refreshTokensLib(); });
    const grid = el('div', { class: 'token-grid' });
    for (const item of App.tokens.libSearch(search.value)) {
      const card = el('div', { class: 'token-card', draggable: true, title: item.name + ' — arraste para o mapa' },
        item.img ? el('img', { src: '', alt: '' }) : el('div', { class: 'tok-placeholder' }, item.type === 'torch' ? svgIcon('flame', 26) : item.type === 'source' ? svgIcon('music', 26) : (item.name[0] || '?')),
        el('span', { class: 'tok-name' }, item.name));
      if (item.img) App.assets.getUrl(item.img).then(u => { if (u) card.querySelector('img').src = u; });
      card.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', 'lib:' + item.id));
      card.addEventListener('click', () => { this.toast('Arraste o token da biblioteca até o mapa para criar uma cópia.', 'info'); });
      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.ctx(e.clientX, e.clientY,
          [['Editar', async () => { const n = await this.promptText('Nome', item.name); if (n) { item.name = n; App.state.markDirty(); this.refreshTokensLib(); } }],
           ['Mover para pasta…', () => this.moveLibItem(item, e.clientX + 120, e.clientY)],
           ['Excluir', async () => { if (await this.confirm(`Excluir "${item.name}" da biblioteca?`)) { App.tokens.libDeleteItem(item.id); this.refreshTokensLib(); } }]]);
      });
      grid.appendChild(card);
    }
    pane.append(
      el('div', { class: 'row' }, search, folderSel),
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: async () => { const n = await this.promptText('Nome da pasta', 'Monstros'); if (n) { App.tokens.libAddFolder(n); this.refreshTokensLib(); } } }, svgIcon('plus', 13), ' Pasta'),
        el('button', { class: 'btn small', onclick: async () => { const f = folderSel.value; if (f) { const fo = lib.folders.find(x => x.id === f); if (await this.confirm(`Excluir a pasta "${fo.name}"?`)) { App.tokens.libDeleteFolder(f); this.refreshTokensLib(); } } } }, svgIcon('trash', 13), ' Excluir pasta'),
      ),
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: () => this.tokenDialog(null) }, svgIcon('token', 14), ' Token na biblioteca'),
      ),
      el('div', { class: 'row' },
        el('button', { class: 'btn small', title: 'Token de luz: ilumina a névoa para todos, com efeito de fogo', onclick: () => this.tokenDialog(null, null, false, 'torch') }, svgIcon('flame', 14), ' Tocha'),
        el('button', { class: 'btn small', title: 'Toca sons constantes (loop ou repetição) com áudio direcional; sempre oculto para os jogadores', onclick: () => this.tokenDialog(null, null, false, 'source') }, svgIcon('music', 14), ' Emissor de som'),
      ),
      el('p', { class: 'hint' }, 'Arraste um card para o mapa (cópia com numeração automática) ou entre pastas aqui.'),
      grid,
    );
    // drop de pasta em card
    grid.querySelectorAll('.token-card').forEach(c => {
      c.addEventListener('dragover', (e) => e.preventDefault());
    });
    if (this._refocusSearch) { // a lista é redesenhada a cada tecla: devolve o foco ao campo de busca
      this._refocusSearch = false;
      search.focus(); search.setSelectionRange(search.value.length, search.value.length);
    }
  }
  moveLibItem(item, x = 120, y = 120) {
    const lib = App.state.campaign.tokenLib;
    const menu = lib.folders.map(f => [f.name, () => { item.folderId = f.id; App.state.markDirty(); this.refreshTokensLib(); }]);
    menu.push(['(sem pasta)', () => { item.folderId = null; App.state.markDirty(); this.refreshTokensLib(); }]);
    this.ctx(x, y, menu);
  }

  // ================= diálogo de token =================
  async tokenDialog(token, atPos = null, isLib = false, preset = null) {
    // preset: 'torch' | 'source' abrem o diálogo já configurados para tocha / emissor de som
    const base = { name: 'Novo token', nameVisible: true, img: null, size: 1, owners: [], visibility: 'visible', vision: 0, conditions: [], rotation: 0, arrow: false, auras: [], sounds: [], type: 'normal', locked: false };
    if (!token && preset === 'torch') Object.assign(base, { name: 'Tocha', size: 0.5, type: 'torch', nameVisible: false, torch: newTorch() });
    if (!token && preset === 'source') Object.assign(base, { name: 'Emissor de som', size: 0.5, type: 'source', nameVisible: false, sounds: [{ name: '', hash: null, volume: 1, range: 12, loop: true, auto: true, spatial: true, throughWalls: false }] });
    const t = token ? deepClone(token) : base;
    if (t.type === 'torch') t.torch = newTorch(t.torch);
    const players = App.state.campaign.players;
    const body = el('div', { class: 'col' });
    const nameInp = el('input', { class: 'inp', value: t.name });
    const sizeInp = el('select', { class: 'inp' }, ['0.5', '1', '2', '3'].map(s => el('option', { value: s, selected: String(t.size) === s ? true : null }, `${s}×${s}`)));
    const visSel = el('select', { class: 'inp' },
      el('option', { value: 'visible', selected: t.visibility === 'visible' }, 'Visível'),
      el('option', { value: 'hidden', selected: t.visibility === 'hidden' }, 'Oculto (só mestre)'),
      el('option', { value: 'los', selected: t.visibility === 'los' }, 'Revelado por linha de visão'));
    const visionInp = el('input', { class: 'inp', type: 'number', value: t.vision || 0, min: 0, step: 1 });
    const dimInp = el('input', { class: 'inp', type: 'number', value: t.visionDim || 0, min: 0, step: 1 });
    const nameVis = el('input', { type: 'checkbox', checked: t.nameVisible !== false ? true : null });
    const arrow = el('input', { type: 'checkbox', checked: t.arrow ? true : null });
    const rot = el('input', { class: 'inp', type: 'number', value: t.rotation || 0, step: 15 });
    const typeSel = el('select', { class: 'inp' },
      el('option', { value: 'normal', selected: t.type !== 'source' && t.type !== 'torch' }, 'Token comum'),
      el('option', { value: 'torch', selected: t.type === 'torch' }, 'Tocha (ilumina a névoa)'),
      el('option', { value: 'source', selected: t.type === 'source' }, 'Emissor de som (sempre oculto aos jogadores)'));
    const ownerBoxes = players.map(p => {
      const c = el('input', { type: 'checkbox', checked: (t.owners || []).includes(p.id) ? true : null });
      c.addEventListener('change', () => { const s = new Set(t.owners || []); c.checked ? s.add(p.id) : s.delete(p.id); t.owners = [...s]; });
      return el('label', { class: 'chk' }, c, ' ' + p.name);
    });
    const imgFile = el('input', { type: 'file', accept: 'image/*', class: 'inp' });
    let imgHash = t.img;
    const imgPrev = el('div', { class: 'img-prev' }, imgHash ? el('img', { src: await App.assets.getUrl(imgHash) }) : el('span', { class: 'hint' }, 'Sem imagem'));
    imgFile.addEventListener('change', async () => {
      const f = imgFile.files[0]; if (!f) return;
      const { resizeImageBlob } = await import('./util.js');
      const img = await resizeImageBlob(f, 512, 'image/webp', 0.85);
      const rec = await App.storage.putAsset(img.blob, 'image', { name: f.name });
      imgHash = rec.hash;
      imgPrev.innerHTML = ''; imgPrev.appendChild(el('img', { src: await App.assets.getUrl(imgHash) }));
    });
    // condições
    const condRow = el('div', { class: 'chiprow' });
    const drawConds = () => {
      condRow.innerHTML = '';
      for (const c of CONDITIONS) {
        const on = (t.conditions || []).some(x => x.label === c.label); // por rótulo: compatível com dados antigos (emoji)
        condRow.appendChild(el('button', { class: `chip ${on ? 'on' : ''}`, title: c.label, onclick: () => { t.conditions = t.conditions || []; on ? t.conditions = t.conditions.filter(x => x.label !== c.label) : t.conditions.push({ icon: c.icon, label: c.label }); drawConds(); } }, svgIcon(c.icon, 13), c.label));
      }
    };
    drawConds();
    // auras
    const auraList = el('div', { class: 'col' });
    const drawAuras = () => {
      auraList.innerHTML = '';
      t.auras = t.auras || [];
      t.auras.slice(0, 2).forEach((a, i) => {
        const r = el('input', { class: 'inp tiny', type: 'number', value: a.radius, min: 0.5, step: 0.5, title: 'raio em células' });
        r.addEventListener('input', () => a.radius = parseFloat(r.value) || 1);
        const col = el('input', { type: 'color', value: a.color || '#f1c40f' });
        col.addEventListener('input', () => a.color = col.value);
        const op = el('input', { class: 'inp tiny', type: 'number', value: Math.round((a.opacity ?? 0.25) * 100), min: 5, max: 100, step: 5, title: 'opacidade %' });
        op.addEventListener('input', () => a.opacity = (parseFloat(op.value) || 25) / 100);
        const view = el('select', { class: 'inp tiny' },
          el('option', { value: 'all', selected: a.view === 'all' }, 'Todos'),
          el('option', { value: 'owner', selected: a.view === 'owner' }, 'Dono+mestre'),
          el('option', { value: 'gm', selected: a.view === 'gm' }, 'Só mestre'));
        view.addEventListener('change', () => a.view = view.value);
        const cut = el('input', { type: 'checkbox', checked: a.cutWalls ? true : null, title: 'cortar por paredes' });
        cut.addEventListener('change', () => a.cutWalls = cut.checked);
        auraList.appendChild(el('div', { class: 'row wrap' },
          el('span', { class: 'hint' }, `Aura ${i + 1}`), r, col, op, view,
          el('label', { class: 'chk', title: 'Cortar por paredes' }, cut, svgIcon('wall', 12)),
          el('button', { class: 'ibtn warn', onclick: () => { t.auras = t.auras.filter(x => x !== a); drawAuras(); } }, svgIcon('trash', 14))));
      });
      if (t.auras.length < 2) auraList.appendChild(el('button', { class: 'btn small', onclick: () => { t.auras.push({ radius: 2, color: '#f1c40f', opacity: 0.25, view: 'all', cutWalls: false }); drawAuras(); } }, svgIcon('plus', 13), ' Aura'));
    };
    drawAuras();
    // sons
    const sndList = el('div', { class: 'col' });
    const drawSounds = () => {
      sndList.innerHTML = '';
      t.sounds = t.sounds || [];
      t.sounds.slice(0, 4).forEach((s, i) => {
        const f = el('button', { class: 'btn tiny', onclick: async () => {
          const inp = el('input', { type: 'file', accept: 'audio/*' });
          inp.addEventListener('change', async () => {
            const file = inp.files[0]; if (!file) return;
            if (file.size > 2 * 1024 * 1024) { this.toast('Sons de token: máximo de 2 MB.', 'warn'); return; }
            try { const ctx = await App.audio.ensureCtx(); await ctx.decodeAudioData(await file.arrayBuffer()); } // confere se o navegador decodifica
            catch (e) { this.toast('Não consegui ler este áudio (use MP3, OGG ou WAV).', 'warn'); return; }
            const rec = await App.storage.putAsset(file, 'audio', { name: file.name });
            s.hash = rec.hash;
            drawSounds();
          });
          inp.click();
        } }, s.hash ? 'Trocar' : 'Arquivo…');
        const nm = el('input', { class: 'inp tiny', value: s.name || '', placeholder: `Som ${i + 1}` });
        nm.addEventListener('input', () => s.name = nm.value);
        const vol = el('input', { class: 'inp tiny', type: 'number', value: Math.round((s.volume ?? 1) * 100), min: 10, max: 100, step: 10 });
        vol.addEventListener('input', () => s.volume = (parseFloat(vol.value) || 100) / 100);
        const range = el('input', { class: 'inp tiny', type: 'number', value: s.range ?? 12, min: 1, step: 1, title: 'alcance em células' });
        range.addEventListener('input', () => s.range = parseFloat(range.value) || 12);
        const loop = el('input', { type: 'checkbox', checked: s.loop ? true : null });
        loop.addEventListener('change', () => s.loop = loop.checked);
        const spatial = el('input', { type: 'checkbox', checked: s.spatial !== false ? true : null });
        spatial.addEventListener('change', () => s.spatial = spatial.checked);
        const walls = el('input', { type: 'checkbox', checked: s.throughWalls ? true : null });
        walls.addEventListener('change', () => s.throughWalls = walls.checked);
        // automático: o som começa sozinho (ao ativar a cena / colocar o token) e só para quando o emissor é desligado
        const auto = el('input', { type: 'checkbox', checked: s.auto ? true : null });
        auto.addEventListener('change', () => s.auto = auto.checked);
        // repetição sem loop: a cada N–M segundos (sorteado) toca de novo — vale só para som automático e sem loop
        const repMin = el('input', { class: 'inp tiny', type: 'number', value: s.repeat?.min ?? '', min: 0, step: 1, placeholder: '0', title: 'Repetir a cada (mín., segundos) — vazio/0 = não repete' });
        const repMax = el('input', { class: 'inp tiny', type: 'number', value: s.repeat?.max ?? '', min: 0, step: 1, placeholder: '0', title: 'Repetir a cada (máx., segundos)' });
        const setRep = () => { const mn = Math.max(0, parseFloat(repMin.value) || 0), mx = Math.max(mn, parseFloat(repMax.value) || mn); if (mn > 0) s.repeat = { min: mn, max: mx }; else delete s.repeat; };
        repMin.addEventListener('input', setRep); repMax.addEventListener('input', setRep);
        const syncRep = () => { repMin.disabled = repMax.disabled = loop.checked; };
        loop.addEventListener('change', syncRep); syncRep();
        sndList.appendChild(el('div', { class: 'col' },
          el('div', { class: 'row wrap' }, el('span', { class: 'hint' }, `Som ${i + 1}`), nm, f,
            el('button', { class: 'ibtn warn', onclick: () => { t.sounds = t.sounds.filter(x => x !== s); drawSounds(); } }, svgIcon('trash', 14))),
          el('div', { class: 'row wrap' },
            el('label', { class: 'chk' }, vol, ' vol%'), el('label', { class: 'chk' }, range, ' alc'),
            el('label', { class: 'chk' }, loop, ' loop'), el('label', { class: 'chk' }, spatial, ' espacial'), el('label', { class: 'chk' }, walls, ' atravessa paredes')),
          el('div', { class: 'row wrap' },
            el('label', { class: 'chk', title: 'Toca sozinho ao ativar a cena e fica ligado até desligar o emissor' }, auto, ' automático'),
            el('span', { class: 'hint' }, 'repetir a cada'), repMin, el('span', { class: 'hint' }, '–'), repMax, el('span', { class: 'hint' }, 's (sem loop)'))));
      });
      if (t.sounds.length < 4) sndList.appendChild(el('button', { class: 'btn small', onclick: () => { t.sounds.push({ name: '', hash: null, volume: 1, range: 12, loop: t.type === 'source', auto: t.type === 'source', spatial: true, throughWalls: false }); drawSounds(); } }, svgIcon('plus', 13), ' Som'));
    };
    drawSounds();

    // barras do token (monstros/NPCs — só o mestre vê; sem limite de 4)
    const tbarList = el('div', { class: 'col' });
    const drawTBars = () => {
      tbarList.innerHTML = '';
      t.bars = t.bars || [];
      t.bars.forEach((b) => {
        const nm = el('input', { class: 'inp tiny w80', value: b.title });
        nm.addEventListener('change', () => { b.title = nm.value.slice(0, 16); });
        const col = el('input', { type: 'color', value: b.color || '#e74c3c' });
        col.addEventListener('change', () => { b.color = col.value; });
        const cur = el('input', { class: 'inp tiny w60', type: 'number', value: b.current });
        cur.addEventListener('change', () => { b.current = Math.round(+cur.value || 0); if (b.current > b.max && !b.allowOver) b.current = b.max; });
        const mx = el('input', { class: 'inp tiny w60', type: 'number', value: b.max });
        mx.addEventListener('change', () => { b.max = Math.round(+mx.value) || 1; });
        const over = el('input', { type: 'checkbox', checked: b.allowOver ? true : null, title: 'Permitir passar do máximo' });
        over.addEventListener('change', () => { b.allowOver = over.checked; });
        tbarList.appendChild(el('div', { class: 'row wrap bar-edit' },
          nm, col, cur, el('span', {}, '/'), mx,
          el('label', { class: 'chk', title: 'Permitir passar do máximo' }, over, svgIcon('plus', 12)),
          el('button', { class: 'ibtn warn', onclick: () => { t.bars = t.bars.filter(x => x !== b); drawTBars(); } }, svgIcon('trash', 14))));
      });
      tbarList.appendChild(el('button', { class: 'btn small', onclick: () => { t.bars.push({ id: uid('bar'), title: 'HP', color: '#e74c3c', current: 10, max: 10, allowOver: false }); drawTBars(); } }, svgIcon('plus', 13), ' Barra (visível só para o mestre)'));
    };
    drawTBars();

    // luz da tocha (só aparece no tipo Tocha)
    const T0 = t.torch || newTorch();
    const tOn = el('input', { type: 'checkbox', checked: T0.on !== false ? true : null });
    const tRad = el('input', { class: 'inp', type: 'number', value: T0.radius, min: 0, step: 0.5 });
    const tDim = el('input', { class: 'inp', type: 'number', value: T0.dim, min: 0, step: 0.5 });
    const tCol = el('input', { type: 'color', value: T0.color });
    const slider = (val, min, max, onv) => {
      const lab = el('span', { class: 'hint w40' }, Math.round(val * 100) + '%');
      const r = el('input', { type: 'range', min, max, step: 5, value: Math.round(val * 100), class: 'grow' });
      r.addEventListener('input', () => { lab.textContent = r.value + '%'; onv?.(+r.value / 100); });
      return { r, lab, row: el('div', { class: 'row' }, r, lab) };
    };
    const tInt = slider(T0.intensity, 10, 100), tFl = slider(T0.flicker, 0, 100);
    const torchBox = el('div', { class: 'col' },
      el('h4', {}, 'Luz da tocha'),
      el('label', { class: 'chk' }, tOn, ' Acesa'),
      el('label', {}, 'Raio de luz plena (células)'), tRad,
      el('label', {}, 'Penumbra: alcance extra com luz fraca (células)'), tDim,
      el('label', {}, 'Intensidade (brilho e quanto da névoa a luz limpa)'), tInt.row,
      el('label', {}, 'Oscilação do fogo (0% = luz firme)'), tFl.row,
      el('div', { class: 'row' }, el('span', { class: 'hint' }, 'Cor da chama'), tCol),
      el('p', { class: 'hint' }, 'A luz é cortada pelas paredes e vale para todos os jogadores (névoa automática ou mista). Dá para acender/apagar e ajustar a intensidade ao vivo selecionando o token.'));
    const sndHead = el('h4', {}, 'Sons (até 4; atalhos 1-4 com o token selecionado)');
    const syncType = () => {
      torchBox.style.display = typeSel.value === 'torch' ? '' : 'none';
      sndHead.textContent = typeSel.value === 'source' ? 'Sons do emissor (até 4) — marque "automático" para tocarem sozinhos' : 'Sons (até 4; atalhos 1-4 com o token selecionado)';
      t.type = typeSel.value; // novos sons nascem como loop/automático no emissor
    };
    typeSel.addEventListener('change', syncType);
    queueMicrotask(syncType);

    body.append(
      el('div', { class: 'row' },
        el('div', { class: 'col grow' },
          el('label', {}, 'Nome'), nameInp,
          el('label', { class: 'chk' }, nameVis, ' Nome visível a todos'),
          el('label', {}, 'Tamanho'), sizeInp,
          el('label', {}, 'Visibilidade'), visSel,
          el('label', {}, 'Visão com luz plena (células; 0 = não enxerga)'), visionInp,
          el('label', {}, 'Penumbra: alcance extra com luz fraca (células)'), dimInp,
          el('label', { class: 'chk' }, arrow, ' Setinha de direção'), rot ? el('div', { class: 'row' }, el('span', { class: 'hint' }, 'Rotação'), rot) : null,
          el('label', {}, 'Tipo'), typeSel,
        ),
        el('div', { class: 'col' }, el('label', {}, 'Imagem'), imgFile, imgPrev),
      ),
      torchBox,
      el('h4', {}, 'Donos (jogadores que controlam)'),
      el('div', { class: 'row wrap' }, ownerBoxes.length ? ownerBoxes : el('span', { class: 'hint' }, 'Nenhum jogador conectado ainda.'),
        el('button', { class: 'btn tiny', onclick: () => { t.owners = []; ownerBoxes.forEach(b => b.querySelector('input').checked = false); } }, 'Limpar')),
      el('h4', {}, 'Condições'),
      condRow,
      el('h4', {}, 'Auras (até 2)'),
      auraList,
      sndHead,
      sndList,
      el('h4', {}, 'Barras (monstros/NPCs — só o mestre; sem limite de 4)'),
      tbarList,
    );
    const ov = this.modal(token ? `Token: ${t.name}` : preset === 'torch' ? 'Nova tocha' : preset === 'source' ? 'Novo emissor de som' : 'Novo token', body, [
      el('button', { class: 'btn', onclick: () => ov.remove() }, 'Cancelar'),
      el('button', { class: 'btn primary', onclick: async () => {
        t.name = nameInp.value.trim() || 'Token';
        t.nameVisible = nameVis.checked; t.size = parseFloat(sizeInp.value) || 1;
        t.visibility = visSel.value; t.vision = parseFloat(visionInp.value) || 0; t.visionDim = Math.max(0, parseFloat(dimInp.value) || 0);
        t.arrow = arrow.checked; t.rotation = parseFloat(rot.value) || 0; t.type = typeSel.value;
        t.img = imgHash;
        if (t.type === 'torch') t.torch = newTorch({ on: tOn.checked, radius: tRad.value, dim: tDim.value, intensity: tInt.r.value / 100, flicker: tFl.r.value / 100, color: tCol.value });
        else delete t.torch;
        if (token && t.type !== 'torch') delete token.torch;
        if (token) Object.assign(token, t); // só ao salvar (Cancelar descarta as edições)
        ov.remove();
        if (isLib) { App.state.markDirty(); this.refreshTokensLib(); return; }
        if (token) { App.state.hostUpdateTokens([token]); }
        else if (atPos) {
          const { newToken } = await import('./tokens.js');
          App.state.hostAddToken(newToken(atPos.x, atPos.y, t)); // push + broadcast + invalida névoa
        } else {
          App.tokens.libAddItem({ name: t.name, img: t.img, size: t.size, vision: t.vision, visionDim: t.visionDim, folderId: App.tokens.libFolder, nameVisible: t.nameVisible, visibility: t.visibility, arrow: t.arrow, rotation: t.rotation, type: t.type, conditions: t.conditions, auras: t.auras, sounds: t.sounds, bars: t.bars, torch: t.torch, emitOn: t.emitOn });
        }
        this.refreshTokensLib();
      } }, 'Salvar'),
    ]);
  }

  // ================= menus de contexto =================
  ctx(x, y, items) {
    this.closeMenus();
    const m = el('div', { class: 'ctx-menu' },
      items.filter(Boolean).map(([label, cb, cls, icon]) => el('button', { class: `ctx-item ${cls || ''}`, onclick: () => { this.closeMenus(); cb(); } }, icon ? svgIcon(icon, 16) : null, label)));
    document.body.appendChild(m);
    const r = m.getBoundingClientRect();
    m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
    m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  }

  tokenMenu(tok, x, y) {
    const isGm = App.state.isHost;
    if (isGm) {
      this.ctx(x, y, [
        ['Editar', () => this.tokenDialog(tok), null, 'pencil'],
        tok.type === 'torch' ? [tok.torch?.on === false ? 'Acender tocha' : 'Apagar tocha', () => this.toggleTorch(tok), null, 'flame'] : null,
        (tok.type === 'source' || (tok.sounds || []).some(x => x.auto)) ? [tok.emitOn === false ? 'Ligar emissor de som' : 'Desligar emissor de som', () => this.toggleEmitter(tok), null, 'music'] : null,
        ['Duplicar', () => App.tokens.duplicate([tok]), null, 'copy'],
        [tok.visibility === 'hidden' ? 'Mostrar' : 'Ocultar', () => { tok.visibility = tok.visibility === 'hidden' ? 'visible' : 'hidden'; App.state.hostUpdateTokens([tok]); }, null, tok.visibility === 'hidden' ? 'eye' : 'eyeoff'],
        [tok.locked ? 'Destravar' : 'Travar', () => App.undo.toggleLockToken(tok.id), null, tok.locked ? 'unlock' : 'lock'],
        ['Adicionar condição…', () => this.condMenu(tok), null, 'sparkles'],
        ['Auras…', () => this.tokenDialog(tok), null, 'sun'],
        ['Sons…', () => this.tokenDialog(tok), null, 'vol'],
        ['Na iniciativa', () => { App.initiative.gmAdd([tok.id]); this.toast('Adicionado à iniciativa.', 'ok'); }, null, 'star'],
        ['Importar ficha…', () => App.ficha.applyToToken(tok), null, 'upload'],
        tok.sheet ? ['Ver ficha…', () => App.ficha.openToken(tok), null, 'filetext'] : null,
        ['Excluir', async () => { if (await this.confirm(`Excluir ${tok.name}?`)) { App.undo.push({ label: 'excluir', undo: () => { App.state.scene().tokens.push(tok); App.state.broadcastToken(tok); }, redo: () => App.state.hostDeleteTokens([tok.id]) }); App.state.hostDeleteTokens([tok.id]); } }, 'warn', 'trash'],
      ]);
    } else {
      const mine = (tok.owners || []).includes(App.state.view.ownPlayerId);
      this.ctx(x, y, [
        mine ? ['Ouvir por aqui (sons)', () => App.net.send({ k: 'listener.set', tokenId: tok.id }), null, 'music'] : null,
        mine ? ['Editar barras…', () => this.barsDialog(), null, 'bars'] : null,
        ['Rolar d20', () => App.dice.playerRoll('d20', 'public'), null, 'dice'],
      ]);
    }
  }
  condMenu(tok) {
    const items = CONDITIONS.map(c => [c.label, () => { tok.conditions = tok.conditions || []; tok.conditions.push({ icon: c.icon, label: c.label }); App.state.hostUpdateTokens([tok]); }, null, c.icon]);
    this.ctx(innerWidth / 2 - 100, 120, items);
  }
  wallMenu(w, x, y) {
    if (w.lockedEdit) { this.ctx(x, y, [['Destravar edição', () => { w.lockedEdit = false; App.state.markDirty(); }, null, 'unlock']]); return; }
    const kindItems = Object.entries(WALL_KINDS).map(([k, v]) => [v.label, () => { w.kind = k; App.state.hostUpdateWall(w); }]);
    this.ctx(x, y, [
      ['Tipo', () => this.ctx(x + 120, y, kindItems), null, 'wall'],
      w.kind === 'door' || w.kind === 'secret' ? [w.state === 'open' ? 'Fechar' : 'Abrir', () => App.state.toggleDoor(w), null, w.state === 'open' ? 'doorclosed' : 'dooropen'] : null,
      (w.kind === 'door' || w.kind === 'secret') ? [w.state === 'locked' ? 'Destrancar' : 'Trancar', () => { w.state = w.state === 'locked' ? 'closed' : 'locked'; App.state.hostUpdateWall(w); }, null, w.state === 'locked' ? 'unlock' : 'lock'] : null,
      w.kind === 'secret' && !w.revealed ? ['Revelar porta secreta', () => { w.revealed = true; App.state.hostUpdateWall(w); }, null, 'eye'] : null,
      ['Isolamento sonoro…', () => this.ctx(x + 120, y, Object.entries(ISO_LEVELS).map(([k, v]) => [`${v.label} (${v.db} dB)`, () => { w.isolation = k; App.state.hostUpdateWall(w); }])), null, 'vol'],
      ['Dividir no meio', () => { App.walls.splitWall(w); App.state.hostUpdateWall(w); }, null, 'scissors'],
      ['Excluir', async () => { if (await this.confirm('Excluir segmento?')) { const before = App.state.scene().walls.slice(); App.state.hostDeleteWalls([w.id]); App.undo.pushWalls('excluir parede', before, App.state.scene().walls.slice()); } }, 'warn', 'trash'],
    ]);
  }
  mapMenu(p, x, y) {
    if (!App.state.isHost) return;
    this.ctx(x, y, [
      ['Novo token aqui', () => this.tokenDialog(null, p), null, 'token'],
      ['Nova tocha aqui', () => this.tokenDialog(null, p, false, 'torch'), null, 'flame'],
      ['Novo emissor de som aqui', () => this.tokenDialog(null, p, false, 'source'), null, 'music'],
      ['Rolar d20 (mestre)', () => App.dice.gmRoll('d20', 'public'), null, 'dice'],
      ['Ping', () => { App.state.broadcast({ k: 'ping', x: p.x, y: p.y }); App.render.addPing(p.x, p.y); }, null, 'crosshair'],
    ]);
  }
  selectWall(w) { App.ui.toast(`Segmento selecionado: ${WALL_KINDS[w.kind].label}. Botão direito para editar.`, 'info', 1800); }
  deselectWall() {}

  // ================= aba Handouts =================
  refreshHandouts() {
    const pane = $('#pane-handouts'); if (!pane || !App.state.isHost) return;
    pane.innerHTML = '';
    const list = App.state.campaign.handouts || [];
    const grid = el('div', { class: 'token-grid' });
    for (const h of list) {
      const card = el('div', { class: 'token-card' },
        el('img', { src: '', alt: '' }), el('span', { class: 'tok-name' }, h.name));
      App.assets.getUrl(h.hash).then(u => { if (u) card.querySelector('img').src = u; });
      card.addEventListener('click', () => this.handoutShowDialog(h));
      card.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.ctx(e.clientX, e.clientY, [
          ['Mostrar para todos', () => App.handouts.gmShow(h, null), null, 'eye'],
          ['Excluir', async () => { if (await this.confirm(`Excluir "${h.name}"?`)) { App.state.campaign.handouts = list.filter(x => x.id !== h.id); App.state.markDirty(); this.refreshHandouts(); } }, 'warn', 'trash'],
        ]);
      });
      grid.appendChild(card);
    }
    pane.append(
      el('div', { class: 'row' },
        el('button', { class: 'btn small', onclick: () => {
          const inp = el('input', { type: 'file', accept: 'image/*', multiple: true });
          inp.addEventListener('change', async () => { for (const f of inp.files) await App.handouts.gmUpload(f); });
          inp.click();
        } }, svgIcon('plus', 13), ' Imagem'),
        el('button', { class: 'btn small warn', onclick: () => App.handouts.gmClose() }, svgIcon('cross', 13), ' Encerrar handout'),
      ),
      el('p', { class: 'hint' }, 'A imagem só é enviada no momento de mostrar, e apenas aos escolhidos. Botão direito → destinatários.'),
      grid,
    );
  }
  handoutShowDialog(h) {
    const title = el('input', { class: 'inp', value: h.name });
    const caption = el('input', { class: 'inp', placeholder: 'Legenda (opcional)' });
    const targets = new Set();
    const all = el('input', { type: 'checkbox', checked: true });
    const boxes = [...App.state.participants.entries()].filter(([, p]) => p.role === 'player').map(([connId, p]) => {
      const c = el('input', { type: 'checkbox' });
      c.addEventListener('change', () => { if (c.checked) { all.checked = false; targets.add(connId); } else targets.delete(connId); });
      return el('label', { class: 'chk' }, c, ' ' + p.name);
    });
    all.addEventListener('change', () => { if (all.checked) { targets.clear(); boxes.forEach(b => { b.querySelector('input').checked = false; }); } });
    this.modal(`Mostrar: ${h.name}`, el('div', { class: 'col' },
      el('label', {}, 'Título'), title,
      el('label', {}, 'Legenda'), caption,
      el('h4', {}, 'Destinatários'),
      el('label', { class: 'chk' }, all, ' Todos os jogadores'),
      el('div', { class: 'row wrap' }, boxes.length ? boxes : el('span', { class: 'hint' }, 'Nenhum jogador conectado.')),
    ), [el('button', { class: 'btn primary', onclick: (e) => {
      e.target.closest('.overlay').remove();
      // "Todos" marcado (ou nada marcado) → null = envia a todos
      App.handouts.gmShow(h, all.checked || !targets.size ? null : [...targets], title.value, caption.value);
    } }, 'Mostrar')]);
  }

  // ================= aba Áudio (rádio) =================
  // v2: cartões colapsáveis (Tocando agora, Músicas, Efeitos, Mixagem, Transmissão, Sons de token)
  // com medidor por canal, mudo por barramento, volume por faixa, progresso e arrastar arquivos.
  _audioSecs() {
    if (!this._auSecs) { try { this._auSecs = JSON.parse(localStorage.getItem('vtt-audio-secs') || '{}') || {}; } catch (e) { this._auSecs = {}; } }
    return this._auSecs;
  }
  _audioSecToggle(key, card) {
    card.classList.toggle('closed');
    const secs = this._audioSecs();
    secs[key] = !card.classList.contains('closed');
    try { localStorage.setItem('vtt-audio-secs', JSON.stringify(secs)); } catch (e) {}
  }
  _auCard(key, title, icon, { right = null, tools = null, open = null } = {}) {
    const secs = this._audioSecs();
    const isOpen = open != null ? open : (key in secs ? !!secs[key] : true);
    const chev = auIcon('chev', 15); chev.classList.add('au-chev');
    const head = el('div', { class: 'au-head' }, icon, el('span', { class: 'au-ttl' }, title), right, tools, chev);
    const body = el('div', { class: 'au-body' });
    const card = el('div', { class: `au-card${key === 'player' ? ' au-card-player' : ''}${isOpen ? '' : ' closed'}` }, head, body);
    head.addEventListener('click', (e) => { if (e.target.closest('button')) return; this._audioSecToggle(key, card); });
    return { card, body };
  }
  // fader de mixagem: [ícone] rótulo · % · [M] + slider (+ VU opcional); duplo clique no rótulo restaura o padrão
  // max = valor de 100% do slider (p.ex. 2 = 0–200%, para ganho de microfone)
  _auFader({ label, icon, get, set, mute = null, meter = false, def = null, max = 1 }) {
    const top = Math.round(max * 100);
    const pct = el('span', { class: 'au-pct' }, Math.round(get() / max * 100) + '%');
    const slider = el('input', { type: 'range', min: 0, max: top, value: Math.round(get() / max * 100) });
    slider.addEventListener('input', () => { set(slider.value / 100); pct.textContent = slider.value + '%'; });
    const nameEl = el('span', { class: 'au-fname' }, label);
    if (def != null) {
      nameEl.title = 'Duplo clique restaura o padrão';
      nameEl.addEventListener('dblclick', () => { slider.value = Math.round(def / max * 100); set(def); pct.textContent = Math.round(def / max * 100) + '%'; });
    }
    const drawMute = () => {
      if (!muteBtn) return;
      const on = !!mute.get();
      muteBtn.classList.toggle('on', on);
      muteBtn.title = on ? 'Retomar' : 'Silenciar';
      muteBtn.innerHTML = '';
      muteBtn.appendChild(auIcon(on ? 'volx' : 'vol', 15));
    };
    let muteBtn = null;
    if (mute) {
      muteBtn = el('button', { class: 'au-mute' });
      drawMute();
      muteBtn.addEventListener('click', () => { mute.set(!mute.get()); drawMute(); });
    }
    const meterFill = el('span', { class: 'au-vu-fill' });
    const row = el('div', { class: 'au-fader' },
      el('div', { class: 'au-frow' }, icon, nameEl, pct, muteBtn),
      el('div', { class: 'au-fslide' }, slider),
      meter ? el('div', { class: 'au-vu' }, meterFill) : null);
    const sync = () => { const v = Math.round(clamp(get() / max, 0, 1) * top); slider.value = v; pct.textContent = v + '%'; drawMute(); };
    return { row, slider, pct, meterFill: meter ? meterFill : null, sync };
  }
  // painel em janela separada: botão no topo do painel de áudio (só na janela principal)
  _auPopRow() {
    if (!App.audioBridge?.openPop) return null;
    return el('div', { class: 'au-poprow' },
      el('span', { class: 'hint' }, 'Painel da mesa'),
      el('button', { class: 'btn tiny', title: 'Abrir este painel numa janela/aba separada — o áudio continua tocando na mesa', onclick: () => App.audioBridge.openPop() }, auIcon('external', 13), ' Janela separada'));
  }
  // cartão "Microfone" do painel do mestre (também renderizado na janela separada
  // pelo RemoteMic, que espelha os mesmos campos)
  _buildMicCard(R) {
    const M = App.mic;
    if (!M) return null;
    const micSwitch = el('button', { class: `au-switch${M.on ? ' on' : ''}`, role: 'switch', 'aria-label': 'Microfone', title: 'Ligar / desligar o microfone' });
    micSwitch.addEventListener('click', async () => { await M.toggle(); });
    const { card, body } = this._auCard('mic', 'Microfone', auIcon(M.on ? 'mic' : 'micoff', 16), { right: micSwitch, open: (this._audioSecs().mic ?? true) });
    // estado
    R.micState = el('span', { class: 'au-capstate' });
    // entrada (dispositivo) — VoiceMeeter Output aparece aqui depois da permissão
    R.micDevSel = el('select', { class: 'inp', title: 'Entrada de áudio — com VoiceMeeter, escolha "VoiceMeeter Output" (VAIO)' });
    R.micDevSel.addEventListener('change', () => M.setDevice(R.micDevSel.value || null));
    // ganho + medidor + mudo
    const gainF = this._auFader({ label: 'Ganho', icon: auIcon('mic', 15), get: () => M.gain, set: (v) => M.setGain(v), mute: { get: () => M.muted, set: (v) => M.setMute(v) }, meter: true, def: 1, max: 2 });
    R.micGainF = gainF;
    (R.meterFills.mic = []).push(gainF.meterFill);
    // monitor (ouvir a si mesmo)
    const monF = this._auFader({ label: 'Ouvir a si mesmo', icon: auIcon('phones', 15), get: () => M.monitor, set: (v) => M.setMonitor(v), def: 0 });
    R.micMonF = monF;
    // segurar para falar (útil com o mic no mudo)
    const ptt = el('button', { class: 'btn small au-ptt', title: 'Com o mic no mudo: segure este botão para falar' }, auIcon('mic', 14), ' Segurar para falar');
    ptt.addEventListener('pointerdown', (e) => { e.preventDefault(); ptt.classList.add('held'); M.pttDown(); });
    const pttUp = () => { ptt.classList.remove('held'); M.pttUp(); };
    ptt.addEventListener('pointerup', pttUp);
    ptt.addEventListener('pointerleave', pttUp);
    ptt.addEventListener('pointercancel', pttUp);
    // filtros do navegador (off = captura pura, o certo p/ VoiceMeeter)
    const mkOpt = (key, label, tip) => {
      const c = el('input', { type: 'checkbox' });
      c.checked = !!M.opts[key];
      c.addEventListener('change', () => M.setOpt(key, c.checked));
      return el('label', { class: 'chk', title: tip }, c, ' ' + label);
    };
    R.micOpts = [
      mkOpt('ec', 'Cancel. eco', 'Cancelamento de eco do navegador — deixe desligado para áudio já processado (VoiceMeeter/OBS)'),
      mkOpt('ns', 'Reduzir ruído', 'Supressão de ruído do navegador'),
      mkOpt('agc', 'AGC', 'Controle automático de ganho do navegador'),
    ];
    body.append(
      R.micState,
      el('div', { class: 'au-txrow stack' }, el('span', { class: 'au-fname' }, 'Entrada de áudio'), R.micDevSel),
      gainF.row,
      el('div', { class: 'row wrap' }, ptt),
      monF.row,
      el('div', { class: 'row wrap mic-opts' }, ...R.micOpts),
      el('p', { class: 'hint' }, 'VoiceMeeter: escolha “VoiceMeeter Output” na entrada e deixe os filtros desligados — o mix chega puro (com a música de lá junto, se quiser). Cada jogador ajusta o volume da sua voz no painel deles.'),
    );
    R.micSwitch = micSwitch;
    this._micSync(R);
    return { card };
  }
  // atualização leve do cartão de microfone (sem reconstruir o painel)
  _micSync(R) {
    const M = App.mic;
    if (!R?.micState || !M) return;
    R.micSwitch?.classList.toggle('on', !!M.on);
    if (R.micState) {
      const txt = !M.on ? (M.error ? M.error : 'Desligado') : `No ar · ${M.muted ? 'mudo' : 'aberto'}`;
      if (R.micState.textContent !== txt) R.micState.textContent = txt;
      R.micState.className = 'au-capstate' + (M.on ? ' on' : '') + (M.error && !M.on ? ' err' : '');
    }
    // opções do seletor de entrada
    if (R.micDevSel) {
      const sig = JSON.stringify([M.devices.map(d => [d.deviceId, d.label]), M.deviceId]);
      if (R.micDevSel._sig !== sig) {
        R.micDevSel._sig = sig;
        R.micDevSel.innerHTML = '';
        R.micDevSel.append(el('option', { value: '' }, 'Padrão do sistema'));
        for (const d of M.devices) R.micDevSel.append(el('option', { value: d.deviceId }, d.label));
        R.micDevSel.value = M.deviceId || '';
        if (R.micDevSel.value !== (M.deviceId || '')) R.micDevSel.value = '';
      }
    }
    R.micGainF?.sync();
    R.micMonF?.sync();
    R.micOpts?.forEach((lab, i) => { const c = lab.querySelector('input'); if (c) c.checked = !!M.opts[Object.keys(M.opts)[i]]; });
  }
  refreshAudioPanel() {
    const pane = $('#pane-audio'); if (!pane) return;
    if (!App.state.isHost) { this.refreshAudioClient(pane); return; }
    const A = App.audio;
    const scroll = pane.scrollTop || 0;
    pane.innerHTML = '';
    const R = this._audioRefs = { pane, meterFills: {} };
    const popRow = this._auPopRow();
    if (popRow) pane.append(popRow);
    if (!pane._auDropGuard) { // soltar arquivo fora dos cartões não pode abrir o arquivo no navegador
      pane._auDropGuard = true;
      pane.addEventListener('dragover', (e) => e.preventDefault());
      pane.addEventListener('drop', (e) => e.preventDefault());
    }
    const pick = (cb) => { const inp = el('input', { type: 'file', accept: 'audio/*', multiple: true }); inp.addEventListener('change', async () => { for (const f of inp.files) await cb(f); inp.value = ''; }); inp.click(); };
    const dropify = (body, cb) => { // arraste arquivos para adicionar
      body.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); body.classList.add('drop'); } });
      body.addEventListener('dragleave', (e) => { if (!body.contains(e.relatedTarget)) body.classList.remove('drop'); });
      body.addEventListener('drop', (e) => {
        e.preventDefault(); body.classList.remove('drop');
        for (const f of e.dataTransfer.files) if ((f.type && f.type.startsWith('audio')) || /\.(mp3|ogg|oga|wav|m4a|flac|opus|weba|webm)$/i.test(f.name)) cb(f);
      });
    };

    // ---------- Tocando agora ----------
    R.badge = el('span', { class: 'au-badge' });
    R.title = el('div', { class: 'au-now-title ellipsis' }, A.tracks[A.current]?.name || 'Nenhuma faixa');
    R.playBtn = el('button', { class: 'au-play', title: 'Tocar / pausar', onclick: () => (A.playing() ? A.pause() : (A.current >= 0 ? A.resume() : A.play(0))) });
    R.repeatBtn = el('button', { class: `au-tbtn tgl${A.repeat ? ' on' : ''}`, title: 'Repetir', onclick: () => { A.setRepeat(!A.repeat); R.repeatBtn.classList.toggle('on', A.repeat); } }, auIcon('repeat', 15));
    R.shfBtn = el('button', { class: `au-tbtn tgl${A.shuffle ? ' on' : ''}`, title: 'Ordem aleatória', onclick: () => { A.setShuffle(!A.shuffle); R.shfBtn.classList.toggle('on', A.shuffle); } }, auIcon('shuffle', 15));
    R.progFill = el('div', { class: 'au-prog-fill' });
    R.progTime = el('span', { class: 'au-prog-time' }, '—');
    R.progWrap = el('div', { class: 'au-prog hidden' }, el('div', { class: 'au-prog-bar' }, R.progFill), R.progTime);
    R.meterFill = el('span', { class: 'au-vu-fill' });
    (R.meterFills.master = []).push(R.meterFill);
    const player = this._auCard('player', 'Tocando agora', auIcon('music', 16), { right: R.badge });
    player.body.append(
      R.title,
      R.progWrap,
      el('div', { class: 'au-transport' },
        el('button', { class: 'au-tbtn', title: 'Faixa anterior', onclick: () => A.prevTrack() }, auIcon('prev', 16)),
        R.playBtn,
        el('button', { class: 'au-tbtn', title: 'Próxima faixa', onclick: () => A.next() }, auIcon('next', 16)),
        el('span', { class: 'au-tsep' }),
        R.repeatBtn, R.shfBtn),
      el('button', { class: 'btn small warn au-panic', title: 'Silêncio total: some com tudo em ~0,6 s — música, efeitos, ambiente e sons de token (Shift+0)', onclick: () => this.audioPanic() }, auIcon('stop', 14), ' Silêncio total'),
      el('div', { class: 'au-master-vu' }, el('span', { class: 'au-vu-lbl' }, 'Saída'), el('div', { class: 'au-vu' }, R.meterFill)),
    );

    // ---------- Músicas ----------
    R.trackCount = el('span', { class: 'au-count' });
    const mus = this._auCard('music', 'Músicas', auIcon('list', 16), { right: R.trackCount });
    R.trackList = el('div', { class: 'au-list' });
    dropify(mus.body, (f) => A.addTrack(f));
    R.trackQ = ''; R.sfxQ = '';
    R.trackFilter = el('input', { class: 'inp tiny grow au-filter', type: 'search', placeholder: 'Filtrar músicas…', 'aria-label': 'Filtrar músicas' });
    R.trackFilter.addEventListener('input', () => { R.trackQ = R.trackFilter.value; this._renderTracks(); });
    mus.body.append(
      el('div', { class: 'row' }, R.trackFilter, el('button', { class: 'btn tiny', onclick: () => pick((f) => A.addTrack(f)) }, auIcon('plus', 13), ' Adicionar')),
      R.trackList,
      el('p', { class: 'au-drop-hint hint' }, 'Solte os arquivos aqui para adicioná-los'),
    );

    // ---------- Efeitos ----------
    R.sfxCount = el('span', { class: 'au-count' });
    const sfxC = this._auCard('sfx', 'Efeitos', auIcon('zap', 16), { right: R.sfxCount });
    R.sfxGrid = el('div', { class: 'au-sfx-grid' });
    dropify(sfxC.body, (f) => A.addSfx(f));
    R.sfxFilter = el('input', { class: 'inp tiny grow au-filter', type: 'search', placeholder: 'Filtrar efeitos…', 'aria-label': 'Filtrar efeitos' });
    R.sfxFilter.addEventListener('input', () => { R.sfxQ = R.sfxFilter.value; this._renderSfx(); });
    sfxC.body.append(
      el('div', { class: 'row' }, R.sfxFilter, el('button', { class: 'btn tiny', onclick: () => pick((f) => A.addSfx(f)) }, auIcon('plus', 13), ' Adicionar')),
      R.sfxGrid,
      el('p', { class: 'hint' }, 'Atalhos: Shift+1…9 tocam os 9 primeiros efeitos.'),
      el('p', { class: 'au-drop-hint hint' }, 'Solte os arquivos aqui para adicioná-los'),
    );

    // ---------- Ambiente (sons que tocam sozinhos) ----------
    R.ambCount = el('span', { class: 'au-count' });
    const ambC = this._auCard('amb', 'Ambiente', auIcon('clock', 16), { right: R.ambCount, open: (this._audioSecs().amb ?? false) });
    R.ambEditorHost = el('div'); // o formulário de criar/editar grupo entra aqui
    R.ambList = el('div', { class: 'amb-list' });
    ambC.body.append(
      el('div', { class: 'row end' },
        el('button', { class: 'btn tiny', title: 'Criar um grupo de sons que tocam sozinhos', onclick: () => this._ambEdit(R, null) }, auIcon('plus', 13), ' Grupo')),
      R.ambEditorHost,
      R.ambList,
      el('p', { class: 'hint' }, 'Grupos que tocam sozinhos: sorteia-se o intervalo entre um som e o próximo (p.ex. trovões a cada 40–60 s), o volume de cada tocar (p.ex. 70–100% — mais perto ou mais longe) e os efeitos do grupo se alternam. Vai pelo canal de Efeitos — a rádio transmite junto.'),
    );

    // ---------- Mixagem ----------
    const mixTools = el('button', { class: 'ibtn-s', title: 'Restaurar mixagem padrão', onclick: () => { A.resetMix(); this.refreshAudioPanel(); } }, auIcon('undo', 14));
    const mix = this._auCard('mix', 'Mixagem', auIcon('mixer', 16), { tools: mixTools });
    R.faders = {};
    const mkFader = (key, label, icName, meter, def) => {
      const f = this._auFader({ label, icon: auIcon(icName, 15), get: () => A.volumes[key], set: (v) => A.setVolume(key, v), mute: { get: () => A.mutes[key], set: (v) => A.setMute(key, v) }, meter, def });
      R.faders[key] = f;
      if (f.meterFill) (R.meterFills[key] ||= []).push(f.meterFill);
      mix.body.appendChild(f.row);
    };
    mkFader('master', 'Geral', 'vol', true, 0.9);
    mkFader('music', 'Música', 'music', true, 0.9);
    mkFader('sfx', 'Efeitos', 'zap', true, 0.9);
    mkFader('monitor', 'Monitor local', 'phones', false, 0.35);
    mix.body.appendChild(el('p', { class: 'hint' }, 'Monitor local é só o que você ouve; Música e Efeitos são o que os jogadores recebem pela rádio.'));

    // ---------- Microfone (voz do mestre) ----------
    const micC = this._buildMicCard(R);

    // ---------- Transmissão ----------
    R.txSwitch = el('button', { class: `au-switch${A.transmitOn ? ' on' : ''}`, role: 'switch', 'aria-label': 'Transmitir a rádio', title: 'Ligar / desligar a rádio para os jogadores' });
    R.txSwitch.addEventListener('click', () => A.setTransmit(!A.transmitOn));
    const tx = this._auCard('tx', 'Transmissão', auIcon('radio', 16), {});
    const bitrate = App.state.campaign.settings.radioBitrate;
    R.bitBtns = [96, 48].map((kbps) => {
      const b = el('button', { title: `${kbps} kbps por jogador`, onclick: () => { A.setBitrate(kbps * 1000); R.bitBtns.forEach(x => x.classList.remove('on')); b.classList.add('on'); } }, kbps + ' kbps');
      if (bitrate === kbps * 1000 || (kbps === 96 && bitrate !== 48000)) b.classList.add('on');
      return b;
    });
    R.capBtn = el('button', { class: 'btn small', onclick: () => A.captureTab() });
    R.capState = el('span', { class: 'au-capstate' });
    tx.body.append(
      el('div', { class: 'au-txrow' },
        el('div', { class: 'col' }, el('span', { class: 'au-fname' }, 'Rádio da mesa'), el('span', { class: 'hint' }, 'Música + efeitos + captura')),
        R.txSwitch),
      el('div', { class: 'au-txrow stack' }, el('span', { class: 'au-fname' }, 'Qualidade por jogador'), el('div', { class: 'au-seg grow' }, R.bitBtns)),
      el('div', { class: 'au-txrow' }, R.capBtn, R.capState),
      el('p', { class: 'hint' }, 'A captura de aba retransmite o áudio de outra aba ou site (Chrome/Edge: marque "compartilhar áudio da aba").'),
    );

    // ---------- Sons de token ----------
    R.tokenCount = el('span', { class: 'au-count' });
    const tok = this._auCard('tokens', 'Sons de token', auIcon('crosshair', 16), { right: R.tokenCount, open: (this._audioSecs().tokens ?? (App.spatial.active.size > 0)) });
    R.audibility = el('div', { class: 'au-auds' });
    R.tokList = el('div', { class: 'au-toks' });
    const S = App.spatial;
    R.tokFader = this._auFader({ label: 'Volume dos sons de token', icon: auIcon('vol', 15), get: () => S.master, set: (v) => S.setMaster(v), mute: { get: () => S.silenced, set: (v) => S.setSilenced(v) }, meter: false, def: 1 });
    tok.body.append(
      R.tokFader.row,
      el('div', { class: 'row' },
        el('button', { class: 'btn small warn', onclick: () => S.stopAll() }, auIcon('stop', 14), ' Parar todos')),
      R.tokList,
      el('p', { class: 'hint' }, 'Toque, ajuste o volume ao vivo e ligue/desligue emissores daqui, sem selecionar o token (no mapa: teclas 1–4; 0 para).'),
      el('div', { class: 'au-sub' }, 'Quem está ouvindo'),
      R.audibility,
    );

    pane.append(player.card, mus.card, sfxC.card, ambC.card, mix.card, ...(micC ? [micC.card] : []), tx.card, tok.card);
    // medidores + progresso da faixa (um só laço rAF; morre quando o painel sai do DOM ou é reconstruído)
    const loop = () => {
      if (!document.body.contains(pane) || this._audioRefs !== R) return;
      for (const [k, fills] of Object.entries(R.meterFills)) {
        const v = k === 'mic' ? (App.mic?.level() || 0) : (A.levelOf ? A.levelOf(k) : 0);
        const w = Math.round(clamp(v, 0, 1) * 100) + '%';
        for (const f of fills) f.style.width = w;
      }
      const nowT = performance.now();
      if (nowT - (R._lastTs || 0) > 500) { R._lastTs = nowT; const sg = this._tokSig(); if (sg !== R._tsSig) { R._tsSig = sg; this._renderTokSounds(); } }
      const elx = A._els[A._activeEl];
      if (elx && elx.src && isFinite(elx.duration) && elx.duration > 0) {
        R.progWrap.classList.remove('hidden');
        R.progFill.style.width = clamp((elx.currentTime / elx.duration) * 100, 0, 100) + '%';
        R.progTime.textContent = formatClock(elx.currentTime * 1000) + ' / ' + formatClock(elx.duration * 1000);
      } else R.progWrap.classList.add('hidden');
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    this._renderTracks();
    this._renderSfx();
    this._renderAmbient();
    R._tsSig = this._tokSig(); this._renderTokSounds();
    this._audioSyncPlayer();
    this.refreshAudibility();
    pane.scrollTop = scroll;
  }
  _renderTracks() {
    const R = this._audioRefs; if (!R?.trackList) return;
    const A = App.audio;
    const q = normQ(R.trackQ);
    R.trackList.innerHTML = '';
    if (R.trackFilter) R.trackFilter.style.display = A.tracks.length >= 6 || q ? '' : 'none'; // só incomoda quando a lista é grande
    let shown = 0;
    A.tracks.forEach((t, i) => {
      if (q && !normQ(t.name).includes(q)) return;
      shown++;
      const v = Math.round((t.vol ?? 1) * 100);
      const volChip = el('button', { class: `au-tvol${v !== 100 ? ' dim' : ''}`, title: 'Volume desta faixa' }, v + '%');
      volChip.addEventListener('click', () => this._trackVolPop(i, volChip));
      const mv = (dir, txt, title) => el('button', { class: 'ibtn-s au-mv', title, disabled: (dir < 0 ? i === 0 : i === A.tracks.length - 1) ? true : null, onclick: () => { if (A.moveTrack(i, dir)) this._renderTracks(); } }, txt);
      R.trackList.appendChild(el('div', { class: `au-track${i === A.current ? ' now' : ''}`, 'data-i': i },
        el('span', { class: 'au-num' }, String(i + 1).padStart(2, '0')),
        el('span', { class: 'au-eq' }, el('i'), el('i'), el('i')),
        el('button', { class: 'au-name ellipsis', title: (t.name || '') + ' — clique para tocar', onclick: () => A.play(i) }, t.name),
        q ? null : el('span', { class: 'au-mvs' }, mv(-1, '▲', 'Subir na lista'), mv(1, '▼', 'Descer na lista')),
        volChip,
        el('button', { class: 'ibtn-s warn', title: 'Remover faixa', onclick: () => { A.removeTrack(i); this._renderTracks(); this._audioSyncPlayer(); } }, auIcon('trash', 14))));
    });
    if (!A.tracks.length) R.trackList.appendChild(el('p', { class: 'hint au-empty' }, 'Nenhuma faixa. Use "Adicionar" ou arraste arquivos de áudio aqui.'));
    else if (!shown) R.trackList.appendChild(el('p', { class: 'hint au-empty' }, 'Nenhuma faixa com esse nome.'));
    if (R.trackCount) R.trackCount.textContent = A.tracks.length ? `${A.tracks.length} ${A.tracks.length === 1 ? 'faixa' : 'faixas'}` : '';
  }
  _trackVolPop(i, chip, kind = 'track') { // volume individual da faixa ou do efeito (10–140%)
    this.closeMenus();
    const A = App.audio;
    const t = kind === 'sfx' ? A.sfx.find(x => x.id === i) : A.tracks[i]; if (!t) return;
    const setV = (v) => kind === 'sfx' ? A.setSfxVol(i, v) : A.setTrackVol(i, v);
    const pct = el('span', { class: 'au-pct', style: { minWidth: '44px', textAlign: 'right' } }, Math.round((t.vol ?? 1) * 100) + '%');
    const slider = el('input', { type: 'range', min: 10, max: 140, value: Math.round((t.vol ?? 1) * 100) });
    slider.addEventListener('input', () => {
      setV(slider.value / 100);
      pct.textContent = slider.value + '%';
      chip.textContent = slider.value + '%';
      chip.classList.toggle('dim', +slider.value !== 100);
    });
    const m = el('div', { class: 'ctx-menu au-volpop' },
      el('div', { class: 'row spread' }, el('span', { class: 'hint' }, `Volume de "${t.name}"`), pct),
      slider,
      el('button', { class: 'ctx-item', onclick: () => { setV(1); this.closeMenus(); kind === 'sfx' ? this._renderSfx() : this._renderTracks(); } }, 'Restaurar 100%'));
    document.body.appendChild(m);
    const r = chip.getBoundingClientRect();
    m.style.left = clamp(r.right - 230, 8, innerWidth - 246) + 'px';
    m.style.top = Math.min(r.bottom + 6, innerHeight - 140) + 'px';
    const off = (e) => { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('pointerdown', off, true); } };
    setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  }
  _renderSfx() {
    const R = this._audioRefs; if (!R?.sfxGrid) return;
    const A = App.audio;
    const q = normQ(R.sfxQ);
    R.sfxGrid.innerHTML = '';
    if (R.sfxFilter) R.sfxFilter.style.display = A.sfx.length >= 8 || q ? '' : 'none';
    let shown = 0;
    A.sfx.forEach((s, idx) => {
      if (q && !normQ(s.name).includes(q)) return;
      shown++;
      const v = Math.round((s.vol ?? 1) * 100);
      const chip = el('button', { class: `au-tvol${v !== 100 ? ' dim' : ''}`, title: 'Volume deste efeito' }, v + '%');
      chip.addEventListener('click', (e) => { e.stopPropagation(); this._trackVolPop(s.id, chip, 'sfx'); });
      const tile = el('div', { class: 'au-sfx' },
        el('button', { class: 'au-sfx-play', title: (s.name || '') + ' — clique para tocar' + (idx < 9 ? ` (Shift+${idx + 1})` : ''), onclick: () => { A.playSfx(s.id); tile.classList.remove('pulse'); void tile.offsetWidth; tile.classList.add('pulse'); } },
          auIcon('play', 14), el('span', { class: 'ellipsis' }, s.name)),
        el('div', { class: 'au-sfx-foot' }, chip, idx < 9 ? el('span', { class: 'au-hk', title: `Atalho: Shift+${idx + 1}` }, '⇧' + (idx + 1)) : null),
        el('button', { class: 'au-sfx-x', title: 'Remover efeito', onclick: (e) => { e.stopPropagation(); A.removeSfx(s.id); this._renderSfx(); } }, auIcon('cross', 12)));
      R.sfxGrid.appendChild(tile);
    });
    if (!A.sfx.length) R.sfxGrid.appendChild(el('p', { class: 'hint au-empty' }, 'Nenhum efeito. Use "Adicionar" ou arraste arquivos de áudio aqui.'));
    else if (!shown) R.sfxGrid.appendChild(el('p', { class: 'hint au-empty' }, 'Nenhum efeito com esse nome.'));
    if (R.sfxCount) R.sfxCount.textContent = A.sfx.length ? `${A.sfx.length} ${A.sfx.length === 1 ? 'efeito' : 'efeitos'}` : '';
  }
  // silêncio total (botão e Shift+0)
  audioPanic() {
    if (!App.state.isHost) return;
    App.audio.panic();
    this.toast('Silêncio total.', 'info', 1400);
  }
  // cartão Ambiente: um bloco por grupo (switch, nome, sons, intervalo, modo)
  _renderAmbient() {
    const R = this._audioRefs; if (!R?.ambList) return;
    const A = App.audio;
    const ivl = (s) => s >= 60 ? `${+(s / 60).toFixed(1).replace(/\.0$/, '')} min` : `${s} s`;
    R.ambList.innerHTML = '';
    const groups = A.ambient || [];
    groups.forEach((g) => {
      const names = g.sfxIds.map((id) => A.sfx.find((s) => s.id === id)?.name).filter(Boolean);
      const sw = el('button', { class: `au-switch${g.on ? ' on' : ''}`, role: 'switch', 'aria-label': g.name, title: g.on ? 'Pausar o grupo' : 'Tocar o grupo automaticamente' });
      sw.addEventListener('click', () => A.ambientToggle(g.id, !g.on));
      R.ambList.appendChild(el('div', { class: `amb-grp${g.on ? ' on' : ''}` },
        el('div', { class: 'row spread' },
          el('div', { class: 'col grow', style: { minWidth: '0' } },
            el('span', { class: 'amb-name ellipsis' }, g.name),
            el('span', { class: 'hint ellipsis', title: names.join(' · ') }, `${names.length ? names.join(' · ') : 'sem sons'} — a cada ${ivl(g.minSec)}–${ivl(g.maxSec)} · vol ${g.volMin === g.volMax ? `${g.volMin}%` : `${g.volMin}–${g.volMax}%`} · ${AMB_MODES[g.mode] || g.mode}`)),
          sw,
          el('button', { class: 'ibtn-s', title: 'Editar grupo', onclick: () => this._ambEdit(R, g) }, auIcon('pencil', 13)),
          el('button', { class: 'ibtn-s warn', title: 'Remover grupo', onclick: () => A.ambientRemove(g.id) }, auIcon('trash', 13)))));
    });
    if (!groups.length) R.ambList.appendChild(el('p', { class: 'hint au-empty' }, 'Nenhum grupo. Crie um com " Grupo" — p.ex. trovões a cada 40–60 s.'));
    if (R.ambCount) {
      const on = groups.filter((g) => g.on).length;
      R.ambCount.textContent = groups.length ? `${groups.length} grupo${groups.length > 1 ? 's' : ''}${on ? ` · ${on} ativo${on > 1 ? 's' : ''}` : ''}` : '';
    }
  }
  // editor inline de grupo (criar/editar): nome, sons em chips, intervalo min–max e modo
  _ambEdit(R, g) {
    const A = App.audio;
    const host = R.ambEditorHost;
    const key = g ? g.id : '__new';
    if (R._ambEditKey === key) { R._ambEditKey = null; host.innerHTML = ''; return; } // 2º clique no mesmo = fecha
    R._ambEditKey = key;
    const sel = new Set(g?.sfxIds || []);
    const name = el('input', { class: 'inp', type: 'text', maxlength: 40, placeholder: 'Nome (p.ex. Trovões)', value: g?.name || '' });
    const min = el('input', { class: 'inp', type: 'number', min: 1, max: 3600, step: 1, value: g?.minSec ?? 40, title: 'Mínimo de segundos entre um som e o próximo' });
    const max = el('input', { class: 'inp', type: 'number', min: 1, max: 3600, step: 1, value: g?.maxSec ?? 60, title: 'Máximo de segundos entre um som e o próximo' });
    min.style.width = max.style.width = '82px';
    const vmin = el('input', { class: 'inp', type: 'number', min: 1, max: 100, step: 1, value: g?.volMin ?? 70, title: 'Volume mínimo (%) — cada tocar soa num volume sorteado entre o mínimo e o máximo' });
    const vmax = el('input', { class: 'inp', type: 'number', min: 1, max: 100, step: 1, value: g?.volMax ?? 100, title: 'Volume máximo (%) — p.ex. 70–100 faz cada trovão soar mais perto ou mais longe' });
    vmin.style.width = vmax.style.width = '64px';
    const chips = A.sfx.map((s) => {
      const c = el('button', { class: `amb-chip${sel.has(s.id) ? ' on' : ''}`, title: 'Clique para incluir/excluir este som do grupo' }, s.name);
      c.addEventListener('click', () => { if (sel.has(s.id)) { sel.delete(s.id); c.classList.remove('on'); } else { sel.add(s.id); c.classList.add('on'); } });
      return c;
    });
    let mode = g?.mode || 'norepeat';
    const modeBtns = Object.entries(AMB_MODES).map(([m, label]) =>
      el('button', { class: mode === m ? 'on' : '', title: ambModeTip(m), onclick: (e) => { mode = m; modeBtns.forEach((b) => b.classList.remove('on')); e.currentTarget.classList.add('on'); } }, label));
    const close = () => { R._ambEditKey = null; host.innerHTML = ''; };
    const save = () => {
      const data = { name: name.value.trim() || 'Ambiente', sfxIds: [...sel], minSec: +min.value || 1, maxSec: +max.value || 1, volMin: +vmin.value || 70, volMax: +vmax.value || 100, mode };
      if (g) A.ambientUpdate(g.id, data); else A.ambientAdd(data);
      close();
    };
    host.innerHTML = '';
    host.append(el('div', { class: 'amb-edit' },
      el('div', { class: 'au-txrow stack' }, el('span', { class: 'au-fname' }, 'Nome'), name),
      A.sfx.length
        ? el('div', { class: 'au-txrow stack' }, el('span', { class: 'au-fname' }, 'Sons do grupo (clique para escolher)'), el('div', { class: 'row wrap amb-chips' }, chips))
        : el('p', { class: 'hint' }, 'Adicione efeitos no cartão “Efeitos” acima — eles aparecem aqui para escolher.'),
      el('div', { class: 'au-txrow' }, el('span', { class: 'au-fname' }, 'Toca a cada'), min, el('span', { class: 'hint' }, 'a'), max, el('span', { class: 'hint' }, 'segundos')),
      el('div', { class: 'au-txrow' }, el('span', { class: 'au-fname' }, 'Volume entre'), vmin, el('span', { class: 'hint' }, 'e'), vmax, el('span', { class: 'hint' }, '% sorteado a cada tocar')),
      el('div', { class: 'au-txrow stack' }, el('span', { class: 'au-fname' }, 'Ordem dos sons'), el('div', { class: 'au-seg grow' }, modeBtns)),
      el('div', { class: 'row end' },
        el('button', { class: 'btn tiny', onclick: close }, 'Cancelar'),
        el('button', { class: 'btn tiny primary', onclick: save }, g ? 'Salvar' : 'Criar')),
    ));
    name.focus();
  }
  _markCurrent() {
    const R = this._audioRefs; if (!R?.trackList) return;
    const cur = App.audio.current;
    R.trackList.querySelectorAll('.au-track').forEach(row => row.classList.toggle('now', +row.dataset.i === cur));
  }
  // atualizações leves (sem reconstruir o painel): player, contagens, faders e captura
  _audioSyncPlayer() {
    const R = this._audioRefs; if (!R?.pane || !App.state.isHost) return;
    const A = App.audio;
    const track = A.tracks[A.current];
    if (R.title) { const txt = track?.name || 'Nenhuma faixa'; if (R.title.textContent !== txt) R.title.textContent = txt; }
    if (R.badge) {
      const state = !A.transmitOn ? 'off' : A.playing() ? 'on' : (A.current >= 0 ? 'paused' : 'idle');
      const txt = { on: 'NO AR', paused: 'PAUSADA', idle: 'PARADA', off: 'DESLIGADA' }[state];
      if (R.badge.textContent !== txt) { R.badge.textContent = txt; R.badge.className = 'au-badge ' + state; }
    }
    if (R.playBtn && R._playState !== (A.playing() ? 'p' : 's')) {
      R._playState = A.playing() ? 'p' : 's';
      R.playBtn.innerHTML = '';
      R.playBtn.appendChild(auIcon(A.playing() ? 'pause' : 'play', 20));
    }
    if (R.txSwitch) R.txSwitch.classList.toggle('on', A.transmitOn);
    if (R.capBtn && R.capState) {
      const cap = !!A._capture;
      if (R.capBtn._cap !== cap) {
        R.capBtn._cap = cap;
        R.capBtn.innerHTML = '';
        R.capBtn.append(auIcon('screen', 15), cap ? ' Parar captura' : ' Capturar áudio da aba');
        R.capBtn.classList.toggle('warn', cap);
        R.capState.textContent = cap ? 'Ativa' : '';
        R.capState.classList.toggle('on', cap);
      }
    }
  }
  syncAudioUI() {
    const R = this._audioRefs; if (!R?.pane || !App.state.isHost) return;
    this._audioSyncPlayer();
    this._markCurrent();
    for (const f of Object.values(R.faders || {})) f.sync();
    this._micSync(R);
  }
  rebuildAudioList(kind) {
    if (!this._audioRefs?.pane || !App.state.isHost) return;
    if (kind === 'tracks') this._renderTracks();
    else if (kind === 'sfx') this._renderSfx();
    else if (kind === 'ambient') this._renderAmbient();
  }
  refreshAudioClient(pane) {
    pane.innerHTML = '';
    const A = App.audio, S = App.spatial;
    const secs = this._audioSecs();
    const popRow = this._auPopRow();
    if (popRow) pane.append(popRow);
    // rádio do mestre
    const radio = this._auCard('radio', 'Rádio do mestre', auIcon('radio', 16), { open: (secs.radio ?? true) });
    const volF = this._auFader({ label: 'Volume', icon: auIcon('vol', 15), get: () => A.radioVol, set: (v) => A.setRadioVolume(v), mute: { get: () => A.radioMuted, set: (v) => A.setRadioMuted(v) } });
    radio.body.append(volF.row, el('span', { class: 'au-now-line ellipsis', id: 'radio-now' }, App.state.view?.audio?.track ? `Tocando: ${App.state.view.audio.track}` : '—'));
    pane.append(radio.card);
    // voz do mestre (mic) — aparece depois que o mestre liga o microfone 1ª vez
    const micInfo = App.state.view?.audio?.mic;
    if (A.voicePresent || micInfo) {
      const vc = this._auCard('voice', 'Voz do mestre', auIcon('mic', 16), { open: (secs.voice ?? true) });
      const vf = this._auFader({ label: 'Volume', icon: auIcon('vol', 15), get: () => A.voiceVol, set: (v) => A.setVoiceVolume(v), mute: { get: () => A.voiceMuted, set: (v) => A.setVoiceMuted(v) } });
      const line = () => {
        const m = App.state.view?.audio?.mic;
        if (!m) return '—';
        if (!m.on) return 'Microfone desligado';
        return 'No ar · voz do mestre';
      };
      vc.body.append(vf.row, el('span', { class: 'au-now-line ellipsis', id: 'voice-now' }, line()));
      pane.append(vc.card);
    }
    // sons de token
    const snd = this._auCard('tok', 'Sons de token', auIcon('crosshair', 16), { open: (secs.tok ?? true) });
    const svF = this._auFader({ label: 'Volume', icon: auIcon('vol', 15), get: () => S.settings.volume, set: (v) => S.setVolume(v), mute: { get: () => S.settings.muted, set: (v) => S.setMuted(v) } });
    const MODES = { hrtf: '3D (fones)', stereo: 'Estéreo', mono: 'Mono' };
    const segBtns = Object.entries(MODES).map(([m, label]) => el('button', { class: S.settings.mode === m ? 'on' : '', title: label, onclick: (e) => { S.setMode(m); segBtns.forEach(b => b.classList.remove('on')); e.currentTarget.classList.add('on'); } }, label));
    const ind = el('input', { type: 'checkbox', checked: S.settings.indicator ? true : null });
    ind.addEventListener('change', () => { S.settings.indicator = ind.checked; S._refreshIndicator(); });
    snd.body.append(svF.row,
      el('div', { class: 'au-txrow stack' }, el('span', { class: 'au-fname' }, 'Espacialização'), el('div', { class: 'au-seg grow' }, segBtns)),
      el('label', { class: 'chk' }, ind, ' Indicador visual da direção do som'));
    pane.append(snd.card);
  }
  refreshAudioState() {
    const a = App.state.isHost ? App.audio.stateMsg() : App.state.view?.audio;
    const now = $('#radio-now');
    if (now && a) now.textContent = a.transmit && a.track ? `Tocando: ${a.track}` : (a.transmit ? 'No ar (sem faixa)' : 'Rádio desligada');
    const vn = $('#voice-now');
    if (vn) {
      const m = a?.mic;
      vn.textContent = !m ? '—' : (!m.on ? 'Microfone desligado' : 'No ar · voz do mestre');
    }
    if (App.state.isHost) this._audioSyncPlayer();
  }

  // assinatura do que aparece na lista de sons de token (volume fica de fora: arrastar o slider não pode reconstruir a lista)
  _tokSig() {
    const S = App.spatial;
    return (App.state.scene()?.tokens || []).filter(t => (t.sounds || []).some(x => x.hash)).map(t =>
      [t.id, t.name, t.type, t.emitOn === false ? 0 : 1, ...t.sounds.map((x, i) => [x.name, x.hash ? 1 : 0, x.loop ? 1 : 0, x.auto ? 1 : 0, [...S.active.values()].some(a => a.tokenId === t.id && a.slot === i) ? 1 : 0].join(':'))].join('|')).join('\n');
  }
  _renderTokSounds() {
    const R = this._audioRefs; if (!R?.tokList) return;
    const S = App.spatial;
    const toks = (App.state.scene()?.tokens || []).filter(t => (t.sounds || []).some(x => x.hash));
    R.tokList.innerHTML = '';
    for (const t of toks) {
      const emitter = t.type === 'source' || t.sounds.some(x => x.auto);
      const on = t.emitOn !== false;
      const sw = emitter ? el('button', { class: `au-switch${on ? ' on' : ''}`, role: 'switch', 'aria-label': `Emissor ${t.name}`, title: on ? 'Desligar o emissor' : 'Ligar o emissor' }) : null;
      sw?.addEventListener('click', () => this.toggleEmitter(t));
      const rows = t.sounds.map((x, i) => {
        if (!x.hash) return null;
        const playing = [...S.active.values()].some(a => a.tokenId === t.id && a.slot === i);
        const pct = el('span', { class: 'au-pct' }, Math.round((x.volume ?? 1) * 100) + '%');
        const sl = el('input', { type: 'range', min: 0, max: 140, value: Math.round((x.volume ?? 1) * 100), 'aria-label': `Volume de ${x.name || 'som ' + (i + 1)}` });
        sl.addEventListener('input', () => { S.setSoundVol(t, i, sl.value / 100); pct.textContent = sl.value + '%'; });
        return el('div', { class: 'au-tk-snd' },
          el('button', { class: `ibtn-s${playing ? ' on' : ''}`, title: playing ? 'Parar' : 'Tocar', onclick: () => { if (playing) S.stopSlot(t.id, i); else S.play(t, i); } }, auIcon(playing ? 'stop' : 'play', 13)),
          el('span', { class: 'au-tk-sname ellipsis', title: x.name || '' }, (x.name || `Som ${i + 1}`) + (x.loop ? ' ↻' : '') + (x.auto ? ' ·auto' : '')),
          sl, pct);
      });
      R.tokList.appendChild(el('div', { class: `au-tk${emitter && !on ? ' off' : ''}` },
        el('div', { class: 'row spread' },
          el('button', { class: 'au-tk-name ellipsis grow', title: 'Selecionar e ir até o token no mapa', onclick: () => { App.tokens.select([t.id]); App.render.panTo(t.x, t.y); } }, t.name || 'Token'),
          emitter ? el('span', { class: 'hint' }, t.type === 'source' ? 'emissor' : 'auto') : null, sw),
        ...rows));
    }
    if (!toks.length) R.tokList.appendChild(el('p', { class: 'hint au-empty' }, 'Nenhum token com sons nesta cena. Crie um Emissor de som ou adicione sons a um token.'));
  }
  refreshAudibility() {
    const R = this._audioRefs;
    const box = R?.audibility; if (!box || !App.state.isHost) return;
    box.innerHTML = '';
    const S = App.spatial;
    if (!S.active.size) { if (R.tokenCount) R.tokenCount.textContent = ''; return; }
    const tokens = App.state.scene()?.tokens || [];
    for (const [instId, per] of S.lastAudit) {
      const inst = S.active.get(instId); if (!inst) continue;
      const tk = tokens.find(t => t.id === inst.tokenId);
      const rows = [];
      for (const [connId, r] of per) {
        const p = App.state.part(connId); if (!p) continue;
        const pctv = r.audible ? Math.round((r.vol || 0) * 100) : 0;
        rows.push(el('div', { class: 'au-aud' },
          el('span', { class: 'au-aud-name ellipsis' }, p.name),
          el('div', { class: 'au-aud-bar' }, el('span', { class: 'au-aud-fill', style: { width: pctv + '%', opacity: r.audible ? '1' : '.18' } })),
          el('span', { class: `au-aud-val${r.audible ? '' : ' off'}` }, r.audible ? `${pctv}%${r.cutoff < 4000 ? ' · abafado' : ''}` : 'fora do alcance')));
      }
      if (rows.length) box.appendChild(el('div', { class: 'au-aud-grp' },
        el('div', { class: 'row spread' },
          el('span', { class: 'grow ellipsis au-aud-ttl' }, (tk?.name || 'Som') + (inst.loop ? ' · contínuo' : '')),
          el('button', { class: 'ibtn-s warn', title: 'Parar este som', onclick: () => S.stop(instId) }, auIcon('stop', 13))),
        ...rows));
    }
    if (R.tokenCount) { const n = S.active.size; R.tokenCount.textContent = `${n} ativo${n > 1 ? 's' : ''}`; }
  }

  // ================= aba Dados =================
  refreshDicePanel() {
    const pane = $('#pane-dice'); if (!pane) return;
    const isGm = App.state.isHost;
    const inp = el('input', { class: 'inp big mono', placeholder: 'd20+5, 2d6+3, 4d6kh3, d6! …' });
    const visSel = el('select', { class: 'inp' },
      el('option', { value: 'public' }, 'Pública'),
      isGm ? el('option', { value: 'secret' }, 'Secreta (só mestre)') : null,
      el('option', { value: 'gm' }, 'Privada ao mestre'),
      el('option', { value: 'self' }, 'Só para mim'));
    const go = () => {
      const expr = inp.value.trim(); if (!expr) return;
      if (isGm) App.dice.gmRoll(expr, visSel.value);
      else App.dice.playerRoll(expr, visSel.value);
      inp.value = '';
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    const quick = el('div', { class: 'row wrap' },
      [4, 6, 8, 10, 12, 20, 100].map(n => el('button', { class: 'btn tiny die', onclick: () => { inp.value = `d${n}`; go(); } }, `d${n}`)));
    const hist = el('div', { class: 'roll-history', id: 'roll-history' });
    const macros = el('div', { class: 'col', id: 'macro-list' });
    const anim = el('input', { type: 'checkbox', checked: App.dice.animEnabled ? true : null });
    anim.addEventListener('change', () => { App.dice.animEnabled = anim.checked; try { localStorage.setItem('diceAnim', anim.checked ? '1' : '0'); } catch (e) {} });
    pane.append(
      el('div', { class: 'row' }, inp, visSel, el('button', { class: 'btn primary', onclick: go }, svgIcon('dice', 15), ' Rolar')),
      quick, hist,
      el('label', { class: 'chk' }, anim, ' Animar o resultado do dado'),
      el('h4', {}, 'Macros'),
      !isGm ? el('button', { class: 'btn small', onclick: () => this.macroDialog() }, svgIcon('plus', 13), ' Macro') : null,
      macros,
      isGm ? el('button', { class: 'btn small', onclick: () => App.dice.exportHistory() }, svgIcon('download', 13), ' Exportar histórico') : null,
      el('h4', {}, 'Iniciativa'), // o jogador também vê a ordem (o mestre já filtra tokens ocultos)
      el('div', { id: 'initiative-box' }),
    );
    this.refreshRolls(); this.refreshMacros(); this.refreshInitiative();
  }
  onRoll(r) { this.refreshRolls(); this.diceAnim(r); App.ficha?.onRoll?.(r); }
  // "alto / baixo": maior e menor dado que contou (só aparece com 2+ dados)
  hiLoEl(r, cls = 'hilo') {
    const st = rollStats(r);
    if (!st || st.n < 2) return null;
    return el('span', { class: cls, title: 'Maior e menor dado da rolagem' },
      el('span', { class: 'hl-hi' }, `▲ alto ${st.hi}`), el('span', { class: 'hl-lo' }, `▼ baixo ${st.lo}`));
  }
  refreshRolls() {
    const hist = $('#roll-history'); if (!hist) return;
    hist.innerHTML = '';
    for (const r of [...App.state.rolls].reverse().slice(0, 40)) {
      const diceTxt = r.detail.filter(p => p.kind === 'dice').map(p => `[${p.rolls.map(x => x.v + (x.kept ? '' : '↓')).join(' ')}]`).join(' ');
      hist.appendChild(el('div', { class: `roll-row ${r.nat20 ? 'nat20' : ''} ${r.nat1 ? 'nat1' : ''}` },
        el('span', { class: 'roll-time' }, new Date(r.t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })),
        el('div', { class: 'row' }, el('strong', { class: 'grow' }, `${r.roller}: ${r.total}`), this.hiLoEl(r)),
        el('span', { class: 'roll-expr' }, `${r.expr}${r.label ? ` — ${r.label}` : ''} ${diceTxt}`),
      ));
    }
  }
  diceAnim(r) {
    if (!App.dice.animEnabled) return;
    if (App.ficha?.isOpen?.()) return; // com a ficha aberta o resultado aparece no cartão da própria ficha
    const d = el('div', { class: 'dice-pop' },
      el('div', { class: 'dice-who' }, r.roller + (r.label ? ` — ${r.label}` : '')),
      el('div', { class: 'dice-num' }, String(r.total)),
      this.hiLoEl(r, 'hilo big'));
    document.body.appendChild(d);
    setTimeout(() => d.remove(), 1900);
  }
  async macroDialog() {
    const label = await this.promptText('Nome da macro', 'Espada');
    if (!label) return;
    const expr = await this.promptText('Expressão', 'd20+5');
    if (!expr) return;
    const list = App.resources.myMacros();
    list.push({ id: 'm' + Date.now(), label, expr });
    App.resources.saveMacros(list);
    this.refreshMacros();
  }
  refreshMacros() {
    const box = $('#macro-list'); if (!box || App.state.isHost) return;
    box.innerHTML = '';
    const list = App.resources.myMacros();
    if (!list.length) { box.appendChild(el('span', { class: 'hint' }, 'Nenhuma macro salva.')); return; }
    for (const m of list) {
      box.appendChild(el('div', { class: 'row' },
        el('button', { class: 'btn small grow', onclick: () => App.dice.playerRoll(m.expr, 'public') }, `${m.label}: ${m.expr}`),
        el('button', { class: 'ibtn warn', title: 'Remover macro', onclick: () => { App.resources.saveMacros(list.filter(x => x.id !== m.id)); this.refreshMacros(); } }, svgIcon('trash', 14))));
    }
  }
  refreshInitiative() {
    const box = $('#initiative-box'); if (!box) return;
    const isGm = App.state.isHost;
    const ini = isGm ? App.state.scene().initiative : App.state.view.initiative;
    box.innerHTML = '';
    if (!ini) return;
    const list = el('div', { class: 'col' });
    ini.list.forEach((e, i) => {
      list.appendChild(el('div', { class: `row ${i === ini.current ? 'active-row' : ''}` },
        el('span', { class: 'grow' }, `${i + 1}. ${e.name}`),
        isGm && !e.hidden ? (() => { const inp = el('input', { class: 'inp tiny w60', type: 'number', value: e.value }); inp.addEventListener('change', () => App.initiative.gmSetValue(e.tokenId, inp.value)); return inp; })() : el('span', { class: 'hint' }, e.hidden ? '??' : e.value),
        isGm ? el('button', { class: 'ibtn warn', title: 'Remover da iniciativa', onclick: () => App.initiative.gmRemove([e.tokenId]) }, svgIcon('trash', 14)) : null));
    });
    box.append(
      isGm ? el('div', { class: 'row' },
        el('button', { class: 'btn tiny', onclick: () => { const sel = App.tokens.selectedTokens(); if (sel.length) App.initiative.gmAdd(sel.map(t => t.id)); } }, svgIcon('plus', 12), ' Selecionados'),
        el('button', { class: 'btn tiny', onclick: () => App.initiative.gmRollAll() }, svgIcon('dice', 13), ' Rolar tudo (d20)'),
        el('button', { class: 'btn tiny warn', onclick: () => App.initiative.gmClear() }, svgIcon('cross', 12), ' Limpar')) : null,
      isGm ? el('div', { class: 'row' },
        el('button', { class: 'btn small', title: 'Anterior', onclick: () => App.initiative.prev() }, svgIcon('chevL', 15)),
        el('span', { class: 'hint' }, `Rodada ${ini.round}`),
        el('button', { class: 'btn small', onclick: () => App.initiative.next() }, 'Próximo ', svgIcon('chevR', 15))) :
        el('p', { class: 'hint' }, `Rodada ${ini.round || 0}`),
      list,
    );
  }

  // ================= aba Conexão (checklist) =================
  refreshChecklist() {
    const pane = $('#pane-conn'); if (!pane || !App.state.isHost) return;
    pane.innerHTML = '';
    const rows = el('div', { class: 'col' });
    const sc = App.state.scene();
    let mapOk = 0, total = 0;
    const parts = [...App.state.participants.values()];
    for (const p of parts) {
      total++;
      if (p.hasMap) mapOk++;
      const cell = (ok, txt, why = '') => el('span', { class: `ck ${ok ? 'ok' : 'bad'}`, title: ok ? '' : (why || 'pendência') }, svgIcon(ok ? 'check' : 'cross', 13), txt);
      // sons de tokens visíveis da cena recebidos por este jogador
      const needed = new Set();
      if (sc) for (const t of sc.tokens) { // espectadores também recebem sons de token
        if (!App.state.canSeeToken(p, t)) continue;
        for (const s of t.sounds || []) if (s.hash) needed.add(s.hash);
      }
      const soundsOk = needed.size === 0 || [...needed].every(h => p.hasSounds.has(h));
      rows.appendChild(el('div', { class: 'conn-row' },
        el('div', { class: 'row' },
          el('strong', {}, p.name),
          el('span', { class: `badge ${p.connected ? 'ok' : 'bad'}` }, p.connected ? 'conectado' : 'desconectado'),
          el('span', { class: 'badge' }, p.role === 'spectator' ? 'espectador' : 'jogador'),
          el('span', { class: 'badge' }, p.path === 'vpn' ? 'VPN' : p.path === 'net' ? 'internet' : '—'),
          el('span', { class: 'badge' }, p.rtt != null ? `${Math.round(p.rtt)} ms` : '—'),
        ),
        el('div', { class: 'row wrap' },
          cell(!sc?.mapAsset || p.hasMap, 'mapa', 'imagem do mapa ainda não chegou ao jogador'),
          cell(p.audioReady, 'áudio liberado', 'o jogador ainda não clicou em "Entrar na mesa"'),
          cell(soundsOk, `sons${needed.size ? ` (${needed.size})` : ''}`, 'sons dos tokens visíveis ainda não foram recebidos'),
          el('button', { class: 'ibtn warn', title: 'Remover da mesa', onclick: async () => { if (await this.confirm(`Remover ${p.name} da mesa?`)) App.state.removeParticipant(p.connId); } }, svgIcon('trash', 14)),
          el('button', { class: 'ibtn', title: 'Vincular a um jogador existente (novo aparelho)', onclick: () => this.linkDialog(p.connId) }, svgIcon('link', 14)),
        )));
    }
    const manualBtn = el('button', { class: 'btn small', onclick: async () => {
      const { code, connId } = await App.net.manualNewPlayer();
      const body = el('div', { class: 'col' },
        el('p', { class: 'hint' }, 'Envie este código ao jogador (qualquer chat). Depois cole a resposta dele abaixo.'),
        el('textarea', { class: 'inp mono', rows: 6, readonly: true }, code),
      );
      const answerInp = el('textarea', { class: 'inp mono', rows: 6, placeholder: 'Cole aqui o código de resposta do jogador' });
      this.modal('Sala sem broker — jogador por código', el('div', { class: 'col' }, body, answerInp), [
        el('button', { class: 'btn primary', onclick: () => {
          if (App.net.manualAcceptAnswer(connId, answerInp.value)) { this.toast('Jogador conectado!', 'ok'); document.querySelectorAll('.overlay').forEach(o => o.remove()); }
          else this.toast('Código de resposta inválido.', 'err');
        } }, 'Conectar')]);
    } }, svgIcon('hash', 13), ' Gerar código (jogador sem broker)');
    pane.append(
      el('div', { class: 'row spread' },
        el('h4', {}, 'Testar conexão'),
        manualBtn,
      ),
      el('p', { class: 'hint' }, sc?.mapAsset ? `Mapa da cena: ${mapOk}/${total} prontos` : 'Sem mapa na cena ativa.'),
      parts.length ? rows : el('p', { class: 'hint' }, 'Nenhum jogador conectado ainda. Compartilhe o link da sala.'),
      el('h4', {}, 'Comparar com o enviado (depuração da névoa)'),
      el('button', { class: 'btn small', onclick: () => this.compareDialog() }, svgIcon('search', 13), ' Abrir painel'),
      el('h4', {}, 'Sala'),
      el('button', { class: 'btn small', onclick: () => App.main.showLinksAgain() }, svgIcon('link', 13), ' Mostrar links de convite'),
    );
  }
  compareDialog() {
    const body = el('div', { class: 'col mono small-text' });
    for (const [connId, log] of App.session.lastSentLog) {
      const p = App.state.part(connId);
      body.appendChild(el('div', { class: 'col' },
        el('strong', {}, p?.name || connId),
        el('span', {}, `tokens: ${log.tokens?.join(', ') || '—'}`),
        el('span', {}, `paredes: ${log.walls?.join(', ') || '—'}`),
        el('span', { class: 'hint' }, new Date(log.t).toLocaleTimeString('pt-BR'))));
    }
    if (!App.session.lastSentLog.size) body.appendChild(el('p', { class: 'hint' }, 'Ainda não houve envio de névoa/estado.'));
    this.modal('Último envio por jogador', body);
  }
  linkDialog(connId) {
    const players = App.state.campaign.players;
    this.ctx(innerWidth / 2, 140, players.map(p => [p.name, () => {
      App.state.linkDevice(connId, p.id);
      this.toast(`Aparelho vinculado a ${p.name}.`, 'ok');
      // só mover/ver pela luz funciona se o jogador for DONO de um token: se não for, oferece escolher um agora
      const sc = App.state.scene(); if (!sc) return;
      if (sc.tokens.some(t => t.type !== 'source' && (t.owners || []).includes(p.id))) return;
      const cand = sc.tokens.filter(t => t.type !== 'source');
      if (!cand.length) { this.toast(`${p.name} não tem token nesta cena.`, 'warn', 4000); return; }
      this.toast(`${p.name} ainda não é dono de nenhum token. Escolha qual dar a ele.`, 'warn', 5000);
      setTimeout(() => this.ctx(innerWidth / 2, 140, cand.map(t => [`Token: ${t.name || t.id}${(t.owners || []).length ? ' (já tem dono)' : ''}`, () => {
        t.owners = [...new Set([...(t.owners || []), p.id])];
        if (!(t.vision > 0)) t.vision = 6; // sem visão o token não emite luz para o jogador
        App.state.markDirty();
        App.fog?.invalidate?.(true); // reenvia tokens e névoa a todos
        App.state.sendSnapshot(connId);
        App.render?.dirty();
        this.toast(`Token ${t.name || ''} agora é de ${p.name}.`, 'ok');
      }])), 50);
    }]));
  }

  // ================= barra inferior =================
  buildBottomBar() {
    const bar = el('div', { id: 'bottombar', class: 'bottombar' });
    // jogadores + barras
    bar.appendChild(el('div', { id: 'players-dock', class: 'players-dock' }));
    // rolagem rápida
    const quick = el('div', { class: 'quick-dice' },
      el('input', { class: 'inp mono small', placeholder: 'd20' }),
      el('button', { class: 'btn tiny', title: 'Rolar', onclick: (e) => {
        const inp = e.target.parentElement.querySelector('input');
        const expr = inp.value.trim() || 'd20';
        App.state.isHost ? App.dice.gmRoll(expr, 'public') : App.dice.playerRoll(expr, 'public');
        inp.value = '';
      } }, svgIcon('dice', 15)));
    bar.appendChild(quick);
    // relógio
    const clockBox = el('div', { class: 'clock-box' },
      el('button', { class: 'clock', id: 'clock-display', title: 'Relógio da sessão', onclick: () => this.clockMenu() }, svgIcon('clock', 14), el('span', { id: 'clock-txt' }, '0:00')),
      App.state.isHost ? el('button', { class: 'btn tiny', onclick: () => this.breakMenu() }, svgIcon('pausecircle', 14), ' Intervalo') : null,
    );
    bar.appendChild(clockBox);
    // ficha do jogador (Ordem Paranormal) — painel embutido ficha/index.html
    if (!App.state.isHost) bar.appendChild(el('button', { class: 'tbtn', title: 'Minha ficha', 'data-tip': 'Ficha', onclick: () => App.ficha.openOwn() }, svgIcon('filetext', 19)));
    // som
    bar.appendChild(el('button', { class: 'tbtn', title: 'Som', onclick: () => this.soundMenu() }, svgIcon('vol', 19)));
    // caminho da conexão (VPN ou internet) — jogador/espectador
    if (!App.state.isHost) bar.appendChild(el('span', { id: 'conn-path', class: 'badge', title: 'Caminho da conexão' }, '…'));
    // reações
    bar.appendChild(el('button', { class: 'tbtn', title: 'Reações', onclick: () => this.reactionMenu() }, svgIcon('smile', 19)));
    // notas (jogador)
    if (!App.state.isHost) bar.appendChild(el('button', { class: 'tbtn', title: 'Minhas notas', onclick: () => this.notesDialog() }, svgIcon('book', 19)));
    // menu mestre
    if (App.state.isHost) bar.appendChild(el('button', { class: 'tbtn', title: 'Menu', onclick: () => this.gmMenu() }, svgIcon('menu', 19)));
    this.root.appendChild(bar);
  }

  refreshPlayers() {
    const dock = $('#players-dock'); if (!dock) return;
    dock.innerHTML = '';
    const isGm = App.state.isHost;
    const players = isGm ? App.state.playersFor(null) : (App.state.view?.players || []);
    for (const p of players) {
      const wrap = el('div', { class: 'player-chip' });
      const icon = el('div', { class: 'p-icon', style: { background: p.iconHash ? '#222' : p.color } },
        p.iconHash ? el('img', { src: '' }) : el('span', {}, (p.name[0] || '?').toUpperCase()));
      if (p.iconHash) App.assets.getUrl(p.iconHash).then(u => { if (u) icon.querySelector('img').src = u; });
      icon.title = p.name;
      icon.addEventListener('click', () => {
        if (!isGm && p.own) {
          const own = [...App.state.view.tokens.values()].find(t => (t.owners || []).includes(p.id));
          if (own) App.render.panTo(own.x, own.y);
          else this.barsDialog();
        } else this.playerMenu(p);
      });
      // badge de ficha importada (clicável: abre a ficha)
      const badge = p.sheet ? el('span', { class: 'sheet-flag', title: 'Ficha importada — abrir', onclick: (e) => { e.stopPropagation(); if (isGm) App.ficha.openView(p.id); else if (p.own) App.ficha.openOwn(); } }, svgIcon('filetext', 10)) : null;
      wrap.appendChild(el('div', { class: 'p-icon-wrap' }, icon, badge));
      const barsBox = el('div', { class: 'p-bars' });
      for (const b of p.bars || []) this.drawBar(barsBox, b, p);
      wrap.appendChild(barsBox);
      dock.appendChild(wrap);
    }
    if (!players.length) dock.appendChild(el('span', { class: 'hint' }, isGm ? 'Nenhum jogador na campanha ainda.' : ''));
  }
  drawBar(box, b, p) {
    const pct = clamp((b.current / (b.max || 1)) * 100, 0, 100);
    const low = pct < 25;
    const bar = el('div', { class: `res-bar ${low ? 'low' : ''}`, title: `${b.title}: ${b.current}/${b.max}` },
      el('div', { class: 'res-fill', style: { width: pct + '%', background: b.color } }),
      el('span', { class: 'res-txt' }, `${b.current}/${b.max}`));
    bar.addEventListener('click', (e) => { e.stopPropagation(); this.barAdjust(p, b, bar); });
    box.appendChild(bar);
  }
  barAdjust(p, b, anchor) {
    this.closeMenus();
    const set = (expr) => {
      if (App.state.isHost) App.resources.gmApply(p.id, { action: 'value', bar: { id: b.id, expr } });
      else App.resources.setValue(p.id, b.id, expr);
    };
    const m = el('div', { class: 'ctx-menu bar-pop' },
      el('div', { class: 'row' },
        el('button', { class: 'btn tiny', onclick: () => { set(-5); } }, '−5'),
        el('button', { class: 'btn tiny', onclick: () => { set(-1); } }, '−1'),
        el('button', { class: 'btn tiny', onclick: () => { set(1); } }, '+1'),
        el('button', { class: 'btn tiny', onclick: () => { set(5); } }, '+5')),
      (() => { const i = el('input', { class: 'inp tiny', placeholder: '-7, +3 ou =12' }); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { set(i.value); this.closeMenus(); } }); return i; })(),
      el('button', { class: 'ctx-item', onclick: () => { this.barsDialog(p); this.closeMenus(); } }, 'Editar barras…'),
    );
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.left = clamp(r.left, 8, innerWidth - 240) + 'px';
    m.style.bottom = (innerHeight - r.top + 6) + 'px';
  }
  playerMenu(p) {
    const isGm = App.state.isHost;
    const own = !isGm && p.own;
    this.ctx(innerWidth - 200, innerHeight - 320, [
      own ? ['Trocar meu ícone…', () => {
        const inp = el('input', { type: 'file', accept: 'image/*' });
        inp.addEventListener('change', async () => {
          const f = inp.files[0]; if (!f) return;
          await App.resources.setPlayerIcon(f);
          this.toast('Ícone atualizado.', 'ok');
        });
        inp.click();
      }, null, 'image'] : null,
      isGm || own ? ['Editar barras…', () => this.barsDialog(p), null, 'bars'] : null,
      isGm ? ['Importar ficha…', () => App.ficha.importFor(p.id), null, 'upload'] : null,
      isGm ? ['Ver ficha' + (p.sheet ? '…' : ' (vazia)…'), () => App.ficha.openView(p.id), null, 'filetext'] : null,
      isGm ? ['Vincular aparelho…', () => this.linkDialog([...App.state.participants.entries()].find(([, x]) => x.playerId === p.id)?.[0] || ''), null, 'link'] : null,
      isGm ? ['Ver como este jogador', () => { const c = [...App.state.participants.entries()].find(([, x]) => x.playerId === p.id); if (c) App.session.setViewAs(c[0]); }, null, 'eye'] : null,
      isGm ? ['Remover da mesa', async () => { const c = [...App.state.participants.entries()].find(([, x]) => x.playerId === p.id); if (c && await this.confirm(`Desconectar ${p.name}?`)) App.state.removeParticipant(c[0]); }, 'warn', 'trash'] : null,
    ]);
  }
  barsDialog(p) {
    const isGm = App.state.isHost;
    const target = p || (isGm ? null : App.state.view.players.find(x => x.own));
    if (!target) { this.toast('Jogador não encontrado.', 'warn'); return; }
    const canEdit = isGm || target.own;
    const send = (msg) => {
      if (isGm) App.resources.gmApply(target.id, msg);
      else App.net.send({ k: 'resource.update', playerId: target.id, ...msg });
    };
    const body = el('div', { class: 'col' });
    const draw = () => {
      body.innerHTML = '';
      // relê o jogador a cada desenho: para o mestre, `target` é uma cópia que ficaria desatualizada após editar
      const fresh = (isGm ? App.state.playersFor(null) : (App.state.view?.players || [])).find(x => x.id === target.id) || target;
      const bars = fresh.bars || [];
      bars.forEach((b, i) => {
        const title = el('input', { class: 'inp tiny w80', value: b.title, disabled: !canEdit ? true : null });
        title.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, title: title.value } }));
        const color = el('input', { type: 'color', value: b.color, disabled: !canEdit ? true : null });
        color.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, color: color.value } }));
        const cur = el('input', { class: 'inp tiny w60', type: 'number', value: b.current, disabled: !canEdit ? true : null });
        cur.addEventListener('change', () => send({ action: 'value', bar: { id: b.id, expr: `=${Math.round(+cur.value || 0)}` } }));
        const max = el('input', { class: 'inp tiny w60', type: 'number', value: b.max, disabled: !canEdit ? true : null });
        max.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, max: +max.value || 1 } }));
        const show = el('input', { type: 'checkbox', checked: b.show ? true : null, disabled: !canEdit ? true : null });
        show.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, show: show.checked } }));
        const over = el('input', { type: 'checkbox', checked: b.allowOver ? true : null, disabled: !canEdit ? true : null });
        over.addEventListener('change', () => send({ action: 'update', bar: { id: b.id, allowOver: over.checked } }));
        const move = (dir) => {
          const arr = bars.slice();
          const j = i + dir;
          if (j < 0 || j >= arr.length) return;
          [arr[i], arr[j]] = [arr[j], arr[i]];
          send({ action: 'reorder', ids: arr.map(x => x.id) });
        };
        body.appendChild(el('div', { class: 'row wrap bar-edit' },
          title, color, cur, el('span', {}, '/'), max,
          el('label', { class: 'chk', title: 'Mostrar aos outros jogadores' }, show, svgIcon('eye', 13)),
          el('label', { class: 'chk', title: 'Permitir passar do máximo (vida temporária)' }, over, svgIcon('plus', 12)),
          canEdit ? el('button', { class: 'ibtn', title: 'Subir (mais visível)', onclick: () => { move(-1); setTimeout(draw, 300); } }, svgIcon('chevU', 15)) : null,
          canEdit ? el('button', { class: 'ibtn', title: 'Descer', onclick: () => { move(1); setTimeout(draw, 300); } }, svgIcon('chev', 15)) : null,
          canEdit ? el('button', { class: 'ibtn warn', title: 'Remover barra', onclick: () => { send({ action: 'delete', bar: { id: b.id } }); setTimeout(draw, 300); } }, svgIcon('trash', 14)) : null));
      });
      if (bars.length >= 4) body.appendChild(el('p', { class: 'hint' }, 'Limite de 4 barras por jogador.'));
      else if (canEdit) {
        const blankColor = { v: '#95a5a6' };
        const swatches = el('div', { class: 'row' }, COLORS8.map((c, idx) => {
          const s = el('span', { class: `swatch ${idx === 7 ? 'on' : ''}`, style: { background: c }, title: 'Cor da barra em branco' });
          s.addEventListener('click', () => { blankColor.v = c; swatches.querySelectorAll('.swatch').forEach(x => x.classList.remove('on')); s.classList.add('on'); });
          return s;
        }));
        body.appendChild(el('div', { class: 'col' },
          el('div', { class: 'row wrap' },
            BAR_PRESETS.map(pr => el('button', { class: 'btn tiny', style: { borderColor: pr.color }, title: `Adicionar barra ${pr.title}`, onclick: () => { send({ action: 'create', bar: { title: pr.title, color: pr.color, current: 10, max: 10, allowOver: false, show: false } }); setTimeout(draw, 300); } }, svgIcon('plus', 11), pr.title)),
            el('button', { class: 'btn tiny', onclick: () => { send({ action: 'create', bar: { title: 'Barra', color: blankColor.v, current: 10, max: 10, allowOver: false, show: false } }); setTimeout(draw, 300); } }, svgIcon('plus', 11), ' Em branco')),
          swatches));
      }
    };
    draw();
    this.modal(`Barras de ${target.name}`, body);
  }

  clockMenu() {
    if (!App.state.isHost) { this.toast(`Relógio da sessão: ${App.clock.display()}`, 'info'); return; }
    this.ctx(innerWidth / 2 - 60, innerHeight - 180, [
      [App.clock.running ? 'Parar relógio' : 'Iniciar relógio', () => App.clock.running ? App.clock.stop() : App.clock.start(), null, App.clock.running ? 'pausecircle' : 'play'],
      ['Zerar (soma ao total da campanha)', () => App.clock.reset(), null, 'rotateccw'],
      ['Intervalo…', () => this.breakMenu(), null, 'coffee'],
    ]);
  }
  breakMenu() {
    if (!App.state.isHost) return;
    const items = [5, 10, 15].map(m => [`${m} minutos`, () => App.clock.startBreak(m)]);
    items.push(['Outra duração…', async () => { const v = await this.promptText('Duração do intervalo (minutos)', '20'); if (v) App.clock.startBreak(parseInt(v) || 0); }]);
    items.push(['Sem contagem', () => App.clock.startBreak(0)]);
    if (App.clock.breakActive) items.push(['Retomar agora', () => App.clock.endBreak()]);
    this.ctx(innerWidth / 2 - 60, innerHeight - 260, items);
  }
  soundMenu() {
    const A = App.audio, S = App.spatial;
    this.closeMenus();
    const m = el('div', { class: 'ctx-menu sound-pop' },
      el('div', { class: 'au-pop-title' }, auIcon('vol', 15), el('span', {}, 'Som')));
    const addFader = (label, ic, get, set, mute) => m.appendChild(this._auFader({ label, icon: auIcon(ic, 14), get, set, mute }).row);
    if (App.state.isHost) {
      addFader('Geral', 'vol', () => A.volumes.master, (v) => A.setVolume('master', v), { get: () => A.mutes.master, set: (v) => A.setMute('master', v) });
      addFader('Monitor local', 'phones', () => A.volumes.monitor, (v) => A.setVolume('monitor', v), { get: () => A.mutes.monitor, set: (v) => A.setMute('monitor', v) });
      m.appendChild(el('button', { class: 'ctx-item', onclick: () => { this.closeMenus(); document.querySelector('[data-tab="audio"]')?.click(); } }, 'Painel de áudio…'));
    } else {
      addFader('Rádio', 'radio', () => A.radioVol, (v) => A.setRadioVolume(v), { get: () => A.radioMuted, set: (v) => A.setRadioMuted(v) });
      addFader('Sons de token', 'crosshair', () => S.settings.volume, (v) => S.setVolume(v), { get: () => S.settings.muted, set: (v) => S.setMuted(v) });
    }
    document.body.appendChild(m);
    m.style.left = (innerWidth - 300) + 'px';
    m.style.bottom = '70px';
  }
  reactionMenu() {
    const RE = [['ok', 'Ok', 'checkcircle'], ['wait', 'Espera', 'clock'], ['confused', 'Não entendi', 'helpcircle'], ['pause', 'Preciso de pausa', 'pausecircle']];
    this.ctx(innerWidth - 220, innerHeight - 280, RE.map(([k, label, icon]) => [label, () => {
      if (App.state.isHost) {
        const msg = { k: 'reaction', name: 'Mestre', key: k, t: Date.now() };
        App.state.broadcast(msg);
        this.showReaction(msg); // o mestre também vê o próprio balão
      } else App.net.send({ k: 'reaction', key: k });
    }, null, icon]));
  }
  gmMenu() {
    this.ctx(innerWidth - 220, innerHeight - 320, [
      ['Exportar campanha (.vtt.zip)', async () => { const blob = await App.storage.exportZip(App.state.campaign); const { downloadBlob } = await import('./util.js'); downloadBlob(blob, 'campanha.vtt.zip'); }, null, 'download'],
      ['Importar campanha…', () => App.main.importCampaign(), null, 'upload'],
      ['Pasta de backup automático…', async () => { if (await App.storage.chooseBackupFolder()) this.toast('Pasta escolhida. Backups serão gravados lá.', 'ok'); }, null, 'archive'],
      ['Configurações…', () => this.settingsDialog(), null, 'settings'],
      ['Links da sala', () => App.main.showLinksAgain(), null, 'link'],
      ['Ver como…', () => this.cycleViewAs(), null, 'eye'],
    ]);
  }
  settingsDialog() {
    const st = App.state.campaign.settings;
    const body = el('div', { class: 'col' });
    const chk = (label, get, set) => {
      const c = el('input', { type: 'checkbox', checked: get() ? true : null });
      c.addEventListener('change', () => { set(c.checked); App.state.markDirty(); });
      body.appendChild(el('label', { class: 'chk' }, c, ' ' + label));
    };
    chk('Paredes bloqueiam arraste de tokens de jogadores', () => st.blockMove, v => { st.blockMove = v; App.state.broadcast({ k: 'settings.update', blockMove: !!v }); });
    chk('Jogador precisa de aprovação para abrir porta', () => App.state.scene().doorApproval, v => App.state.scene().doorApproval = v);
    chk('Pausar música no intervalo', () => st.pauseMusicOnBreak, v => st.pauseMusicOnBreak = v);
    chk('Som curto quando alguém cai', () => st.warnDisconnect !== false, v => st.warnDisconnect = v);
    chk('Backup automático ligado', () => st.backupOn, v => st.backupOn = v);
    const bi = el('input', { class: 'inp tiny w80', type: 'number', value: st.backupEveryMin, min: 5, step: 5 });
    bi.addEventListener('change', () => { st.backupEveryMin = parseInt(bi.value) || 30; App.state.markDirty(); });
    body.appendChild(el('label', { class: 'row' }, el('span', { class: 'hint' }, 'Intervalo do backup (min)'), bi));
    const sc = App.state.scene();
    chk('Paredes visíveis: só portas (por cena)', () => (sc.wallStyle || st.wallStyle) === 'doors', v => { sc.wallStyle = v ? 'doors' : 'lines'; App.state.markDirty(); App.state.broadcastWalls(); });
    chk('Direção do som segue a rotação do token do ouvinte (por cena)', () => sc.soundFollowRotation, v => { sc.soundFollowRotation = v; App.state.markDirty(); App.spatial.touch(); });
    body.appendChild(el('p', { class: 'hint' }, `Tempo total da campanha: ${Math.round((App.state.campaign.totalTimeMs || 0) / 60000)} min`));
    this.modal('Configurações', body);
  }

  // ================= notas do jogador =================
  async notesDialog() {
    const key = 'notes-' + (App.state.view?.roomName || 'mesa');
    let txt = await App.storage.kvGet(key) || '';
    const ta = el('textarea', { class: 'inp notes', rows: 12, maxlength: 20000 }, txt);
    ta.addEventListener('input', () => App.storage.kvSet(key, ta.value));
    this.modal('Minhas notas (só neste aparelho)', el('div', { class: 'col' }, ta,
      el('button', { class: 'btn small', onclick: async () => { const { downloadBlob } = await import('./util.js'); downloadBlob(new Blob([ta.value], { type: 'text/plain;charset=utf-8' }), 'minhas-notas.txt'); } }, svgIcon('download', 13), ' Exportar .txt')));
  }
  refreshNotes() {
    const pane = $('#pane-notes'); if (!pane || App.state.isHost) return;
    pane.innerHTML = '';
    pane.appendChild(el('p', { class: 'hint' }, 'Notas pessoais ficam só no seu aparelho, sem envio pela rede.'));
    pane.appendChild(el('button', { class: 'btn small', onclick: () => this.notesDialog() }, svgIcon('book', 14), ' Abrir notas'));
    pane.appendChild(el('h4', {}, 'Handouts recebidos'));
    const list = el('div', { class: 'col' });
    App.storage.kvGet('savedHandouts').then(saved => {
      App.storage.kvGet('receivedHandouts').then(recv => {
        const all = [...(saved || []), ...(recv || [])];
        const seen = new Set();
        for (const h of all.reverse()) {
          if (seen.has(h.hash)) continue;
          seen.add(h.hash);
          list.appendChild(el('div', { class: 'row' },
            el('span', { class: 'grow ellipsis' }, h.title || 'Handout'),
            el('button', { class: 'ibtn', title: 'Ver handout', onclick: () => App.handouts.openReceived(h) }, svgIcon('eye', 14))));
        }
        if (!seen.size) list.appendChild(el('span', { class: 'hint' }, 'Nada recebido ainda.'));
      });
    });
    pane.appendChild(list);
  }

  // ================= gabaritos (lista) =================
  refreshTemplateList() {
    const pane = $('#pane-tpl'); if (!pane) return;
    pane.innerHTML = '';
    if (!App.state.isHost) {
      const sub = el('div', { class: 'row wrap' },
        el('button', { class: 'btn tiny', onclick: () => { App.main.setPlayerTool('tpl-circle'); } }, 'Círculo'),
        el('button', { class: 'btn tiny', onclick: () => { App.main.setPlayerTool('tpl-cone'); } }, 'Cone'),
        el('button', { class: 'btn tiny', onclick: () => { App.main.setPlayerTool('tpl-square'); } }, 'Cubo'));
      pane.append(el('p', { class: 'hint' }, 'Ferramenta de gabarito (origem e arraste):'), sub);
      // ferramenta do jogador: seleciona régua/gabarito
      const tools = el('div', { class: 'row wrap' },
        el('button', { class: 'btn small', onclick: () => App.main.setPlayerTool('select') }, 'Selecionar'),
        el('button', { class: 'btn small', onclick: () => App.main.setPlayerTool('ruler') }, 'Régua'),
        el('button', { class: 'btn small', onclick: () => App.main.setPlayerTool('tpl-circle') }, 'Gabarito'),
      );
      pane.append(el('p', { class: 'hint' }, 'Ferramentas (toque longo no vazio = ping):'), tools);
    }
    const list = el('div', { class: 'col' });
    for (const t of App.templates.active) {
      const toks = App.templates.tokensInside(t);
      list.appendChild(el('div', { class: 'col tpl-row' },
        el('div', { class: 'row' },
          el('span', { class: 'grow' }, t.gm ? svgIcon('star', 13) : null, App.templates.describe(t)),
          t.gm ? el('button', { class: `ibtn pinbtn${t.pinned ? ' on' : ''}`, title: t.pinned ? 'Desafixar' : 'Fixar', onclick: () => t.pinned ? App.templates.unpin(t) : App.templates.pin(t) }, svgIcon('pin', 14)) : null,
          el('button', { class: 'ibtn warn', title: 'Remover gabarito', onclick: () => App.templates.clear(t.id) }, svgIcon('trash', 14))),
        el('span', { class: 'hint' }, toks.length ? `Tokens: ${toks.map(x => x.nameVisible === false ? '?' : x.name).join(', ')}` : 'Nenhum token na área.')));
    }
    pane.append(el('h4', {}, 'Gabaritos ativos'), list);
  }

  // ================= banners e overlays =================
  refreshViewAs() {
    const b = $('#viewas-banner'); if (!b) return;
    const va = App.session.viewAs;
    if (!va) { b.classList.add('hidden'); return; }
    const name = va === 'group' ? 'Grupo' : (App.state.part(va)?.name || 'jogador');
    b.classList.remove('hidden');
    b.innerHTML = '';
    b.append(el('span', {}, `Vendo como: ${name} (edição bloqueada)`),
      el('button', { class: 'btn small', onclick: () => App.session.setViewAs(null) }, 'Sair (Esc)'));
  }
  cycleViewAs() {
    const opts = [null, 'group', ...[...App.state.participants.entries()].filter(([, p]) => p.role === 'player').map(([id]) => id)];
    const i = opts.indexOf(App.session.viewAs);
    App.session.setViewAs(opts[(i + 1) % opts.length]);
  }
  refreshBreakBanner(zero = false) {
    const b = $('#break-banner'); if (!b) return;
    const active = App.clock.breakActive;
    if (!active) { b.classList.add('hidden'); return; }
    b.classList.remove('hidden');
    b.innerHTML = '';
    let txt;
    if (zero || (App.clock.breakCountdown && App.clock.breakRemainingClient?.() <= 0)) {
      txt = 'Voltando… — o mestre vai retomar a mesa';
    } else if (App.clock.breakCountdown) {
      const rem = App.state.isHost ? App.clock.breakRemaining() : App.clock.breakRemainingClient();
      const volta = new Date(Date.now() + rem).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      txt = `Mesa em pausa — volta às ${volta} (${App.clock.display()})`;
    } else {
      txt = 'Mesa em pausa';
    }
    b.append(el('span', {}, txt),
      App.state.isHost ? el('button', { class: 'btn small', onclick: () => App.clock.endBreak() }, 'Retomar') : null);
  }
  onConnPath(p) {
    const elx = $('#conn-path');
    if (elx) {
      elx.textContent = p === 'vpn' ? 'VPN' : 'internet';
      elx.title = p === 'vpn' ? 'Conexão pela rede Radmin VPN' : 'Conexão pela internet';
    }
    this.toast(`Conexão: ${p === 'vpn' ? 'rede Radmin VPN' : 'internet'}`, 'info', 4000);
  }
  refreshClock() { this.refreshClockText(); this.refreshBreakBanner(); }
  refreshClockText() { const c = $('#clock-txt'); if (c) c.textContent = App.clock.display(); }
  showPing(msg) { App.render.addPing(msg.x, msg.y); }
  showRuler(msg) { App.render.addRuler(msg.a, msg.b); }
  handleRemoteOverlay(msg) {
    if (msg.k === 'ping') App.render.addPing(msg.x, msg.y);
    else if (msg.k === 'ruler') App.render.addRuler(msg.a, msg.b);
    else if (msg.k === 'reaction') this.showReaction(msg);
    else if (msg.k === 'template.show') App.templates.remoteShow(msg);
  }
  showReaction(msg) {
    const dock = $('#players-dock');
    const chips = [...(dock?.children || [])];
    const chip = chips.find(c => c.querySelector('.p-icon')?.title === msg.name);
    const key = { ok: 'Ok!', wait: 'Espera…', confused: 'Não entendi', pause: 'PRECISO DE PAUSA' }[msg.key] || '…';
    const icon = { ok: 'checkcircle', wait: 'clock', confused: 'helpcircle', pause: 'pausecircle' }[msg.key] || 'infocircle';
    const bal = el('div', { class: `reaction-bal ${msg.key === 'pause' ? 'warn' : ''}` }, svgIcon(icon, 13), key);
    (chip || document.body).appendChild(bal);
    if (msg.key === 'pause' && App.state.isHost) this.toast(`${msg.name} pediu pausa!`, 'warn', 6000);
    setTimeout(() => bal.remove(), 5000);
  }
  setAssetProgress(hash, p) {
    let bar = $('#asset-progress');
    if (p == null) { bar?.remove(); return; }
    if (!bar) { bar = el('div', { id: 'asset-progress', class: 'asset-progress' }, el('div', { class: 'ap-fill' }), el('span', { class: 'ap-txt' })); document.body.appendChild(bar); }
    bar.querySelector('.ap-fill').style.width = Math.round(p * 100) + '%';
    bar.querySelector('.ap-txt').textContent = 'Recebendo mapa/arquivos…';
  }
  refreshSoundIndicator(sounds) {
    const box = $('#sound-indicator'); if (!box) return;
    box.innerHTML = '';
    if (!sounds?.length) return;
    for (const s of sounds) {
      const a = s.dir * 180 / Math.PI;
      const edge = Math.round(((a % 360) + 360) % 360 / 45) % 8;
      const pos = [['50%', '4%'], ['85%', '12%'], ['93%', '50%'], ['85%', '88%'], ['50%', '96%'], ['15%', '88%'], ['7%', '50%'], ['15%', '12%']][edge];
      const d = el('div', { class: 'snd-arrow', style: { left: pos[0], top: pos[1], opacity: Math.max(0.25, s.vol) } }, svgIcon('music', 16));
      box.appendChild(d);
    }
  }
  refreshSelection() { App.render?.dirty(); this.refreshTokenBars(); }
  // painel do token selecionado: barras de monstros/NPCs (só o mestre; nunca sobre o token)
  refreshTokenBars() {
    if (!App.state?.isHost || !App.tokens) return;
    let box = $('#token-bars');
    const sel = App.tokens.selectedTokens() || [];
    // além das barras: tocha (acender/intensidade/oscilação) e emissor de som (ligar/tocar) ganham controles ao vivo
    const withCtl = sel.filter(t => (t.bars || []).length || t.type === 'torch' || t.type === 'source');
    if (!withCtl.length) { box?.remove(); return; }
    if (!box) { box = el('div', { id: 'token-bars' }); this.root.appendChild(box); }
    box.innerHTML = '';
    for (const t of withCtl) {
      box.appendChild(el('div', { class: 'row' }, el('strong', { class: 'ellipsis', style: { maxWidth: '160px' } }, t.name)));
      if (t.type === 'torch') this.drawTorchControls(box, t);
      if (t.type === 'source') this.drawEmitterControls(box, t);
      if ((t.bars || []).length) {
        const barsBox = el('div', { class: 'p-bars' });
        for (const b of t.bars) this.drawTokenBar(barsBox, t, b);
        box.appendChild(barsBox);
      }
    }
  }
  // ---------- tocha ----------
  toggleTorch(t, on) {
    t.torch = newTorch(t.torch);
    t.torch.on = on == null ? t.torch.on === false : !!on;
    App.state.hostUpdateTokens([t]); // reenvia o token (ícone aceso/apagado) e recalcula a névoa
  }
  // controles deslizantes: a névoa e a rede são atualizadas no máximo ~12×/s, sem redesenhar o painel (senão o arraste do slider se perde)
  torchLive(t) {
    App.render?.dirty();
    if (this._torchT) return;
    this._torchT = setTimeout(() => { this._torchT = null; App.state.markDirty(); App.fog?.invalidate(); }, 80);
  }
  drawTorchControls(box, t) {
    t.torch = newTorch(t.torch);
    const T = t.torch;
    const mk = (label, key, min, max) => {
      const val = el('span', { class: 'hint w40' }, Math.round(T[key] * 100) + '%');
      const r = el('input', { type: 'range', min, max, step: 5, value: Math.round(T[key] * 100), class: 'grow', 'aria-label': label });
      r.addEventListener('input', () => { T[key] = +r.value / 100; val.textContent = r.value + '%'; this.torchLive(t); });
      return el('div', { class: 'tk-row' }, el('span', { class: 'hint tk-lab' }, label), r, val);
    };
    box.appendChild(el('div', { class: 'col tk-ctl' },
      el('button', { class: `btn small ${T.on === false ? '' : 'primary'}`, onclick: () => this.toggleTorch(t) }, svgIcon('flame', 14), T.on === false ? ' Apagada — acender' : ' Acesa — apagar'),
      mk('Intensidade', 'intensity', 10, 100),
      mk('Oscilação', 'flicker', 0, 100)));
  }
  // ---------- emissor de som ----------
  toggleEmitter(t, on) {
    t.emitOn = on == null ? t.emitOn === false : !!on;
    if (t.emitOn) delete t.emitOn; // ligado é o padrão: não polui o .vtt.zip
    else t.emitOn = false;
    App.state.hostUpdateTokens([t]);
    App.spatial?.autoSync?.(true);
  }
  drawEmitterControls(box, t) {
    const snd = (t.sounds || []).map((s, i) => ({ s, i })).filter(x => x.s.hash);
    const playing = (i) => [...(App.spatial?.active.values() || [])].some(x => x.tokenId === t.id && x.slot === i);
    box.appendChild(el('div', { class: 'col tk-ctl' },
      el('button', { class: `btn small ${t.emitOn === false ? '' : 'primary'}`, onclick: () => { this.toggleEmitter(t); } }, svgIcon('music', 14), t.emitOn === false ? ' Desligado — ligar' : ' Ligado — desligar'),
      snd.length ? el('div', { class: 'row wrap' },
        snd.map(({ s, i }) => el('button', { class: `btn tiny ${playing(i) ? 'primary' : ''}`, title: `${s.name || 'Som ' + (i + 1)}: ${playing(i) ? 'parar' : 'tocar'}`, onclick: () => { if (playing(i)) App.spatial.stopSlot(t.id, i); else App.spatial.play(t, i); this.refreshTokenBars(); } }, `${playing(i) ? '■' : '▶'} ${s.name || (i + 1)}`))) : el('span', { class: 'hint' }, 'Sem sons: edite o token e escolha os arquivos.')));
  }
  drawTokenBar(box, t, b) {
    const pct = clamp((b.current / (b.max || 1)) * 100, 0, 100);
    const bar = el('div', { class: `res-bar ${pct < 25 ? 'low' : ''}`, title: `${b.title}: ${b.current}/${b.max}` },
      el('div', { class: 'res-fill', style: { width: pct + '%', background: b.color || '#e74c3c' } }),
      el('span', { class: 'res-txt' }, `${b.current}/${b.max}`));
    bar.addEventListener('click', (e) => { e.stopPropagation(); this.tokenBarAdjust(t, b, bar); });
    box.appendChild(bar);
  }
  tokenBarAdjust(t, b, anchor) {
    this.closeMenus();
    const set = (expr) => {
      let v = b.current;
      if (typeof expr === 'number') v = b.current + expr;
      else {
        const s = String(expr).trim();
        const m = /^([+-]\d+)$/.exec(s); if (m) v = b.current + (+m[1]);
        else { const e2 = /^=(\d+)$/.exec(s); if (e2) v = +e2[1]; }
      }
      v = Math.round(v);
      if (v > b.max && !b.allowOver) v = b.max;
      b.current = v;
      App.state.hostUpdateTokens([t]);
    };
    const m = el('div', { class: 'ctx-menu bar-pop' },
      el('div', { class: 'row' },
        el('button', { class: 'btn tiny', onclick: () => set(-5) }, '−5'),
        el('button', { class: 'btn tiny', onclick: () => set(-1) }, '−1'),
        el('button', { class: 'btn tiny', onclick: () => set(1) }, '+1'),
        el('button', { class: 'btn tiny', onclick: () => set(5) }, '+5')),
      (() => { const i = el('input', { class: 'inp tiny', placeholder: '-7, +3 ou =12' }); i.addEventListener('keydown', (e) => { if (e.key === 'Enter') { set(i.value); this.closeMenus(); this.refreshTokenBars(); } }); return i; })());
    document.body.appendChild(m);
    const r = anchor.getBoundingClientRect();
    m.style.left = clamp(r.left, 8, innerWidth - 240) + 'px';
    m.style.bottom = (innerHeight - r.top + 6) + 'px';
  }
  refreshUndoButtons() {
    const u = $('#tool-undo'), r = $('#tool-redo');
    if (u) u.disabled = !App.undo?.canUndo();
    if (r) r.disabled = !App.undo?.canRedo();
  }
  refreshLocks() { this.toast(`Mapa: ${App.state.scene().locks.map ? 'travado' : 'livre'} · Paredes: ${App.state.scene().locks.walls ? 'travadas' : 'livres'}`, 'info', 1600); }
  resyncTokens() { App.net.send({ k: 'resync' }); }
  onSnapshot() { this.refreshPlayers(); this.refreshRolls(); this.refreshInitiative?.(); }
  askDoorApproval(name, wall, approve) {
    if (this._doorAsk) return;
    this._doorAsk = true;
    const ov = el('div', { class: 'overlay' },
      el('div', { class: 'modal' },
        el('p', {}, `${name} pede para abrir uma porta.`),
        el('div', { class: 'row' },
          el('button', { class: 'btn', onclick: () => { ov.remove(); this._doorAsk = false; } }, 'Negar'),
          el('button', { class: 'btn primary', onclick: () => { ov.remove(); this._doorAsk = false; approve(); } }, 'Aprovar'))));
    document.body.appendChild(ov);
  }
}


