// Транспорт: телефон ведущего = сервер. PeerJS (WebRTC) или BroadcastChannel (?local — для теста во вкладках).
const PREFIX = 'kovcheg-v1-';
const ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];
const LOCAL = new URLSearchParams(location.search).has('local');
// PeerJS принимает в ID только латиницу и цифры, а код комнаты — кириллица
const peerId = code => PREFIX + Array.from(code, c => c.codePointAt(0).toString(36)).join('');
const peerOpts = () => ({ debug: 1, config: { iceServers: ICE } });

export class HostNet {
  constructor(code, { onMessage, onOpen, onClose, onStatus }) {
    Object.assign(this, { code, onMessage, onOpen, onClose, onStatus });
    this.conns = new Map(); // key -> {send, last}
    this.attempts = 0;
    LOCAL ? this.startLocal() : this.startPeer();
    this.tick = setInterval(() => this.sweep(), 5000);
  }
  startLocal() {
    this.bc = new BroadcastChannel(PREFIX + this.code);
    this.bc.onmessage = e => {
      const { from, to, msg } = e.data;
      if (to !== 'host') return;
      if (!this.conns.has(from)) {
        this.conns.set(from, { send: m => this.bc.postMessage({ from: 'host', to: from, msg: m }), last: Date.now() });
        this.onOpen?.(from);
      }
      this.conns.get(from).last = Date.now();
      if (msg.t !== 'ping') this.onMessage(from, msg);
    };
    setTimeout(() => this.onStatus?.('online'));
  }
  startPeer() {
    this.peer = new Peer(peerId(this.code), peerOpts());
    this.peer.on('open', () => { this.attempts = 0; this.onStatus?.('online'); });
    this.peer.on('disconnected', () => { this.onStatus?.('reconnecting'); setTimeout(() => !this.peer.destroyed && this.peer.reconnect(), 1500); });
    this.peer.on('error', e => {
      if (e.type === 'unavailable-id' && this.attempts++ < 15) {
        this.onStatus?.('reconnecting');
        this.peer.destroy();
        setTimeout(() => this.startPeer(), 3000);
      } else if (e.type === 'unavailable-id') this.onStatus?.('taken');
      else if (['network', 'server-error', 'socket-error', 'socket-closed'].includes(e.type)) {
        this.onStatus?.('reconnecting');
        if (this.peer.destroyed) setTimeout(() => this.startPeer(), 3000);
      }
      else { console.warn(e); this.onStatus?.('Ошибка сети: ' + e.type); }
    });
    this.peer.on('connection', conn => {
      const key = conn.connectionId;
      conn.on('open', () => {
        this.conns.set(key, { conn, send: m => conn.open && conn.send(m), last: Date.now() });
        this.onOpen?.(key);
      });
      conn.on('data', msg => {
        const c = this.conns.get(key); if (c) c.last = Date.now();
        if (msg && msg.t !== 'ping') this.onMessage(key, msg);
      });
      const drop = () => { if (this.conns.delete(key)) this.onClose?.(key); };
      conn.on('close', drop);
      conn.on('error', drop);
    });
  }
  sweep() {
    const now = Date.now();
    for (const [key, c] of this.conns) {
      if (now - c.last > 20000) { this.conns.delete(key); c.conn?.close(); this.onClose?.(key); }
      else c.send({ t: 'ping' });
    }
  }
  send(key, msg) { this.conns.get(key)?.send(msg); }
  drop(key) { const c = this.conns.get(key); this.conns.delete(key); c?.conn?.close(); }
  destroy() { clearInterval(this.tick); this.bc?.close(); this.peer?.destroy(); }
}

export class ClientNet {
  constructor(code, { onMessage, onStatus }) {
    Object.assign(this, { code, onMessage, onStatus });
    this.key = Math.random().toString(36).slice(2);
    this.last = Date.now();
    this.alive = true;
    this.queue = [];
    LOCAL ? this.startLocal() : this.startPeer();
    this.tick = setInterval(() => this.watch(), 4000);
  }
  startLocal() {
    this.bc = new BroadcastChannel(PREFIX + this.code);
    this.bc.onmessage = e => {
      const { to, msg } = e.data;
      if (to !== this.key) return;
      this.last = Date.now();
      if (!this.open) { this.open = true; this.onStatus('online'); }
      if (msg.t !== 'ping') this.onMessage(msg);
    };
    this.rawSend = m => this.bc.postMessage({ from: this.key, to: 'host', msg: m });
    this.open = false;
    this.onStatus('connecting');
    setTimeout(() => this.flushOpen());
  }
  flushOpen() { this.onStatus('connected'); this.onConnected?.(); }
  startPeer() {
    this.onStatus('connecting');
    if (!this.peer || this.peer.destroyed) {
      this.peer = new Peer(peerOpts());
      this.peer.on('open', () => this.dial());
      this.peer.on('disconnected', () => !this.peer.destroyed && this.peer.reconnect());
      this.peer.on('error', e => {
        if (e.type === 'peer-unavailable') this.onStatus('nohost');
        else if (['network', 'server-error', 'socket-error', 'socket-closed', 'disconnected'].includes(e.type)) this.onStatus('reconnecting');
        else { console.warn(e); this.onStatus('Ошибка сети: ' + e.type); }
      });
    } else this.dial();
  }
  dial() {
    this.conn?.close();
    const conn = this.conn = this.peer.connect(peerId(this.code), { reliable: true, serialization: 'json' });
    this.rawSend = m => conn.open && conn.send(m);
    conn.on('open', () => { this.last = Date.now(); this.onStatus('connected'); this.onConnected?.(); });
    conn.on('data', msg => { this.last = Date.now(); if (msg && msg.t !== 'ping') this.onMessage(msg); });
    conn.on('close', () => this.alive && this.onStatus('reconnecting'));
  }
  watch() {
    if (!this.alive) return;
    this.rawSend?.({ t: 'ping' });
    if (Date.now() - this.last > 12000) {
      this.last = Date.now();
      this.onStatus('reconnecting');
      if (LOCAL) this.flushOpen();
      else if (this.peer?.open) this.dial(); else this.startPeer();
    }
  }
  send(msg) { this.rawSend?.(msg); }
  destroy() { this.alive = false; clearInterval(this.tick); this.bc?.close(); this.peer?.destroy(); }
}
