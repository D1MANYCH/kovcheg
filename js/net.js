// Транспорт: телефон ведущего = сервер, сообщения идут через публичные MQTT-брокеры
// (сразу через несколько — работает, если доступен хоть один). ?local — BroadcastChannel для теста во вкладках.
const PREFIX = 'kovcheg-v1-';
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
// код комнаты — кириллица; в имени топика оставляем только латиницу и цифры
const roomTopic = code => 'kovcheg/v1/' + Array.from(code, c => c.codePointAt(0).toString(36)).join('');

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

export class HostNet {
  constructor(code, { onMessage, onOpen, onClose, onStatus }) {
    Object.assign(this, { code, onMessage, onOpen, onClose, onStatus });
    this.conns = new Map(); // key -> {send, last}
    const accept = (from, msg) => {
      if (!from || !msg) return;
      if (!this.conns.has(from)) {
        this.conns.set(from, { send: m => this.sendRaw(from, m), last: Date.now() }); this.onOpen?.(from);
        if (msg.t !== 'hello') this.sendRaw(from, { t: 'who' }); // ведущий перезапустился — пусть игрок представится заново
      }
      this.conns.get(from).last = Date.now();
      if (msg.t !== 'ping') this.onMessage(from, msg);
    };
    if (LOCAL) {
      this.bc = new BroadcastChannel(PREFIX + code);
      this.bc.onmessage = e => e.data.to === 'host' && accept(e.data.from, e.data.msg);
      this.sendRaw = (to, msg) => this.bc.postMessage({ from: 'host', to, msg });
      setTimeout(() => this.onStatus?.('online'));
    } else {
      this.base = roomTopic(code);
      this.bus = new Bus(this.base + '/h', d => accept(String(d.from), d.msg), () => this.onStatus?.(this.bus.up ? 'online' : 'reconnecting'));
      this.sendRaw = (to, msg) => this.bus.publish(`${this.base}/c/${to}`, { msg });
      this.onStatus?.('connecting');
    }
    this.tick = setInterval(() => this.sweep(), 5000);
  }
  sweep() {
    const now = Date.now();
    for (const [key, c] of this.conns) {
      if (now - c.last > 25000) { this.conns.delete(key); this.onClose?.(key); }
      else c.send({ t: 'ping' });
    }
  }
  send(key, msg) { this.conns.get(key)?.send(msg); }
  drop(key) { this.conns.delete(key); }
  brokers() { return this.bus ? this.bus.report() : []; }
  wake() { this.bus?.wake(); }
  destroy() { clearInterval(this.tick); this.bc?.close(); this.bus?.end(); }
}

export class ClientNet {
  constructor(code, { onMessage, onStatus }) {
    Object.assign(this, { code, onMessage, onStatus });
    this.key = rid();
    this.last = 0;
    this.started = Date.now();
    this.alive = true;
    this.state = 'connecting';
    const receive = msg => {
      this.last = Date.now();
      this.set('connected');
      if (msg?.t === 'who') return this.onConnected?.();
      if (msg && msg.t !== 'ping') this.onMessage(msg);
    };
    if (LOCAL) {
      this.bc = new BroadcastChannel(PREFIX + code);
      this.bc.onmessage = e => e.data.to === this.key && receive(e.data.msg);
      this.rawSend = m => this.bc.postMessage({ from: this.key, to: 'host', msg: m });
      setTimeout(() => this.onConnected?.());
    } else {
      this.base = roomTopic(code);
      // hello — через каждый поднявшийся брокер: ведущий может сидеть не на том, что подключился первым
      this.bus = new Bus(`${this.base}/c/${this.key}`, d => receive(d.msg), () => {
        if (!this.bus.up) this.set(this.last ? 'reconnecting' : 'connecting');
        else this.onStatus(this.state); // перерисовать диагностику
      }, () => this.onConnected?.());
      this.rawSend = m => this.bus.publish(this.base + '/h', { from: this.key, msg: m });
    }
    this.onStatus('connecting');
    this.tick = setInterval(() => this.watch(), 4000);
  }
  set(s) { if (s !== this.state) { this.state = s; this.onStatus(s); } }
  watch() {
    if (!this.alive) return;
    this.rawSend({ t: 'ping' });
    const silent = Date.now() - (this.last || this.started);
    if (silent > 12000) {
      this.set(this.bus && !this.bus.up ? (this.last ? 'reconnecting' : 'nonet') : (this.last ? 'hostlost' : 'nohost'));
      this.onConnected?.(); // повторный hello: ведущий узнает нас по id/secret
    }
  }
  send(msg) { this.rawSend(msg); }
  wake() { this.bus?.wake(); this.onConnected?.(); }
  brokers() { return this.bus ? this.bus.report() : []; }
  destroy() { this.alive = false; clearInterval(this.tick); this.bc?.close(); this.bus?.end(); }
}
