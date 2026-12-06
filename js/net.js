// Транспорт: телефон ведущего = сервер, сообщения идут через публичные MQTT-брокеры
// (сразу через несколько — работает, если доступен хоть один). ?local — BroadcastChannel для теста во вкладках.
// Сообщения зашифрованы: у каждого игрока свой ключ с ведущим (обмен ECDH P-256 + AES-GCM),
// код комнаты подмешивается в ключ, а топик — хэш кода, поэтому по топику код не узнать.
const PREFIX = 'kovcheg-v2-';
// часть сетей режет нестандартные порты — поэтому есть брокеры и на 443
const BROKERS = [
  { name: 'EMQX', url: 'wss://broker.emqx.io:8084/mqtt', port: 8084 },
  { name: 'HiveMQ', url: 'wss://broker.hivemq.com:8884/mqtt', port: 8884 },
  { name: 'Mosquitto', url: 'wss://test.mosquitto.org:8081/mqtt', port: 8081 },
  { name: 'Shiftr', url: 'wss://public.cloud.shiftr.io:443', port: 443, opts: { username: 'public', password: 'public' } },
  { name: 'Eclipse', url: 'wss://mqtt.eclipseprojects.io:443/mqtt', port: 443 },
];
const LOCAL = new URLSearchParams(location.search).has('local');
const rid = () => Math.random().toString(36).slice(2, 12);
export const cryptoOk = () => LOCAL || !!globalThis.crypto?.subtle;

// ---------- шифрование ----------
const subtle = globalThis.crypto?.subtle;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function roomTopic(code) {
  const h = new Uint8Array(await subtle.digest('SHA-256', enc.encode('kovcheg-room|' + code)));
  return 'kovcheg/v2/' + Array.from(h.slice(0, 12), b => b.toString(16).padStart(2, '0')).join('');
}
async function newKx() {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  return { kp, pub: b64(new Uint8Array(await subtle.exportKey('raw', kp.publicKey))) };
}
async function derive(kp, peerPub, code) {
  const peer = await subtle.importKey('raw', unb64(peerPub), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: peer }, kp.privateKey, 256);
  const hk = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('kovcheg|' + code), info: enc.encode('v2') }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function seal(key, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(JSON.stringify(obj))));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64(out);
}
async function unseal(key, s) {
  const u = unb64(s);
  return JSON.parse(dec.decode(await subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(0, 12) }, key, u.subarray(12))));
}

class Bus {
  constructor(subTopic, onMsg, onChange, onLinkUp) {
    this.seen = new Set();
    this.order = [];
    this.links = BROKERS.map(b => {
      const l = { name: b.name, port: b.port, err: '', rx: 0, tries: 0, since: Date.now() };
      const c = l.c = mqtt.connect(b.url, { clientId: 'kv' + rid(), keepalive: 20, reconnectPeriod: 3000, connectTimeout: 8000, clean: true, protocolVersion: 4, ...b.opts });
      c.on('connect', () => { l.err = ''; c.subscribe(subTopic, { qos: 0 }); onChange(); onLinkUp?.(l); });
      c.on('reconnect', () => { l.tries++; });
      c.on('close', () => { if (!l.err) l.err = 'нет ответа'; onChange(); });
      c.on('offline', onChange);
      c.on('error', e => { l.err = (e && e.message) || 'ошибка'; });
      c.on('message', (_t, buf) => {
        let d; try { d = JSON.parse(buf.toString()); } catch { return; }
        if (!d || !d.id) return;
        l.rx = Date.now();
        if (this.seen.has(d.id)) return;
        this.seen.add(d.id); this.order.push(d.id);
        if (this.order.length > 1000) this.seen.delete(this.order.shift());
        onMsg(d);
      });
      return l;
    });
  }
  publish(topic, obj) {
    const s = JSON.stringify({ ...obj, id: rid() });
    for (const { c } of this.links) if (c.connected) c.publish(topic, s, { qos: 0 });
  }
  get up() { return this.links.some(l => l.c.connected); }
  // ok — подключён; peer — от собеседника были сообщения за последние 15 с; tries — неудачных попыток
  report() { const now = Date.now(); return this.links.map(l => ({ name: l.name, port: l.port, ok: l.c.connected, peer: now - l.rx < 15000, tries: l.tries, err: l.c.connected ? '' : l.err })); }
  // после сворачивания/блокировки: переподключить упавшие соединения сразу, не дожидаясь таймера
  wake() { for (const { c } of this.links) if (!c.connected && !c.disconnecting) c.reconnect(); }
  end() { for (const { c } of this.links) c.end(true); }
}

// epoch — номер «смены ведущего»: после передачи роли игроки слушают ведущего с наибольшим номером
export class HostNet {
  constructor(code, { epoch = 0, onMessage, onOpen, onClose, onStatus, onMoved }) {
    Object.assign(this, { code, epoch, onMessage, onOpen, onClose, onStatus, onMoved });
    this.conns = new Map(); // key -> {last, aes, inQ, outQ, whoAt}
    this.alive = true;
    const conn = from => {
      let c = this.conns.get(from);
      if (!c) { c = { last: Date.now(), aes: null, inQ: Promise.resolve(), outQ: Promise.resolve(), whoAt: 0 }; this.conns.set(from, c); this.onOpen?.(from); }
      c.last = Date.now();
      return c;
    };
    const logical = (from, c, msg) => {
      if (!msg || msg.t === 'ping') return;
      if (msg.t === 'moved') { if (msg.epoch > this.epoch) this.onMoved?.(msg.epoch); return; }
      this.onMessage(from, msg);
    };
    const who = (from, c) => { if (Date.now() - c.whoAt > 3000) { c.whoAt = Date.now(); this.plain(from, { t: 'who', epoch: this.epoch }); } };
    if (LOCAL) {
      this.bc = new BroadcastChannel(PREFIX + code);
      this.bc.onmessage = e => {
        if (e.data.to !== 'host' || !e.data.from) return;
        const isNew = !this.conns.has(e.data.from), c = conn(e.data.from), msg = e.data.msg;
        if (isNew && msg?.t !== 'hello' && msg?.t !== 'moved') who(e.data.from, c);
        logical(e.data.from, c, msg);
      };
      this.plain = (to, msg) => this.bc.postMessage({ from: 'host', to, msg });
      this.sendRaw = this.plain;
      setTimeout(() => this.onStatus?.('online'));
    } else {
      this.onStatus?.('connecting');
      this.ready = (async () => {
        this.kx = await newKx();
        this.base = await roomTopic(code);
        if (!this.alive) return;
        this.bus = new Bus(this.base + '/h', d => {
          const from = d.from && String(d.from);
          if (!from) return;
          const c = conn(from);
          if (d.kx) { // игрок прислал свой открытый ключ — отвечаем своим
            derive(this.kx.kp, d.kx, code).then(k => { c.aes = k; this.bus.publish(`${this.base}/c/${from}`, { kx: this.kx.pub, epoch: this.epoch }); }, () => { });
          } else if (d.p) logical(from, c, d.p); // открытым текстом ходят только служебные moved
          else if (d.e) {
            if (!c.aes) return who(from, c); // ключа нет (ведущий перезапустился) — пусть игрок заново обменяется ключами
            const k = c.aes;
            c.inQ = c.inQ.then(() => unseal(k, d.e)).then(m => logical(from, c, m), () => who(from, c));
          }
        }, () => this.onStatus?.(this.bus.up ? 'online' : 'reconnecting'));
      })();
      this.plain = (to, msg) => this.bus?.publish(`${this.base}/c/${to}`, { p: msg });
      this.sendRaw = (to, msg) => {
        const c = this.conns.get(to);
        if (!c?.aes) return;
        const k = c.aes;
        c.outQ = c.outQ.then(() => seal(k, msg)).then(e => this.bus?.publish(`${this.base}/c/${to}`, { e }), () => { });
      };
    }
    this.tick = setInterval(() => this.sweep(), 5000);
  }
  sweep() {
    const now = Date.now();
    for (const [key, c] of this.conns) {
      if (now - c.last > 25000) { this.conns.delete(key); this.onClose?.(key); }
      else this.sendRaw(key, { t: 'ping' });
    }
  }
  send(key, msg) { if (this.conns.has(key)) this.sendRaw(key, msg); }
  drop(key) { this.conns.delete(key); }
  brokers() { return this.bus ? this.bus.report() : []; }
  wake() { this.bus?.wake(); }
  destroy() { this.alive = false; clearInterval(this.tick); this.bc?.close(); this.bus?.end(); }
}

export class ClientNet {
  constructor(code, { epoch = 0, onMessage, onStatus, onEpoch }) {
    Object.assign(this, { code, epoch, onMessage, onStatus, onEpoch });
    this.key = rid();
    this.last = 0;
    this.started = Date.now();
    this.alive = true;
    this.state = 'connecting';
    this.aes = null;
    this.inQ = this.outQ = Promise.resolve();
    this.movedAt = 0;
    const receive = msg => {
      if (!msg) return;
      if (msg.t === 'who') { // новый или перезапущенный ведущий просит представиться
        if (this.stale(msg.epoch)) return;
        this.aes = null;
        return this.handshake();
      }
      this.last = Date.now();
      this.set('connected');
      if (msg.t !== 'ping') this.onMessage(msg);
    };
    if (LOCAL) {
      this.bc = new BroadcastChannel(PREFIX + code);
      this.bc.onmessage = e => e.data.to === this.key && receive(e.data.msg);
      this.plain = m => this.bc.postMessage({ from: this.key, to: 'host', msg: m });
      this.rawSend = this.plain;
      this.handshake = () => this.onConnected?.();
      setTimeout(() => this.onConnected?.());
    } else {
      this.ready = (async () => {
        this.kx = await newKx();
        this.base = await roomTopic(code);
        if (!this.alive) return;
        this.bus = new Bus(`${this.base}/c/${this.key}`, d => {
          if (d.kx) {
            if (this.stale(d.epoch)) return;
            const fresh = !this.aes || d.kx !== this.hostPub;
            this.hostPub = d.kx;
            this.setEpoch(d.epoch);
            derive(this.kx.kp, d.kx, code).then(k => { this.aes = k; if (fresh) this.onConnected?.(); }, () => { });
          } else if (d.p) receive(d.p);
          else if (d.e && this.aes) {
            const k = this.aes;
            this.inQ = this.inQ.then(() => unseal(k, d.e)).then(receive, () => { });
          }
        }, () => {
          if (!this.bus.up) this.set(this.last ? 'reconnecting' : 'connecting');
          else this.onStatus(this.state); // перерисовать диагностику
        }, () => this.handshake()); // через каждый поднявшийся брокер: ведущий может сидеть не на том, что подключился первым
      })();
      this.plain = m => this.bus?.publish(this.base + '/h', { from: this.key, p: m });
      this.rawSend = m => {
        if (!this.aes) return;
        const k = this.aes;
        this.outQ = this.outQ.then(() => seal(k, m)).then(e => this.bus?.publish(this.base + '/h', { from: this.key, e }), () => { });
      };
      this.handshake = () => {
        if (!this.bus) return;
        if (this.aes) this.onConnected?.();
        else this.bus.publish(this.base + '/h', { from: this.key, kx: this.kx.pub });
      };
    }
    this.onStatus('connecting');
    this.tick = setInterval(() => this.watch(), 4000);
  }
  // ответ от ведущего «старой смены» — сообщаем ему, что роль передана
  stale(ep) {
    if ((ep || 0) >= this.epoch) { this.setEpoch(ep || 0); return false; }
    if (Date.now() - this.movedAt > 3000) { this.movedAt = Date.now(); this.plain({ t: 'moved', epoch: this.epoch }); }
    return true;
  }
  setEpoch(ep) { if (ep > this.epoch) { this.epoch = ep; this.onEpoch?.(ep); } }
  set(s) { if (s !== this.state) { this.state = s; this.onStatus(s); } }
  watch() {
    if (!this.alive) return;
    this.rawSend({ t: 'ping' });
    const silent = Date.now() - (this.last || this.started);
    if (silent > 12000) {
      this.set(this.bus && !this.bus.up ? (this.last ? 'reconnecting' : 'nonet') : (this.last ? 'hostlost' : 'nohost'));
      this.handshake(); // повторный hello: ведущий узнает нас по id/secret
    }
  }
  send(msg) { this.rawSend(msg); }
  wake() { this.bus?.wake(); this.handshake(); }
  brokers() { return this.bus ? this.bus.report() : []; }
  destroy() { this.alive = false; clearInterval(this.tick); this.bc?.close(); this.bus?.end(); }
}
