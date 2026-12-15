// net.js — PeerJS em estrela, sinalização manual (reserva), modo Radmin VPN, rádio
import { App, uuid4 } from './util.js';

const STUN = { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] };

// ---------- interface comum de conexão ----------
// conn = { id, role, send(msg), close(), onMessage(fn), onOpen, onClose, pc, meta:{...} }

function makeConn(id, sendFn, closer, pc) {
  const c = { id, send: sendFn, close: closer, pc: pc || null, onMsg: null, onClosed: null, meta: { rtt: null, path: null, audioReady: false, isMobile: false } };
  c._handle = (data) => { try { c.onMsg && c.onMsg(data); } catch (e) { console.error('net handler', e); } };
  return c;
}

// ---------- Host ----------
export class HostNet {
  constructor() {
    this.peer = null;
    this.conns = new Map();   // connId -> conn
    this.onMessage = null;    // (connId, msg)
    this.onOpen = null;       // (connId)
    this.onClose = null;      // (connId)
    this.roomId = null;
    this.manual = false;
    this.manualOffers = new Map(); // code -> {pc, dc}
    this._radioStreams = new Map(); // connId -> MediaConnection
    this.radioStream = null;
    this.bitrate = 96000;
    // voz do mestre (mic): stream própria, separada da rádio
    this.voiceStream = null;
    this.voiceBitrate = 48000;
    this._voiceCalls = new Map(); // connId -> MediaConnection
    this._mediaPCs = new Map();   // connId -> Map(kind -> RTCPeerConnection) — modo sem broker
  }

  async start(opts = {}) {
    // opts: {roomId, radminIp, vpnOnly, manual}
    this.manual = !!opts.manual;
    this.radminIp = opts.radminIp || '';
    const stored = await App.storage.kvGet('hostRoomId');
    this.roomId = opts.roomId || stored || 'vtt-' + Math.random().toString(36).slice(2, 8);
    if (this.manual) { this.roomId = this.roomId + '-m'; return this.roomId; }

    const config = { iceServers: opts.vpnOnly ? [] : [STUN] };
    const peerOpts = { debug: 0, config };
    if (this.radminIp) {
      peerOpts.sdpTransform = (sdp) => this._injectRadmin(sdp, this.radminIp);
    }
    return new Promise((resolve, reject) => {
      // o link dos jogadores depende do ID: insiste no mesmo antes de sortear outro
      const newId = () => 'vtt-' + Math.random().toString(36).slice(2, 8);
      const tryId = (id, taken = 0, slow = 0, fresh = false) => {
        const p = new Peer(id, peerOpts);
        this.peer = p;
        let done = false;
        const retry = (ms, ...args) => { done = true; clearTimeout(to); try { p.destroy(); } catch (e) {} setTimeout(() => tryId(...args), ms); };
        const to = setTimeout(() => {
          if (done || this.opened) return;
          if (slow < 3) retry(0, id, taken, slow + 1, fresh);
          else { done = true; p.destroy(); reject(new Error('broker')); }
        }, 8000);
        p.on('open', () => {
          if (done) return;
          clearTimeout(to); this.opened = true;
          this.roomId = id;
          App.storage.kvSet('hostRoomId', id);
          resolve(id);
        });
        p.on('connection', (dc) => this._attachData(dc));
        p.on('call', (call) => this._attachCall(call));
        p.on('error', (err) => {
          if (done || err.type !== 'unavailable-id') return; // broker fora? o timeout acima cuida
          // após recarregar, o broker leva um tempo para liberar o ID (~30 s de tentativas)
          if (taken < 10) retry(3000, id, taken + 1, slow, fresh);
          else if (!fresh) retry(0, newId(), 0, 0, true);
          else { done = true; clearTimeout(to); p.destroy(); reject(new Error('broker')); }
        });
        p.on('disconnected', () => { try { if (!p.destroyed && !p.closed) p.reconnect(); } catch (e) {} });
      };
      tryId(this.roomId);
    });
  }

  _injectRadmin(sdp, ip) {
    // clona um candidato host UDP trocando o IP pelo IP Radmin
    const lines = sdp.split('\r\n');
    let tmpl = null, idx = -1;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (l.startsWith('a=candidate:') && l.includes(' typ host') && l.includes(' udp ')) {
        const parts = l.slice(12).split(' ');
        if (parts.length > 4 && !parts[4].endsWith('.local')) { tmpl = parts; idx = i; break; }
      }
    }
    if (tmpl) {
      const foundation = 100 + Math.floor(Math.random() * 800);
      const cand = `a=candidate:${foundation} 1 udp ${tmpl[3] || 1} ${ip} ${tmpl[5]} typ host generation 0`;
      lines.splice(idx + 1, 0, cand);
    }
    return lines.join('\r\n');
  }

  _attachData(dc) {
    const conn = makeConn(dc.peer, (m) => { try { dc.send(m); } catch (e) {} }, () => dc.close(), dc.peerConnection);
    this.conns.set(dc.peer, conn);
    dc.on('data', (d) => this.onMessage && this.onMessage(conn.id, d));
    dc.on('open', () => { this.onOpen && this.onOpen(conn.id); this._detectPath(conn); if (this.radioStream) this._mediaOne(conn.id, 'radio'); if (this.voiceStream) this._mediaOne(conn.id, 'voice'); });
    dc.on('close', () => this._drop(conn.id));
    dc.on('error', () => this._drop(conn.id));
    conn.dcRef = dc;
  }

  _attachCall(call) { // jogador devolvendo? não usado (host inicia chamadas)
    call.answer();
  }

  async _detectPath(conn) {
    try {
      const pc = conn.dcRef?.peerConnection;
      if (!pc) return;
      const stats = await pc.getStats();
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) {
          const remote = stats.get(r.remoteCandidateId);
          const ip = remote?.address || remote?.ip || '';
          conn.meta.path = ip.startsWith('26.') ? 'vpn' : 'net';
        }
      });
    } catch (e) {}
  }

  broadcast(msg, filter = null) {
    for (const [id, c] of this.conns) {
      if (!filter || filter(id, c)) { try { c.send(msg); } catch (e) {} }
    }
  }
  send(connId, msg) { const c = this.conns.get(connId); if (c) c.send(msg); }
  drop(connId) { const c = this.conns.get(connId); if (c) { c.close(); this._drop(connId); } }

  _drop(connId) {
    if (!this.conns.has(connId)) return;
    this.conns.delete(connId);
    for (const calls of [this._radioStreams, this._voiceCalls]) { try { calls.get(connId)?.close(); } catch (e) {} calls.delete(connId); } // não deixa chamada pendurada
    const pcs = this._mediaPCs.get(connId);
    if (pcs) { for (const pc of pcs.values()) { try { pc.close(); } catch (e) {} } this._mediaPCs.delete(connId); }
    this.onClose && this.onClose(connId);
  }

  // ---------- rádio / voz ----------
  setRadioStream(stream, bitrate = 96000) { this.radioStream = stream; this.bitrate = bitrate; this._pushMedia('radio'); }
  setVoiceStream(stream, bitrate = 48000) { this.voiceStream = stream; this.voiceBitrate = bitrate; this._pushMedia('voice'); }
  setBitrate(b) { this.bitrate = b; this._pushMedia('radio'); }

  _pushMedia(kind) {
    const stream = kind === 'voice' ? this.voiceStream : this.radioStream;
    if (!stream) return;
    for (const [connId, c] of this.conns) {
      if (c.meta?.role === 'spectator' || c.meta?.role === 'player') this._mediaOne(connId, kind);
    }
  }
  // uma conexão de mídia por jogador: chamada PeerJS (com broker) ou PC sinalizado
  // pelo canal de dados (sala sem broker). A track do msd nunca muda → sem renegociação.
  _mediaOne(connId, kind) {
    const stream = kind === 'voice' ? this.voiceStream : this.radioStream;
    if (!stream) return;
    if (this.peer) {
      const calls = kind === 'voice' ? this._voiceCalls : this._radioStreams;
      if (calls.has(connId)) return;
      try {
        const call = this.peer.call(connId, stream, { metadata: { kind } });
        calls.set(connId, call);
        call.on('close', () => calls.delete(connId));
        call.on('error', () => calls.delete(connId));
        setTimeout(() => this._applyBitrate(call, kind === 'voice' ? this.voiceBitrate : this.bitrate), 1500);
      } catch (e) {}
    } else {
      this._manualMedia(connId, kind, stream);
    }
  }
  _applyBitrate(call, bitrate) {
    try {
      const pc = call.peerConnection;
      if (!pc) return;
      for (const s of pc.getSenders()) {
        if (s.track?.kind === 'audio') {
          const p = s.getParameters();
          p.encodings = p.encodings || [{}];
          p.encodings[0].maxBitrate = bitrate;
          p.encodings[0].priority = 'high';
          s.setParameters(p).catch(() => {});
        }
      }
    } catch (e) {}
  }
  // sala sem broker: oferta de mídia via o próprio canal de dados já aberto
  _manualMedia(connId, kind, stream) {
    const conn = this.conns.get(connId);
    if (!conn) return;
    let pcs = this._mediaPCs.get(connId);
    if (!pcs) this._mediaPCs.set(connId, pcs = new Map());
    if (pcs.has(kind)) return; // já negociado; a track nunca muda
    const track = stream.getAudioTracks()[0];
    if (!track) return;
    try {
      const pc = new RTCPeerConnection({ iceServers: [STUN] });
      pcs.set(kind, pc);
      pc.addTrack(track, stream);
      pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') { try { pc.close(); } catch (e) {} pcs.delete(kind); } };
      (async () => {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await this._waitIce(pc);
        if (this.conns.has(connId) && pcs.get(kind) === pc) conn.send({ k: 'media.offer', kind, sdp: pc.localDescription.sdp });
        else { try { pc.close(); } catch (e) {} pcs.delete(kind); }
        setTimeout(() => {
          try { for (const s of pc.getSenders()) if (s.track?.kind === 'audio') { const p = s.getParameters(); p.encodings = p.encodings || [{}]; p.encodings[0].maxBitrate = kind === 'voice' ? this.voiceBitrate : this.bitrate; s.setParameters(p).catch(() => {}); } } catch (e) {}
        }, 1500);
      })();
    } catch (e) {}
  }
  _onMediaAnswer(connId, msg) {
    const pc = this._mediaPCs.get(connId)?.get(msg.kind);
    if (!pc) return;
    try { pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp }); } catch (e) {}
  }

  // ---------- sinalização manual (Sala sem broker) ----------
  async manualNewPlayer() {
    return new Promise((resolve) => {
      const pc = new RTCPeerConnection({ iceServers: [STUN] }); // sem broker, mas com STUN para internet
      const dc = pc.createDataChannel('vtt', { ordered: true });
      const conn = makeConn('manual-' + Math.random().toString(36).slice(2, 8), (m) => { try { dc.send(JSON.stringify(m)); } catch (e) {} }, () => pc.close(), pc);
      dc.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch (_) { return; } if (m.k === 'media.answer') { this._onMediaAnswer(conn.id, m); return; } this.onMessage && this.onMessage(conn.id, m); };
      dc.onopen = () => { this.conns.set(conn.id, conn); this.onOpen && this.onOpen(conn.id); if (this.radioStream) this._mediaOne(conn.id, 'radio'); if (this.voiceStream) this._mediaOne(conn.id, 'voice'); resolve({ code: null, connId: conn.id }); };
      conn.dcRef = { peerConnection: pc };
      pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') { this.conns.delete(conn.id); this.onClose && this.onClose(conn.id); } };
      const done = async () => {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await this._waitIce(pc);
        const code = btoa(JSON.stringify({ t: 'o', sdp: pc.localDescription.sdp }));
        resolve({ code, connId: conn.id });
      };
      this.manualOffers.set(conn.id, { pc, conn, done, answer: null });
      done();
    });
  }
  manualAcceptAnswer(connId, answerCode) {
    const entry = this.manualOffers.get(connId);
    if (!entry) return false;
    try {
      const data = JSON.parse(atob(answerCode.trim()));
      if (data.t !== 'a') return false;
      entry.pc.setRemoteDescription({ type: 'answer', sdp: data.sdp });
      return true;
    } catch (e) { return false; }
  }
  _waitIce(pc) {
    return new Promise((res) => {
      if (pc.iceGatheringState === 'complete') return res();
      const to = setTimeout(res, 2500);
      pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(to); res(); } });
    });
  }
}

// ---------- Cliente (jogador/espectador) ----------
export class ClientNet {
  constructor() {
    this.conn = null; // para o mestre
    this.onMessage = null;
    this.onOpen = null;
    this.onClose = null;
    this.onStatus = null; // ('connecting'|'open'|'closed'|'error', detail)
    this._reconnectTimer = null;
    this._wantConnected = false;
    this.hostId = null;
    this._callAnswered = new Set();
    this._mediaPCs = new Map(); // kind -> RTCPeerConnection (sala sem broker)
  }

  connect(hostId, opts = {}) {
    this.hostId = hostId;
    this._wantConnected = true;
    this._peerOpts = opts;
    this._connect();
  }

  _scheduleReconnect() {
    if (!this._wantConnected || this._manual) return;
    clearTimeout(this._reconnectTimer);
    this._reconnectTimer = setTimeout(() => {
      if (!this._wantConnected) return;
      const old = this.peer; this.peer = null; // eventos do peer antigo passam a ser ignorados
      try { old?.destroy(); } catch (e) {}
      this._connect();
    }, 3000);
  }

  _connect() {
    clearTimeout(this._reconnectTimer);
    this.onStatus && this.onStatus('connecting');
    clearTimeout(this._slowTimer);
    this._slowTimer = setTimeout(() => { if (!this.conn) this.onStatus && this.onStatus('error', 'Não conectou em 20 s: a rede pode bloquear conexões diretas (CGNAT ou firewall). Tente outra rede (ex.: dados móveis), o Radmin VPN ou peça ao mestre a sala sem broker.'); }, 20000);
    const peer = new Peer({ debug: 0, config: { iceServers: [STUN] } });
    this.peer = peer;
    let opened = false;
    peer.on('open', (id) => {
      opened = true;
      const dc = peer.connect(this.hostId, { reliable: true });
      this._attach(dc);
    });
    peer.on('error', (err) => {
      if (this.peer !== peer) return;
      if (err.type === 'peer-unavailable') { // mestre ainda fora: continua tentando
        this.conn = null;
        this.onStatus && this.onStatus('error', 'A mesa não está aberta (mestre offline?). Tentando de novo…');
        this._scheduleReconnect();
      } else if (!opened) this.onStatus && this.onStatus('error', 'Falha na conexão com o servidor de sinalização.');
    });
    peer.on('disconnected', () => { try { if (!peer.destroyed) peer.reconnect(); } catch (e) {} });
    peer.on('call', (call) => {
      call.answer();
      const onStream = call.metadata?.kind === 'voice' ? (s) => this.onVoice && this.onVoice(s) : (s) => this.onRadio && this.onRadio(s);
      call.on('stream', onStream);
    });
  }

  _attach(dc) {
    const conn = makeConn('host', (m) => { try { dc.send(m); } catch (e) {} }, () => dc.close(), dc.peerConnection);
    this.conn = conn;
    dc.on('data', (d) => this.onMessage && this.onMessage(d));
    dc.on('open', async () => {
      clearTimeout(this._slowTimer);
      this.onOpen && this.onOpen();
      this.onStatus && this.onStatus('open');
      this._detectPath(dc);
    });
    const peer = this.peer;
    dc.on('close', () => { if (this.peer === peer) this._closed(); });
    dc.on('error', () => { if (this.peer === peer) this._closed(); });
  }

  async _detectPath(dc) {
    try {
      const pc = dc.peerConnection;
      const stats = await pc.getStats();
      stats.forEach((r) => {
        if (r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) {
          const remote = stats.get(r.remoteCandidateId);
          const ip = remote?.address || remote?.ip || '';
          this.path = ip.startsWith('26.') ? 'vpn' : 'net';
          this.onPath && this.onPath(this.path);
        }
      });
    } catch (e) {}
  }

  _closed() {
    if (this.conn) { this.conn = null; this.onClose && this.onClose(); }
    this.onStatus && this.onStatus('closed');
    this._scheduleReconnect();
  }

  send(msg) { if (this.conn) this.conn.send(msg); }

  disconnect() {
    this._wantConnected = false;
    clearTimeout(this._reconnectTimer);
    try { this.peer?.destroy(); } catch (e) {}
    for (const p of this._mediaPCs.values()) { try { p.close(); } catch (e) {} }
    this._mediaPCs.clear();
    this.conn = null;
  }

  // sala sem broker: oferta de mídia do mestre chegou pelo canal de dados
  async _onMediaOffer(m) {
    try {
      const old = this._mediaPCs.get(m.kind);
      if (old) { try { old.close(); } catch (e) {} }
      const pc = new RTCPeerConnection({ iceServers: [STUN] });
      this._mediaPCs.set(m.kind, pc);
      pc.ontrack = (e) => { const cb = m.kind === 'voice' ? this.onVoice : this.onRadio; if (cb && e.streams[0]) cb(e.streams[0]); };
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await new Promise((res) => {
        if (pc.iceGatheringState === 'complete') return res();
        const to = setTimeout(res, 2500);
        pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(to); res(); } });
      });
      this.send({ k: 'media.answer', kind: m.kind, sdp: pc.localDescription.sdp });
    } catch (e) {}
  }

  // ---------- sinalização manual ----------
  async manualConnect(offerCode) {
    return new Promise(async (resolve, reject) => {
      try {
        const data = JSON.parse(atob(offerCode.trim()));
        if (data.t !== 'o') return reject(new Error('Código inválido'));
        this._manual = true; // reconexão é manual: não tenta o broker
        const pc = new RTCPeerConnection({ iceServers: [STUN] });
        pc.ondatachannel = (e) => {
          const dc = e.channel;
          const conn = makeConn('host', (m) => { try { dc.send(JSON.stringify(m)); } catch (er) {} }, () => pc.close(), pc);
          this.conn = conn;
          dc.onmessage = (ev) => { let m; try { m = JSON.parse(ev.data); } catch (_) { return; } if (m.k === 'media.offer') { this._onMediaOffer(m); return; } this.onMessage && this.onMessage(m); };
          dc.onopen = () => { this.onOpen && this.onOpen(); this.onStatus && this.onStatus('open'); resolve(); };
          dc.onclose = () => { for (const p of this._mediaPCs.values()) { try { p.close(); } catch (er) {} } this._mediaPCs.clear(); this._closed(); };
        };
        pc.oniceconnectionstatechange = () => { if (pc.iceConnectionState === 'failed') this._closed(); }; // 'disconnected' transitório se recupera sozinho
        await pc.setRemoteDescription({ type: 'offer', sdp: data.sdp });
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await new Promise((res) => {
          if (pc.iceGatheringState === 'complete') return res();
          const to = setTimeout(res, 2500);
          pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(to); res(); } });
        });
        resolve(btoa(JSON.stringify({ t: 'a', sdp: pc.localDescription.sdp })));
      } catch (e) { reject(e); }
    });
  }
}
