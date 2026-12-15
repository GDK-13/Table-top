// rbus.js — barramento de mensagens entre janelas da mesma origem
// Usado pelo painel de áudio desacoplado (audio.html ↔ janela principal).
// Dois transportes ao mesmo tempo, com deduplicação por id de mensagem:
//   1) BroadcastChannel (padrão, chega em tempo real)
//   2) evento 'storage' do localStorage (reserva — única opção em algumas
//      configurações de file://, onde o BroadcastChannel não atravessa)
// Toda mensagem é endereçada: { to, from, mid, ... } — só o destinatário
// processa. Assim, mesa do mestre + janela de jogador + popups no mesmo
// navegador não cruzam mensagens.

const KEY = 'vtt-bus';
let _seq = 0;

export class RBus {
  constructor(id) {
    this.id = id;
    this._handlers = [];
    this._seen = []; // últimos mids aceitos (dedupe entre os dois transportes)
    this._bc = null;
    try { this._bc = new BroadcastChannel('vtt-rbus'); } catch (e) { /* sem BC: fica só o storage */ }
    if (this._bc) this._bc.onmessage = (e) => this._recv(e.data);
    window.addEventListener('storage', (e) => {
      if (e.key !== KEY || !e.newValue) return;
      try { this._recv(JSON.parse(e.newValue)); } catch (_) {}
    });
  }

  // envia a um destinatário específico (id de outra janela)
  send(to, msg) {
    const m = { ...msg, to, from: this.id, mid: this.id + ':' + (++_seq) + ':' + Date.now().toString(36) };
    if (this._bc) { try { this._bc.postMessage(m); } catch (e) {} }
    try { localStorage.setItem(KEY, JSON.stringify(m)); } catch (e) {}
    return m;
  }

  on(fn) { this._handlers.push(fn); return () => { this._handlers = this._handlers.filter(h => h !== fn); }; }

  _recv(m) {
    if (!m || typeof m.mid !== 'string') return;
    if (m.to !== this.id) return;              // endereçamento: ignora o que não é meu
    if (this._seen.includes(m.mid)) return;     // chegou pelos dois transportes
    this._seen.push(m.mid);
    if (this._seen.length > 400) this._seen.splice(0, 200);
    for (const h of this._handlers) { try { h(m); } catch (e) { console.error('rbus', e); } }
  }
}
