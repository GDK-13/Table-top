// main.js — inicialização e rotas (#/host, #/join/<id>, #/watch/<id>)
import { App } from './util.js';
import * as util from './util.js';
import { svgIcon } from './icons.js';
import * as storage from './storage.js';
import { State, newCampaign } from './state.js';
import { HostNet, ClientNet } from './net.js';
import { Render } from './render.js';
import { Input } from './input.js';
import { UI } from './ui.js';
import { Tokens } from './tokens.js';
import { Resources } from './resources.js';
import { Initiative } from './initiative.js';
import { Undo } from './undo.js';
import { Clock } from './clock.js';
import { Session, Assets } from './session.js';
import { Templates } from './templates.js';
import { Handouts } from './handouts.js';
import { Walls } from './walls.js';
import { Fog } from './fog.js';
import { Dice } from './dice.js';
import { AudioEngine } from './audio.js';
import { MicEngine } from './mic.js';
import { Spatial } from './spatial.js';
import { AudioBridge } from './audiobridge.js';
import { Ficha } from './ficha.js';

class Main {
  constructor() {
    App.util = util;
    App.storage = storage;
    App.main = this;
    this.role = null;
    this.winId = util.uid('w'); // endereço desta janela para o painel de áudio desacoplado
  }

  async boot() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }
    const h = location.hash;
    if (h.startsWith('#/join/')) return this.routeJoin(decodeURIComponent(h.slice(7)), 'player');
    if (h.startsWith('#/watch/')) return this.routeJoin(decodeURIComponent(h.slice(8)), 'spectator');
    if (h === '#/host') return this.routeHost();
    return this.routeLanding();
  }

  routeLanding() {
    App.ui = new UI();
    App.ui.root.innerHTML = '';
    const card = util.el('div', { class: 'lobby' },
      util.el('h1', {}, 'VTT Pessoal'),
      util.el('p', { class: 'hint' }, 'Mesa virtual para RPG: mapa, tokens, névoa, dados e trilha sonora. Sem servidor, sem conta.'),
      util.el('button', { class: 'btn primary big', onclick: () => { location.hash = '#/host'; } }, 'Sou o mestre'),
      util.el('p', { class: 'hint' }, 'Jogador? Use o link que o mestre enviou (…/#/join/código-da-sala).'),
      util.el('p', { class: 'hint' }, util.el('a', { href: 'README.md#readme' }, 'Guia rápido (README)')),
    );
    App.ui.root.appendChild(card);
  }

  // ================= MESTRE =================
  routeHost() {
    App.state = new State(true);
    App.ui = new UI();
    App.ui.buildLobby();
  }

  async chooseCampaign(isNew, silent = false) {
    if (isNew) {
      if (!silent && !await App.ui.confirm('Descartar a campanha atual não salva e começar outra?')) return;
      App.state.campaign = newCampaign('Nova campanha');
      await storage.kvSet('campaign', App.state.campaign);
      if (!silent) App.ui.toast('Nova campanha criada.', 'ok');
    } else {
      const saved = await storage.loadCampaign();
      if (saved) App.state.campaign = saved;
    }
  }

  async importCampaign() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.zip,.vtt.zip';
    inp.addEventListener('change', async () => {
      const f = inp.files[0]; if (!f) return;
      try {
        const camp = await storage.importZip(f);
        App.state.campaign = camp;
        await storage.kvSet('campaign', camp);
        App.ui.refreshLobby?.();
        App.ui.toast(`Campanha "${camp.name}" importada.`, 'ok');
        if (this.role === 'host' && App.state.scene()) {
          App.spatial?.stopAll?.();
          if (App.spatial) App.spatial.master = Math.min(1, Math.max(0, camp.settings?.tokenSoundVol ?? 1));
          if (App.audio) { App.audio.tracks = [...(camp.audio?.tracks || [])]; App.audio.sfx = [...(camp.audio?.sfx || [])]; App.audio.current = -1; App.audio.setAmbientList?.(camp.audio?.ambient || []); } // a rádio (e os grupos ambiente) acompanham a campanha importada
          App.fog.resetMasks(); App.ui.buildTable(); App.fog.invalidate(true);
          App.state.broadcastGrid(); // reenvia o estado novo aos jogadores conectados (antes ficavam com a cena antiga)
        }
      } catch (e) { App.ui.toast('Falha ao importar: ' + e.message, 'err'); }
    });
    inp.click();
  }

  async startHost(opts) {
    this.role = 'host';
    this._hostOpts = opts;
    await App.state.initHost(App.state.campaign);
    App.state.campaign.name = opts.name;

    App.net = new HostNet();
    App.net.onMessage = (connId, msg) => {
      App.session?.onAnyMessage(connId);
      if (msg && msg.k === 'join') {
        // App.session só existe após "Abrir mesa": sem a guarda, todo espectador
        // que entrasse antes disso era recusado com "limite de 4 espectadores"
        if (msg.role === 'spectator' && App.session && !App.session.canSpectatorJoin()) {
          App.net.send(connId, { k: 'action.reject', reason: 'limite de 4 espectadores' });
          setTimeout(() => App.net.drop(connId), 300);
          return;
        }
        const c = App.net.conns.get(connId);
        if (c) c.meta.role = msg.role === 'spectator' ? 'spectator' : 'player';
      }
      App.state.handleFromClient(connId, msg);
    };
    App.net.onOpen = () => {};
    App.net.onClose = (connId) => {
      const p = App.state.part(connId);
      if (p) { p.connected = false; App.ui?.refreshPlayers(); App.ui?.refreshChecklist(); }
    };
    await App.net.start({ radminIp: opts.radminIp, vpnOnly: opts.vpnOnly, manual: opts.manual });
    if (!App.state.campaign.audio) App.state.campaign.audio = { tracks: [], sfx: [] };
    App.ui.showRoomReady(App.net.roomId, opts.manual);
    storage.requestPersist();
  }

  openTable() {
    // guarda: reabrir "Links da sala" e clicar "Abrir mesa" de novo não pode
    // duplicar listeners de ponteiro/loops de renderização
    if (App.render) { document.querySelectorAll('.overlay').forEach(o => o.remove()); return; }
    document.querySelectorAll('.overlay').forEach(o => o.remove());
    App.render = new Render();
    App.walls = new Walls();
    App.fog = new Fog();
    App.tokens = new Tokens();
    App.resources = new Resources();
    App.initiative = new Initiative();
    App.undo = new Undo();
    App.clock = new Clock(true);
    App.session = new Session(true);
    App.assets = new Assets(true);
    App.templates = new Templates();
    App.handouts = new Handouts();
    App.dice = new Dice();
    App.audio = new AudioEngine(true);
    App.spatial = new Spatial(true);
    App.spatial.master = Math.min(1, Math.max(0, App.state.campaign.settings?.tokenSoundVol ?? 1));
    App.mic = new MicEngine(); // microfone do mestre (voz em stream própria, dispositivo escolhível — efeitos ficam em apps externos)
    App.audioBridge = new AudioBridge(); // painel de áudio em janela separada
    App.audioBridge.start();
    App.ficha = new Ficha(); // painel da ficha de personagem (jogador e mestre)
    App.input = new Input();
    // restaura faixas/efeitos/grupos ambiente da campanha
    for (const t of App.state.campaign.audio?.tracks || []) App.audio.tracks.push(t);
    for (const s of App.state.campaign.audio?.sfx || []) App.audio.sfx.push(s);
    App.audio.setAmbientList(App.state.campaign.audio?.ambient || []); // carrega desligado: o mestre religa o que quiser
    App.ui.buildTable();
    App.fog.invalidate(true);
    setTimeout(() => App.spatial?.autoSync?.(), 800); // emissores de som automáticos da cena ativa começam ao abrir a mesa
    App.session.keepAwake();
    // restaura o tempo da sessão salvo na campanha
    if (typeof App.state.campaign.sessionMs === 'number' && App.state.campaign.sessionMs > 0) {
      App.clock.elapsedMs = App.state.campaign.sessionMs;
      App.clock.running = false;
      App.ui.refreshClockText();
    }
    if (App.util.isTouch()) {
      App.ui.toast('No tablet, evite minimizar ou bloquear a tela durante a sessão — a mesa cai se a aba fechar.', 'warn', 7000);
    }
    // drop de token da biblioteca no canvas
    App.render.canvas.addEventListener('dragover', (e) => e.preventDefault());
    App.render.canvas.addEventListener('drop', (e) => {
      e.preventDefault();
      const data = e.dataTransfer.getData('text/plain');
      if (data.startsWith('lib:')) {
        const item = App.state.campaign.tokenLib.items.find(i => i.id === data.slice(4));
        if (item) {
          const p = App.render.screenToMap(e.clientX, e.clientY);
          App.tokens.placeFromLib(item, p.x, p.y);
        }
      }
    });
    App.render.fitMap();
  }

  showLinksAgain() {
    App.ui.showRoomReady(App.net.roomId, App.net.manual);
  }

  // ================= JOGADOR / ESPECTADOR =================
  async routeJoin(hostId, role) {
    this.role = role;
    App.state = new State(false);
    App.state.initClient();
    App.ui = new UI();
    App.ui.buildJoinScreen(role);
    this._pendingJoin = { hostId, role };
  }

  async joinAs(name, role, { onStatus } = {}) {
    this._initClientStack(name, role);
    App.net.onStatus = (s, d) => {
      onStatus?.(s, d);
      if (s === 'closed') App.spatial?.clientStop({ id: '*' }); // o mestre reenvia o que ainda toca ao reconectar
      if (s === 'closed') App.ui?.toast('Conexão caiu — reconectando…', 'warn');
    };
    App.net.connect(this._pendingJoin.hostId);
    this.buildPlayerTable();
    App.session.keepAwake();
  }

  _initClientStack(name, role) {
    App.state.initClient();
    App.render = new Render();
    App.walls = new Walls();
    App.fog = new Fog();
    App.tokens = new Tokens();
    App.resources = new Resources();
    App.initiative = new Initiative();
    App.clock = new Clock(false);
    App.session = new Session(false);
    App.assets = new Assets(false);
    App.templates = new Templates();
    App.handouts = new Handouts();
    App.dice = new Dice();
    App.audio = new AudioEngine(false);
    App.spatial = new Spatial(false);
    App.ui = new UI();
    App.input = new Input();
    App.net = new ClientNet();
    App.net.onMessage = (msg) => {
      if (msg.k === 'asset.chunk') { App.assets.onChunk(msg); return; }
      App.state.applyClient(msg);
    };
    App.net.onRadio = (stream) => App.audio.setRadioStream(stream);
    App.net.onVoice = (stream) => App.audio.setVoiceStream(stream);
    App.net.onPath = (p) => { this._path = p; App.ui?.onConnPath?.(p); };
    App.net.onOpen = async () => {
      const rid = await App.state.clientReconnectId();
      App.net.send({ k: 'join', name, role, reconnectId: rid, isMobile: util.isTouch(), audioReady: true });
    };
    // libera o áudio no clique (política de autoplay)
    App.spatial.spatialCtx().resume?.().catch?.(() => {});
    App.audioBridge = new AudioBridge(); // painel de áudio em janela separada (papel jogador)
    App.audioBridge.start();
    App.ficha = new Ficha(); // ficha do jogador: salva aqui e sincroniza com o mestre
  }

  async manualJoin(name, role, offerCode) {
    this._pendingJoin = { hostId: 'manual', role };
    this._initClientStack(name, role);
    const answer = await App.net.manualConnect(offerCode);
    this.buildPlayerTable();
    App.session.keepAwake();
    return answer;
  }

  buildPlayerTable() {
    App.ui.buildTable();
    // barra de ferramentas mínima do jogador
    const bar = util.el('div', { class: 'toolbar player-tools dock' });
    const mk = (tool, icon, title) => util.el('button', { class: `tbtn ${App.input.tool === tool ? 'active' : ''}`, 'data-t': tool, title, 'data-tip': title.replace(/\s*\(.*$/, ''), onclick: () => { App.input.tool = tool; bar.querySelectorAll('.tbtn').forEach(b => b.classList.remove('active')); bar.querySelector(`[data-t="${tool}"]`)?.classList.add('active'); if (tool.startsWith('tpl')) App.ui._onTab('tpl'); } }, svgIcon(icon, 19));
    bar.append(
      mk('select', 'select', 'Selecionar / mover'),
      mk('pan', 'pan', 'Mover mapa'),
      mk('ruler', 'ruler', 'Régua (G alterna vértice/centro)'),
      mk('tpl-circle', 'shapes', 'Gabaritos de área'),
    );
    document.getElementById('ui').appendChild(bar);
    // ferramentas por aba
    App.ui._setToolRemote = (t) => { App.input.tool = t; };
  }

  setPlayerTool(t) { App.input.tool = t; document.querySelectorAll('.player-tools .tbtn').forEach(b => b.classList.remove('active')); document.querySelector(`.player-tools [data-t="${t}"]`)?.classList.add('active'); }
}

const main = new Main();
window.App = App; // exposto para depuração no console
addEventListener('hashchange', () => location.reload());
main.boot().catch((e) => console.error('boot', e));
