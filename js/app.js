import { CATS, CAT_NAME, PACKS, THREATS } from './data.js?v=20';
import { cardInfo } from './info.js?v=17';
import { createState, addPlayer, handle, viewFor, cleanName, takeOver, pause, resume, makeSchedule, turnQuota, MAX_PLAYERS, MIN_PLAYERS, RULES, rulesOf, roundsOf } from './game.js?v=20';
import { HostNet, ClientNet, cryptoOk } from './net.js?v=17';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// «опытный: + плюс; − минус» → плюсы зелёным, минусы красным
function fmtHint(h) {
  let pre = '', body = String(h);
  const m = body.match(/^([^:+−–-]{1,24}): (.+)$/);
  if (m) [, pre, body] = m;
  const parts = body.split(/;\s*/).filter(Boolean).map(s => `<span class="${/^\+/.test(s) ? 'pro' : /^[−–-]/.test(s) ? 'con' : ''}">${esc(s)}</span>`);
  return `${pre ? `<span class="hw">${esc(pre)}</span>` : ''}${parts.join('')}`;
}
const hint = (cat, t) => { const i = cardInfo(cat, t); return i?.hint ? `<div class="hint">${fmtHint(i.hint)}</div>` : ''; };

// ---------- плавная перерисовка: меняем только изменившиеся узлы ----------
// data-k — ключ узла (другой ключ = новый узел), data-in — анимация появления,
// data-pulse — анимация (data-fx, по умолчанию bump), когда значение меняется
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wide = matchMedia('(min-width: 1200px)'); // ПК: журнал всегда справа
wide.addEventListener('change', () => { if (view) render(); });
const EASE = 'cubic-bezier(.2,.8,.2,1)';
const FX = {
  up: [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }],
  down: [{ opacity: 0, transform: 'translateY(-10px)' }, { opacity: 1, transform: 'none' }],
  fade: [{ opacity: 0 }, { opacity: 1 }],
  pop: [{ opacity: 0, transform: 'scale(.92)' }, { opacity: 1, transform: 'none' }],
  left: [{ opacity: 0, transform: 'translateX(-16px)' }, { opacity: 1, transform: 'none' }],
  right: [{ opacity: 0, transform: 'translateX(16px)' }, { opacity: 1, transform: 'none' }],
  flip: [{ opacity: .3, transform: 'perspective(700px) rotateX(-75deg)' }, { opacity: 1, transform: 'none' }],
  bump: [{ transform: 'none' }, { transform: 'scale(1.3)' }, { transform: 'none' }],
};
function fx(el, kind, delay = 0, duration = kind === 'bump' ? 420 : kind === 'flip' ? 520 : 340) {
  if (!FX[kind] || !el.animate || calm.matches) return;
  el.animate(FX[kind], { duration, delay, easing: EASE, fill: 'backwards' });
}
const keyOf = n => n.nodeType === 1 ? n.getAttribute('data-k') : null;
function morph(root, html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  const run = [];
  patchKids(root, t.content, run, !root.firstChild);
  run.forEach(f => f());
}
function patchKids(par, next, run, quiet) {
  const olds = [...par.childNodes], keyed = new Map(), used = new Set();
  for (const o of olds) { const k = keyOf(o); if (k != null && !keyed.has(k)) keyed.set(k, o); }
  let i = 0, n = 0;
  const out = [...next.childNodes].map(nw => {
    const k = keyOf(nw);
    let o = null;
    if (k != null) { o = keyed.get(k); if (o && (used.has(o) || o.nodeName !== nw.nodeName)) o = null; }
    else {
      while (i < olds.length && (used.has(olds[i]) || keyOf(olds[i]) != null)) i++;
      if (i < olds.length && olds[i].nodeName === nw.nodeName) o = olds[i++];
    }
    if (!o) { if (!quiet && nw.nodeType === 1 && nw.dataset.in) { const d = Math.min(n++, 6) * 45; run.push(() => fx(nw, nw.dataset.in, d)); } return nw; }
    used.add(o); patch(o, nw, run); return o;
  });
  for (const o of olds) if (!used.has(o)) o.remove();
  out.forEach((nd, j) => { if (par.childNodes[j] !== nd) par.insertBefore(nd, par.childNodes[j] || null); });
}
function patch(o, nw, run) {
  if (o.nodeType !== 1) { if (o.nodeValue !== nw.nodeValue) o.nodeValue = nw.nodeValue; return; }
  if (o.isEqualNode(nw)) return;
  const was = o.getAttribute('data-pulse'), now = nw.getAttribute('data-pulse');
  if (was != null && now != null && was !== now) run.push(() => fx(o, nw.dataset.fx || 'bump'));
  for (const a of [...o.attributes]) if (!nw.hasAttribute(a.name) && !(a.name === 'open' && o.tagName === 'DETAILS')) {
    o.removeAttribute(a.name);
    if (a.name === 'checked') o.checked = false;
  }
  for (const a of nw.attributes) if (o.getAttribute(a.name) !== a.value) {
    o.setAttribute(a.name, a.value);
    // введённое пользователем не трогаем, пока не поменялось само значение
    if (a.name === 'value' && o.tagName === 'INPUT' && o.value !== a.value) o.value = a.value;
    if (a.name === 'checked') o.checked = true;
  }
  patchKids(o, nw, run, false);
  if (o.tagName === 'SELECT') { const s = nw.querySelector('option[selected]'); if (s && o.value !== s.value) o.value = s.value; }
}
const SKEY = 'kovcheg-session';
const HKEY = 'kovcheg-host-state';
const VERSION = '22';
const qs = new URLSearchParams(location.search);
const store = qs.has('local') ? sessionStorage : localStorage; // ?local — тест во вкладках одного браузера

let session = JSON.parse(store.getItem(SKEY) || 'null');
let net = null, st = null, view = null, status = 'offline', offset = 0;
let tab = 'me';
let openAdmin = null;
const keyToPid = new Map();

// ---------- хост ----------
const LAT = { A: 'А', B: 'В', E: 'Е', K: 'К', M: 'М', H: 'Н', P: 'Р', C: 'С', T: 'Т', X: 'Х', Y: 'У', O: 'О' };
const normCode = c => Array.from(String(c || '').trim().toUpperCase(), ch => LAT[ch] || ch).join('').replace(/Ё/g, 'Е');
function genCode() { const a = 'АБВГДЕЖИКЛМНПРСТУФХЦЧШЭЮЯ'; return Array.from({ length: 4 }, () => a[Math.floor(Math.random() * a.length)]).join(''); }
const online = () => Object.fromEntries([...keyToPid.values()].map(id => [id, true]));

function hostStart(name, hostPlays, restore, test) {
  if (restore) { st = restore; resume(st); if (typeof st.threat === 'string') st.threat = THREATS.find(t => t.text === st.threat) || null; }
  else {
    const code = genCode();
    st = createState(code, 'h' + Math.random().toString(36).slice(2, 8), name, hostPlays);
    if (test) { st.test = true; for (let i = 0; i < 5; i++) addBot(); }
  }
  const me = st.players.find(p => p.id === st.hostId);
  session = { role: 'host', code: st.code, id: me.id, name: me.name };
  saveSession();
  viewAs = null;
  if (st.test) { net = { send() { }, drop() { }, destroy() { }, brokers: () => [] }; status = 'online'; return broadcast(); }
  net = new HostNet(st.code, {
    epoch: st.epoch || 0,
    onMoved: () => { if (!st) return; toast('Роль ведущего передана другому игроку — вы вернулись как игрок'); becomeClient(st.players.find(p => p.id === st.hostId), st.epoch); },
    onMessage: onHostMessage,
    onClose: key => { keyToPid.delete(key); broadcast(); },
    onStatus: s => { if (s !== status) { status = s; render(); } },
  });
  keepAwake();
  broadcast();
}

function onHostMessage(key, msg) {
  if (msg.t === 'hello') {
    let p = (msg.id && st.players.find(x => x.id === msg.id && x.secret === msg.secret)) || st.players.find(x => x.id === keyToPid.get(key));
    if (!p) {
      if (st.phase !== 'lobby') return net.send(key, { t: 'fatal', msg: 'Игра уже идёт. Дождитесь новой партии.' });
      if (st.players.length >= MAX_PLAYERS) return net.send(key, { t: 'fatal', msg: 'Комната заполнена' });
      p = addPlayer(st, msg.name);
    }
    for (const [k, id] of keyToPid) if (id === p.id && k !== key) { keyToPid.delete(k); net.drop(k); }
    keyToPid.set(key, p.id);
    net.send(key, { t: 'welcome', id: p.id, secret: p.secret });
    return broadcast();
  }
  if (msg.t === 'act') {
    const pid = keyToPid.get(key);
    if (!pid) return;
    try { handle(st, pid, msg.a || {}); } catch (e) { net.send(key, { t: 'error', msg: e.user ? e.message : 'Ошибка' }); if (!e.user) console.error(e); }
    broadcast();
  }
}

// ---------- заместитель ведущего и передача роли ----------
// первый по порядку игрок в сети получает копию игры и сможет её продолжить, если телефон ведущего пропадёт
let deputyKey = null, snapT = null;
function pickDeputy() {
  for (const p of st.players) if (p.id !== st.hostId) for (const [k, id] of keyToPid) if (id === p.id) return [k, id];
  return [null, null];
}
function sendSnap() { snapT = null; if (net && st && deputyKey && keyToPid.has(deputyKey)) net.send(deputyKey, { t: 'snap', st }); }
function handoff(pid) {
  const key = [...keyToPid].find(([, id]) => id === pid)?.[0];
  if (!key) return toast('Игрок не в сети');
  const snap = JSON.parse(JSON.stringify(st));
  takeOver(snap, pid);
  net.send(key, { t: 'handoff', st: snap });
  const meP = snap.players.find(p => p.id === st.hostId);
  toast('Роль ведущего передана');
  setTimeout(() => becomeClient(meP, snap.epoch), 1500);
}
function becomeClient(meP, epoch) {
  if (!st || session?.role !== 'host') return; // уже переключились (таймер передачи и сигнал moved могут прийти оба)
  const code = st.code;
  net?.destroy(); net = null; store.removeItem(HKEY); st = null; keyToPid.clear(); view = null; status = 'connecting';
  if (!meP) { session = { name: session.name }; saveSession(); return render(); }
  session = { role: 'client', code, name: meP.name, id: meP.id, secret: meP.secret, epoch };
  saveSession();
  clientStart(code, meP.name);
}
function becomeHost(s) {
  net?.destroy(); net = null; view = null; rescue = null; store.removeItem(RKEY); status = 'connecting';
  hostStart(null, null, s);
  toast('Теперь вы ведущий');
}

// ---------- тестовый режим: одна вкладка, боты, просмотр глазами любого игрока ----------
const BOTS = ['Анна', 'Борис', 'Вера', 'Глеб', 'Дина', 'Егор', 'Жанна', 'Захар', 'Ирина', 'Кирилл', 'Лиза', 'Марк', 'Нина', 'Олег', 'Полина'];
let viewAs = null, botsAuto = true, botT = null;
function addBot() {
  if (st.players.length >= MAX_PLAYERS) return toast('Комната заполнена');
  const used = new Set(st.players.map(p => p.name));
  addPlayer(st, BOTS.find(n => !used.has(n)) || 'Бот ' + st.players.length);
}
function botAct() {
  botT = null;
  if (!st?.test || !botsAuto || st.paused) return;
  const me = viewAs || st.hostId;
  const bot = id => id !== me;
  const P = id => st.players.find(p => p.id === id);
  const pickOf = a => a[Math.floor(Math.random() * a.length)];
  let pid = null, a = null;
  if (st.phase === 'game' && (st.stage === 'reveal' || st.stage === 'justify')) {
    const cur = st.order[st.speaker];
    if (cur && bot(cur)) {
      pid = cur;
      const p = P(cur), hidden = Object.keys(p.revealed).filter(k => !p.revealed[k]);
      if (st.stage === 'reveal' && (st.turnReveals || 0) < turnQuota(st, p)) a = { type: 'reveal', cat: st.round === 1 && !p.revealed.prof ? 'prof' : pickOf(hidden) };
      else a = { type: 'endTurn' };
    }
  } else if (st.phase === 'game' && st.stage === 'vote') {
    const p = st.players.find(p => bot(p.id) && p.alive && !st.vote.votes[p.id] && !st.flags.blocked[p.id] && st.vote.candidates.some(c => c !== p.id));
    if (p) { pid = p.id; a = { type: 'vote', target: pickOf(st.vote.candidates.filter(c => c !== p.id)) }; }
  }
  if (!a) return;
  try { handle(st, pid, a); } catch (e) { console.warn('бот', e.message); return; }
  broadcast();
}

function broadcast() {
  store.setItem(HKEY, JSON.stringify(st));
  if (st.test) {
    if (viewAs && !st.players.some(p => p.id === viewAs)) viewAs = null;
    const prev = view;
    view = viewFor(st, viewAs || st.hostId, Object.fromEntries(st.players.map(p => [p.id, true])));
    offset = 0;
    if (prev?.me === view.me) notify(prev, view);
    if (botsAuto && !botT) botT = setTimeout(botAct, 900);
    return render();
  }
  const on = online();
  const [dk, dpid] = pickDeputy();
  if (dk !== deputyKey) { deputyKey = dk; sendSnap(); } else if (!snapT) snapT = setTimeout(sendSnap, 3000);
  for (const [key, pid] of keyToPid) {
    if (!st.players.some(p => p.id === pid)) { net.send(key, { t: 'fatal', msg: 'Вас удалили из комнаты' }); keyToPid.delete(key); continue; }
    net.send(key, { t: 'state', view: viewFor(st, pid, on), deputy: dpid });
  }
  const prev = view;
  view = viewFor(st, st.hostId, on);
  offset = 0;
  notify(prev, view);
  render();
}

// ---------- клиент ----------
function clientStart(code, name) {
  started = Date.now();
  session = { ...(session && session.code === code && session.role === 'client' ? session : {}), role: 'client', code, name };
  saveSession();
  try { rescue = JSON.parse(store.getItem(RKEY) || 'null'); } catch { rescue = null; }
  if (rescue?.code !== code) rescue = null;
  net = new ClientNet(code, {
    epoch: session.epoch || 0,
    onEpoch: e => { session.epoch = e; saveSession(); },
    onMessage: msg => {
      if (msg.t === 'welcome') { session.id = msg.id; session.secret = msg.secret; saveSession(); }
      else if (msg.t === 'snap') { rescue = msg.st; store.setItem(RKEY, JSON.stringify(rescue)); }
      else if (msg.t === 'handoff') becomeHost(msg.st);
      else if (msg.t === 'state') {
        const prev = view;
        deputy = msg.deputy || null;
        if (deputy !== msg.view.me && rescue) { rescue = null; store.removeItem(RKEY); }
        view = msg.view; offset = msg.view.now - Date.now();
        notify(prev, view);
        render();
      } else if (msg.t === 'error') toast(msg.msg);
      else if (msg.t === 'fatal') { toast(msg.msg); leave(true); }
    },
    onStatus: s => { const ch = s !== status; if (s === 'hostlost' && ch) lostAt = Date.now(); status = s; if (ch || !view) render(); },
  });
  net.onConnected = () => net.send({ t: 'hello', name: session.name, id: session.id, secret: session.secret });
  render();
}

function dispatch(a) {
  if (session.role === 'host') {
    try { handle(st, viewAs || st.hostId, a); } catch (e) { toast(e.user ? e.message : 'Ошибка'); if (!e.user) console.error(e); }
    broadcast();
  } else net.send({ t: 'act', a });
}

function saveSession() { store.setItem(SKEY, JSON.stringify(session)); }
function leave(keepName) {
  const name = session?.name;
  net?.destroy(); net = null; view = null; st = null; keyToPid.clear(); viewAs = null;
  if (session?.role === 'host') store.removeItem(HKEY);
  store.removeItem(RKEY); rescue = null;
  session = keepName ? { name } : { name };
  saveSession();
  history.replaceState(null, '', location.pathname + (qs.has('local') ? '?local' : ''));
  render();
}

// ---------- уведомления ----------
const SOUND = 'kovcheg-sound';
let soundOn = localStorage.getItem(SOUND) !== '0', actx = null;
const THEME = 'kovcheg-theme', THEME_NAME = { auto: 'как в системе', light: 'светлая', dark: 'тёмная' };
let theme = THEME_NAME[localStorage.getItem(THEME)] ? localStorage.getItem(THEME) : 'auto';
function applyTheme() {
  const r = document.documentElement;
  if (theme === 'auto') delete r.dataset.theme; else r.dataset.theme = theme;
  document.querySelectorAll('meta[name=theme-color]').forEach(m => { m.content = theme === 'auto' ? (m.media.includes('dark') ? '#18212b' : '#ffffff') : theme === 'dark' ? '#18212b' : '#ffffff'; });
}
function nextTheme() { theme = { auto: 'light', light: 'dark', dark: 'auto' }[theme]; localStorage.setItem(THEME, theme); applyTheme(); }
applyTheme();
// короткие сигналы через WebAudio, без файлов; звук разрешается после первого касания
function beep(notes) {
  if (!soundOn) return;
  try {
    actx ||= new (window.AudioContext || window.webkitAudioContext)();
    let t = actx.currentTime + 0.02;
    for (const [f, d] of notes) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
      o.start(t); o.stop(t + d + 0.02); t += d + 0.05;
    }
  } catch { }
}
document.addEventListener('pointerdown', () => { if (soundOn && actx?.state === 'suspended') actx.resume(); else if (soundOn && !actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { } } }, { passive: true });
const SIG = {
  turn: { notes: [[660, .12], [880, .2]], vib: [200, 80, 200], text: 'Ваш ход' },
  vote: { notes: [[523, .15], [523, .15], [784, .25]], vib: [300], text: 'Голосование началось' },
  hurry: { notes: [[988, .08], [988, .08]], vib: [80, 60, 80], text: 'Осталось 10 секунд' },
  event: { notes: [[740, .07]], vib: [40] },
};
function signal(k) { const s = SIG[k]; beep(s.notes); if (soundOn) navigator.vibrate?.(s.vib); window.__signals?.push(k); }
const myTurnIn = x => (x.stage === 'reveal' || x.stage === 'justify') && x.order[x.speaker] === x.me;
const plural = (n, a, b, c) => { const x = n % 100, y = n % 10; return x >= 11 && x <= 14 ? c : y === 1 ? a : y >= 2 && y <= 4 ? b : c; };
const TOAST_MAX = 4;
// каждое событие партии — всплывающим сообщением; свои действия не дублируем
function notify(prev, v) {
  // начало партии и финал — на главную вкладку
  if (prev && v && prev.phase !== v.phase && v.phase !== 'lobby') { tab = v.players.find(p => p.id === v.me)?.spectator ? 'players' : 'me'; window.scrollTo(0, 0); }
  if (!prev || !v || prev.code !== v.code) return;
  const feed = tab === 'log' && v.phase !== 'lobby'; // журнал перед глазами — его строки не повторяем
  const out = [...(feed ? [] : logNews(prev, v)), ...stateNews(prev, v)].map(t => [t]);
  let sig = out.length ? 'event' : null;
  if (v.phase === 'game') {
    const before = prev.phase === 'game' && myTurnIn(prev) && prev.speaker === v.speaker && prev.round === v.round && prev.stage === v.stage;
    if (myTurnIn(v) && !before) { sig = 'turn'; out.push([SIG.turn.text, true]); }
    else if (v.stage === 'vote' && prev.stage !== 'vote') {
      sig = 'vote';
      const i = out.findIndex(([t]) => /^(Началось голосование|Переголосование)/.test(t));
      if (i >= 0) out[i][1] = true; else out.push([SIG.vote.text, true]);
    }
  }
  if (!sig) return;
  signal(sig);
  const more = out.length - TOAST_MAX;
  if (more > 0) toast(`Ещё ${more} ${plural(more, 'событие', 'события', 'событий')} — в журнале`);
  for (const [t, hi] of out.slice(-TOAST_MAX)) toast(t, hi);
}
const lkey = l => `${l.t}|${l.from || ''}|${l.text}`;
function logNews(prev, v) {
  const seen = new Set(prev.log.map(lkey)), me = v.players.find(p => p.id === v.me), host = v.me === v.hostId;
  return v.log.filter(l => !seen.has(lkey(l))).flatMap(l => {
    if (l.from) return l.from === v.me ? [] : [`💬 ${v.players.find(p => p.id === l.from)?.name ?? '?'}: ${l.text}`];
    if (me && (l.text.startsWith(me.name + ' раскрывает ') || l.text.startsWith(me.name + ' применяет '))) return [];
    if (host && l.text.startsWith('Ведущий ')) return [];
    if (v.phase === 'final' && (narr || tab === homeTab())) return []; // летопись и так перед глазами
    return [l.text];
  });
}
// то, чего нет в журнале: состав и связь, пауза, настройки, очередь, голоса, таймер
function stateNews(prev, v) {
  const out = [], host = v.me === v.hostId, name = id => v.players.find(p => p.id === id)?.name ?? '?';
  for (const p of v.players) {
    if (p.id === v.me) continue;
    const o = prev.players.find(x => x.id === p.id);
    if (!o) { if (v.phase === 'lobby') out.push(`👋 ${p.name} заходит в комнату`); continue; }
    if (o.name !== p.name) out.push(`${o.name} теперь ${p.name}`);
    if (o.online !== p.online && o.isHost === p.isHost) out.push(p.online ? `📶 ${p.name} снова в сети` : `📵 ${p.name} не в сети`);
  }
  if (!host) for (const o of prev.players) if (o.id !== v.me && !v.players.some(p => p.id === o.id)) out.push(`${o.name} удалён из комнаты`);
  if (!host && prev.paused !== v.paused) out.push(v.paused ? '⏸ Пауза: ведущий свернул игру' : '▶ Игра продолжается');
  if (v.phase === 'lobby' && prev.phase !== 'lobby') out.push('Новая партия: ждём, когда ведущий начнёт');
  const a = prev.settings || {}, b = v.settings || {}, tOn = s => s.timerOn !== false;
  if (!host) {
    if (a.pack !== b.pack && PACKS[b.pack]) out.push(`Набор карт: ${PACKS[b.pack].name}`);
    if (a.rules !== b.rules && RULES[b.rules]) out.push(`Правила: ${RULES[b.rules].name}`);
    if (tOn(a) !== tOn(b)) out.push(tOn(b) ? '⏱ Таймер включён' : 'Таймер выключен');
    if (a.speechSec !== b.speechSec) out.push(`Время речи: ${b.speechSec} с`);
    if (a.discussSec !== b.discussSec) out.push(`Время обсуждения: ${b.discussSec} с`);
    if (!!a.revealOnExile !== !!b.revealOnExile) out.push(b.revealOnExile ? 'Карты изгнанных раскрываются' : 'Карты изгнанных остаются скрытыми');
    if (prev.hostPlays !== v.hostPlays) out.push(v.hostPlays ? 'Ведущий играет вместе со всеми' : 'Ведущий только ведёт');
  }
  if (prev.phase !== 'game' || v.phase !== 'game') return out;
  const moved = prev.round !== v.round || prev.stage !== v.stage || prev.speaker !== v.speaker, sp = v.order[v.speaker];
  if (moved && sp && sp !== v.me) {
    if (v.stage === 'reveal') out.push(`🎤 Говорит: ${name(sp)}`);
    else if (v.stage === 'justify') out.push(`Оправдывается: ${name(sp)}`);
  }
  if (prev.stage !== v.stage && v.stage === 'discuss') out.push('🗣 Общее обсуждение');
  if (prev.stage !== v.stage && v.stage === 'roundEnd') out.push(`Раунд ${v.round} завершён`);
  if (prev.vote && v.vote && prev.stage === 'vote' && v.stage === 'vote') {
    const was = new Set(prev.vote.voted), fresh = v.vote.voted.filter(id => !was.has(id) && id !== v.me);
    if (fresh.length) out.push(`🗳 Голос отдан: ${fresh.map(name).join(', ')}`);
  }
  if (!host && !moved && tOn(a) === tOn(b) && !prev.paused && !v.paused && v.timerEnd && v.timerEnd !== prev.timerEnd) out.push(`⏱ Таймер: ${Math.round((v.timerEnd - v.now) / 1000)} с`);
  const k = v.round - 1;
  if (!host && !moved && v.schedule && prev.schedule && v.schedule[k] !== prev.schedule[k]) out.push(`Изгоняем в этом раунде: ${v.schedule[k]}`);
  return out;
}
let hurried = '';
function checkHurry() {
  if (!view?.timerEnd || view.paused || view.phase !== 'game' || !myTurnIn(view)) return;
  const left = (view.timerEnd - (Date.now() + offset)) / 1000, key = `${view.round}-${view.stage}-${view.speaker}-${view.timerEnd}`;
  if (left <= 10 && left > 0 && hurried !== key) { hurried = key; signal('hurry'); }
}

let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { }
}
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (!net) return;
  if (document.visibilityState === 'hidden') { hiddenAt = Date.now(); if (session?.role === 'host' && st) { pause(st); broadcast(); } return; }
  keepAwake();
  net.wake?.();
  if (session?.role === 'host' && st) {
    resume(st);
    broadcast();
    if (hiddenAt && Date.now() - hiddenAt > 3000) toast('Игра снова идёт — у игроков была пауза');
  }
  hiddenAt = 0;
});
window.addEventListener('online', () => net?.wake?.());
// ведущий случайно закрывает вкладку — браузер переспросит
window.addEventListener('beforeunload', e => { if (session?.role === 'host' && net && view && view.phase === 'game' && !st?.test) { e.preventDefault(); e.returnValue = ''; } });

// ---------- UI-утилиты ----------
// сообщения стопкой: новое снизу, лишние старые убираются сразу
function toast(msg, hi) {
  const box = $('#toast'), el = document.createElement('div');
  el.className = hi ? 'tst hi' : 'tst'; el.textContent = msg;
  box.append(el);
  while (box.children.length > TOAST_MAX + 1) box.firstChild.remove();
  void el.offsetWidth; el.classList.add('show');
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 400); }, Math.min(6500, 2600 + msg.length * 35));
}
// нижний лист: выезжает снизу, закрывается свайпом-анимацией вниз
let sheetAnims = [], promptFn = null;
function modal(html, onClick) {
  const m = $('#modal');
  sheetAnims.forEach(a => a.cancel()); sheetAnims = [];
  const again = m.classList.contains('show') && !m.dataset.closing;
  delete m.dataset.closing;
  m.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><i class="grab"></i>${html}<button class="btn ghost" data-close>Отмена</button></div>`;
  m.classList.add('show');
  if (!calm.matches && !again) {
    m.animate(FX.fade, { duration: 220, easing: 'ease-out' });
    m.firstChild.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: 340, easing: EASE });
  } else if (again) fx(m.firstChild, 'fade', 0, 180);
  m.onclick = e => {
    const b = e.target.closest('[data-v],[data-close]');
    if (e.target === m || (b && b.hasAttribute('data-close'))) return closeModal();
    if (b) { closeModal(); onClick(b.dataset.v); }
  };
}
function closeModal() {
  const m = $('#modal');
  if (!m.classList.contains('show') || m.dataset.closing) return;
  const done = () => { if (!m.dataset.closing) return; delete m.dataset.closing; m.classList.remove('show'); m.innerHTML = ''; sheetAnims.forEach(a => a.cancel()); sheetAnims = []; };
  m.dataset.closing = '1';
  if (calm.matches) return done();
  sheetAnims = [m.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: 'ease-in', fill: 'forwards' }),
    m.firstChild.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], { duration: 220, easing: 'cubic-bezier(.4,0,1,1)', fill: 'forwards' })];
  sheetAnims[0].finished.then(done, () => { });
}
function confirmModal(text, yes, fn, warn) { modal(`<p>${text}</p><button class="btn${warn ? ' warn' : ''}" data-v="1">${yes}</button>`, fn); }
// вместо системного prompt(): поле ввода в нижнем листе
function promptModal(title, value, fn, max = 20) {
  promptFn = fn;
  modal(`<p><b>${title}</b></p><form id="pmF" autocomplete="off"><input id="pmIn" maxlength="${max}" value="${esc(value)}" enterkeyhint="done"><button class="btn">Сохранить</button></form>`, () => { });
  const i = $('#pmIn'); i.focus(); i.select();
}

const P = id => view.players.find(p => p.id === id);
const me = () => P(view.me);
const isHost = () => view && view.me === view.hostId;
const players = () => view.players.filter(p => !p.spectator);

const timerLeft = () => view?.timerEnd ? Math.max(0, Math.round((view.paused && view.pausedLeft != null ? view.pausedLeft : view.timerEnd - (Date.now() + offset)) / 1000)) : null;
function timerTxt() {
  const s = timerLeft();
  return s == null ? '' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
const timerCls = () => { const s = timerLeft(); return s == null ? '' : s === 0 ? 'over' : s <= 10 && !view.paused ? 'hurry' : ''; };
// ведущий: время речи вышло — ход завершается сам
let timeUpKey = '';
function checkTimeUp() {
  if (session?.role !== 'host' || !st || st.phase !== 'game' || st.paused || !st.timerEnd || !(st.stage === 'reveal' || st.stage === 'justify')) return;
  const key = `${st.round}-${st.stage}-${st.speaker}-${st.timerEnd}`;
  if (Date.now() < st.timerEnd || timeUpKey === key) return;
  timeUpKey = key;
  try { handle(st, st.hostId, { type: 'timeUp' }); } catch (e) { console.warn(e.message); return; }
  broadcast();
}
setInterval(() => { checkHurry(); checkTimeUp(); const t = $('#timer'); if (t) { t.textContent = timerTxt(); t.className = timerCls(); } }, 500);

// ---------- экраны ----------
const AVA = ['#e57373', '#ef9a50', '#9b87e0', '#5fb85a', '#3fb0bd', '#4f95dd', '#de6fa6'];
const colorOf = key => { let h = 7; for (const ch of String(key)) h = (h * 31 + ch.codePointAt(0)) >>> 0; return AVA[h % AVA.length]; };
const initials = n => { const w = String(n || '?').trim().split(/\s+/); return ((w[0]?.[0] || '?') + (w[1]?.[0] || '')).toUpperCase(); };
const ava = (name, key, cls = '') => `<span class="ava ${cls}" style="background:${colorOf(key || name)}">${esc(initials(name))}</span>`;
const ICON = {
  me: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  players: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0M15.5 4.6a3.5 3.5 0 0 1 0 6.8M17.5 14a6.5 6.5 0 0 1 4 6"/>',
  bunker: '<path d="M3 11 12 4l9 7M5 9.5V20h14V9.5M10 20v-5h4v5"/>',
  log: '<path d="M4 5h16v11H9l-5 4Z"/>',
  host: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
};
const svg = k => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
let logJump = false, started = Date.now();
const REACTS = ['👍', '👎', '😂', '😮', '🤔', '😡', '❤️'];
let chatDraft = '', chatSeen = 0;
const openPl = new Set();
const RKEY = 'kovcheg-rescue';
let rescue = null, deputy = null, lostAt = 0;
let hostTipHidden = sessionStorage.getItem('kovcheg-tip') === '1';

function render() {
  const root = $('#app');
  root.dataset.stage = !view || !net ? '' : view.phase === 'final' ? 'final' : view.phase === 'game' ? view.stage || '' : 'lobby';
  const doc = document.scrollingElement || document.documentElement;
  const atBottom = doc.scrollHeight - doc.scrollTop - innerHeight < 80;
  const sf = $('.side .feed'), sideBottom = sf && sf.scrollHeight - sf.scrollTop - sf.clientHeight < 80;
  morph(root, !net ? homeScreen()
    : !view ? header() + waitScreen()
    : header() + testBar() + alertBar() + (view.phase === 'lobby' ? lobbyScreen() : gameScreen()));
  if (view && view.phase !== 'lobby' && tab === 'log' && (atBottom || logJump)) {
    window.scrollTo({ top: doc.scrollHeight, behavior: logJump || calm.matches ? 'auto' : 'smooth' });
    logJump = false;
  }
  const nf = $('.side .feed');
  if (nf && (!sf || sideBottom || logJump)) { nf.scrollTo({ top: nf.scrollHeight, behavior: sf && !logJump && !calm.matches ? 'smooth' : 'auto' }); logJump = false; }
}
setInterval(() => { if (net && (!view || status === 'hostlost')) render(); }, 2000); // диагностика, пока ждём ведущего

function statusText() {
  return { online: 'в сети', connected: 'подключено', connecting: 'подключение…', reconnecting: 'переподключение…', nohost: 'ведущий не найден', hostlost: 'ведущий не на связи', nonet: 'нет связи с серверами', taken: 'код занят, создайте новую комнату', offline: 'нет связи' }[status] || status;
}
const isOk = () => status === 'online' || status === 'connected';

function header() {
  const ok = isOk();
  const sub = ok ? (view ? `${view.players.filter(p => p.online).length} в сети` : 'в сети') : statusText();
  return `<header class="bar"><span class="ava room">${esc(String(session.code || '').slice(0, 2))}</span>
    <div class="ttl"><b>Ковчег · ${esc(session.code)}</b><span class="sub ${ok ? 'ok' : 'warn'}"><span class="dot ${ok ? 'ok' : 'bad'}"></span>${esc(sub)}</span></div>
    <button class="icon" data-act="menu" aria-label="Меню">⋮</button></header>`;
}

function alertBar() {
  if (session.role === 'host') return view.phase === 'final' || hostTipHidden ? '' : `<div class="alert" data-in="down"><span>📱 Ваш телефон — сервер игры. Не сворачивайте её: у всех будет пауза.</span><button class="x" data-act="hideTip" aria-label="Скрыть">✕</button></div>`;
  if (status === 'hostlost' || view.paused) {
    const d = deputy && view.players.find(p => p.id === deputy), sec = Math.round((Date.now() - lostAt) / 1000);
    if (status === 'hostlost' && rescue && deputy === view.me) return `<div class="alert warn" data-in="down"><div>${view.paused ? 'Ведущий свернул игру и' : 'Ведущий'} не на связи ${sec} с. Если его телефон сел, продолжите игру сами — у вас есть копия партии.
      ${sec >= 20 ? '<button class="btn sm" data-act="takeover" data-in="pop">Стать ведущим</button>' : '<span class="muted">Кнопка появится через несколько секунд.</span>'}</div></div>`;
    if (view.paused) return `<div class="alert warn" data-in="down">⏸ Ведущий свернул игру — пауза${view.timerEnd ? ', таймер остановлен' : ''}. Ждём его возвращения, всё продолжится само.${status === 'hostlost' && d && view.phase !== 'lobby' ? ` Если не вернётся, игру продолжит ${esc(d.name)}.` : ''}</div>`;
    return `<div class="alert warn" data-in="down">Ведущий не на связи — возможно, свернул игру или погас экран. Ждём, всё вернётся само.${d && view.phase !== 'lobby' ? ` Если не вернётся, игру продолжит ${esc(d.name)}.` : ''}</div>`;
  }
  return '';
}

function diagCard() {
  const bs = net?.brokers?.() || [];
  if (!bs.length) return '';
  const up = bs.some(b => b.ok);
  let hint = '';
  if (status === 'nonet' || (!up && Date.now() - started > 10000)) hint = 'Ни один сервер связи не отвечает — сеть блокирует подключение. Переключитесь между Wi‑Fi и мобильным интернетом, включите или выключите VPN, отключите экономию трафика.';
  else if (status === 'nohost') hint = 'Серверы доступны, но ведущий не отвечает. Проверьте код (4 русские буквы). У ведущего игра должна быть открыта на экране. Сравните серверы с меню «⋮» у ведущего — нужен хотя бы один общий зелёный.';
  return `<div class="cap">Серверы связи</div><div class="group diag"><ul class="srv">${bs.map(b => `<li><span class="dot ${b.ok ? 'ok' : 'bad'}"></span><b>${esc(b.name)}</b><span class="muted small">порт ${b.port}</span>
    <span class="r small ${b.peer ? 'okt' : 'muted'}">${b.ok ? (b.peer ? 'есть связь с игрой' : 'подключено') : esc(b.err || 'подключение…')}</span></li>`).join('')}</ul>
    ${hint ? `<p class="small note">${hint}</p>` : ''}</div>`;
}

function testBar() {
  if (!st?.test) return '';
  return `<div class="testbar"><label>👁 <span class="tl">Смотреть как</span> <select id="tAs">${st.players.map(p => `<option value="${p.id}"${p.id === (viewAs || st.hostId) ? ' selected' : ''}>${esc(p.name)}${p.id === st.hostId ? ' (ведущий)' : ''}</option>`).join('')}</select></label>
    <label><input type="checkbox" id="tAuto" ${botsAuto ? 'checked' : ''}> Боты сами</label>
    ${st.phase === 'lobby' ? '<button class="btn sm ghost" data-act="addBot">+ бот</button>' : '<button class="btn sm ghost" data-act="botStep">Ход бота</button>'}</div>`;
}

function waitScreen() {
  return `<main class="chat" data-k="wait" data-in="up"><div class="wait"><i class="spin"></i><b>${esc(statusText())}</b><span class="muted small">Комната ${esc(session.code)}</span></div>${diagCard()}
    <button class="btn ghost" data-act="cancel">Отменить</button></main>`;
}

const HOWTO = `<ol class="howto"><li style="--cc:#4f8ef7"><b>8 тайных карт</b><span>профессия, здоровье, багаж…</span></li><li style="--cc:#8b5cf6"><b>Раскрывайте и убеждайте</b><span>карту за картой, по очереди</span></li><li style="--cc:#e8833a"><b>Голосуйте</b><span>кого не берём в убежище</span></li></ol>`;

function homeScreen() {
  const saved = session?.code;
  const room = normCode(qs.get('room'));
  const canResume = saved && (session.role === 'client' || store.getItem(HKEY));
  return `<div class="home" data-k="home"><div class="hcol">
    <div class="hero"><img src="icon.svg" alt="" width="88" height="88"><h1>Ковчег</h1>
      <p class="muted">Катастрофа уже случилась. Мест в убежище — на половину из вас.</p></div>
    ${HOWTO}</div><div class="hcol">
    ${cryptoOk() ? '' : '<div class="note">Браузер не поддерживает шифрование связи. Откройте игру по адресу https:// в Chrome, Safari или Firefox последней версии.</div>'}
    <div class="group"><label class="fld"><span>Ваше имя</span><input id="name" maxlength="20" value="${esc(session?.name || '')}" placeholder="Как вас называть в игре"></label></div>
    ${canResume ? `<button class="btn resume" data-act="resume">↩ Вернуться в комнату ${esc(saved)}</button>` : ''}
    <div class="group act${room ? ' on' : ''}"><div class="ah"><b>Войти в комнату</b><span class="muted small">Код скажет ведущий</span></div>
      <div class="jrow"><input id="code" maxlength="4" value="${esc(room)}" placeholder="АБВГ" autocapitalize="characters" autocomplete="off" aria-label="Код комнаты">
      <button class="btn" data-act="join">Войти</button></div></div>
    <div class="group act"><div class="ah"><b>Новая игра</b><span class="muted small">Вы станете ведущим</span></div>
      <button class="btn${room ? ' ghost' : ''}" data-act="create">Создать комнату</button>
      <label class="row small muted"><input type="checkbox" id="spect"> Только веду игру, без своих карт</label></div>
    <button class="btn ghost" data-act="tour">📖 Как играть — 1 минута</button>
    <p class="foot small"><button class="lnk" data-act="test">Тестовый режим</button> · <button class="lnk" data-act="theme">Тема: ${THEME_NAME[theme]}</button> · <span class="muted">версия ${VERSION}</span></p>
  </div></div>`;
}

function qrSvg(text) {
  try { const q = qrcode(0, 'M'); q.addData(text); q.make(); return q.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); } catch { return ''; }
}

function tags(p) {
  return `${p.isHost ? '<span class="tag">ведущий</span>' : ''}${p.spectator ? '<span class="tag">без карт</span>' : ''}${p.id === view.me ? '<span class="tag you">вы</span>' : ''}`;
}

function lobbyScreen() {
  const ps = view.players;
  const link = `${location.origin}${location.pathname}?room=${encodeURIComponent(view.code)}${qs.has('local') ? '&local' : ''}`;
  const n = players().length;
  const pk = PACKS[view.settings.pack] ? view.settings.pack : 'classic';
  const h = isHost(), short = MIN_PLAYERS - n;
  return `<main class="lobby${h ? ' has-cta' : ''}" data-k="lobby" data-in="up"><div class="lcol">
    <div class="group center invite">
      <div class="muted small">Код комнаты</div><div class="bigcode">${esc(view.code)}</div>
      <div class="qr">${qrSvg(link)}</div><div class="muted small">Наведите камеру телефона</div>
      <button class="btn" data-act="invite" data-link="${esc(link)}">📨 Пригласить ссылкой</button>
    </div>
    <div class="cap">Игроки · <span data-pulse="${n}">${n}</span><button class="link" data-act="rename">Сменить имя</button></div>
    <ul class="chats group">${ps.map(p => `<li data-k="p-${p.id}" data-in="left">${ava(p.name, p.id, p.online ? 'live' : '')}<div class="ci"><div class="cn"><b>${esc(p.name)}</b>${tags(p)}</div>
      <div class="cs ${p.online ? 'on' : ''}">${p.online ? 'в сети' : 'не в сети'}</div></div>
      ${h && !p.isHost ? `<button class="x" data-act="kick" data-id="${p.id}" aria-label="Удалить">✕</button>` : ''}</li>`).join('')}</ul></div>
    <div class="lcol"><div class="cap">Правила</div>
    <div class="group packs">${isHost() ? Object.entries(RULES).map(([k, r]) => `<button class="pk${rulesOf(view) === k ? ' on' : ''}" data-act="rules" data-v="${k}"><b>${r.name}</b><span class="small muted">${r.desc}</span></button>`).join('')
      : `<div class="pk on"><b>${RULES[rulesOf(view)].name}</b><span class="small muted">${RULES[rulesOf(view)].desc}</span></div>`}</div>
    <div class="cap">Набор карт</div>
    <div class="group packs">${isHost() ? Object.entries(PACKS).map(([k, p]) => `<button class="pk${pk === k ? ' on' : ''}" data-act="pack" data-v="${k}"><b>${p.name}</b><span class="small muted">${p.desc}</span></button>`).join('')
      : `<div class="pk on"><b>${PACKS[pk].name}</b><span class="small muted">${PACKS[pk].desc}</span></div>`}</div>
    ${isHost() ? `<div class="cap">Настройки</div><div class="group">
      <label class="row"><input type="checkbox" id="tOn" ${view.settings.timerOn !== false ? 'checked' : ''}> ⏱ Таймер на речь и обсуждение</label>
      <div class="tset"><label class="row">Время речи, сек <input type="number" id="sp" value="${view.settings.speechSec}" min="0" max="600"></label>
      <label class="row">Время обсуждения, сек <input type="number" id="ds" value="${view.settings.discussSec}" min="0" max="600"></label></div>
      <p class="tnote muted small">Без таймера ход заканчивает сам игрок кнопкой «Я закончил», а обсуждение — ведущий.</p>
      <label class="row"><input type="checkbox" id="roe" ${view.settings.revealOnExile ? 'checked' : ''}> Раскрывать карты изгнанного</label>
      <label class="row"><input type="checkbox" id="hp" ${view.hostPlays ? 'checked' : ''}> Ведущий тоже играет</label>
      <p class="muted small">Изменения сохраняются сразу. Рекомендуется 4–16 игроков, в 1-м раунде знакомимся — голосования нет.</p>
      ${n >= MIN_PLAYERS ? scheduleTable(n) : ''}
    </div>` : `<div class="wait"><i class="spin"></i><b>Ждём, пока ведущий начнёт игру</b></div><div class="cap">Как пройдёт игра</div><div class="group">${HOWTO}</div>`}</div>
  </main>
  ${h ? `<div class="cta" data-in="up"><button class="btn" data-act="start" ${short > 0 ? 'disabled' : ''}>${short > 0 ? `Нужен ещё ${short} ${short === 1 ? 'игрок' : 'игрока'}` : `▶ Начать игру · ${n} ${n % 10 === 1 && n % 100 !== 11 ? 'игрок' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? 'игрока' : 'игроков'}`}</button></div>` : ''}`;
}

// изгнания по раундам для текущего числа игроков
function scheduleTable(n) {
  const s = makeSchedule(n, roundsOf(view)), kicks = s.reduce((a, b) => a + b, 0);
  return `<table class="sched small"><tr><th>Раунд</th>${s.map((_, i) => `<td>${i + 1}</td>`).join('')}</tr>
    <tr><th>Изгоняем</th>${s.map(k => `<td>${k || '—'}</td>`).join('')}</tr></table>
    <p class="muted small">При ${n} игроках в убежище попадут ${n - kicks}.</p>`;
}

function stageLine() {
  const v = view;
  if (v.phase === 'final') return `<div class="stage final">Игра окончена</div>`;
  const sp = v.order[v.speaker] && P(v.order[v.speaker]);
  const t = v.timerEnd ? ` <span id="timer" class="${timerCls()}">${timerTxt()}</span>` : '';
  switch (v.stage) {
    case 'reveal': return `<div class="stage">Говорит: <b>${esc(sp?.name)}</b>${sp?.id === v.me ? ' (вы)' : ''}${t}</div>`;
    case 'justify': return `<div class="stage warn">Оправдывается: <b>${esc(sp?.name)}</b>${t}</div>`;
    case 'discuss': return `<div class="stage">Общее обсуждение${t}</div>`;
    case 'vote': return `<div class="stage warn">${v.vote.isRevote ? 'Переголосование' : 'Кого не берём?'} <b data-pulse="${v.vote.voted.length}">${v.vote.voted.length} из ${v.aliveCount}</b> <span class="muted small">проголосовали</span></div>`;
    case 'hostpick': return `<div class="stage warn">Ничья — решает ведущий</div>`;
    case 'roundEnd': return `<div class="stage">Раунд ${v.round} завершён</div>`;
  }
  return '';
}

// ---------- финал ----------
const EV_ICO = { ok: '✅', hurt: '⚠️', fail: '❌', neutral: '📖' };
const VERDICT_SUB = { revived: 'и возродили человечество', norod: 'но род прервётся', losses: 'но дорогой ценой', dead: 'убежище не стало спасением' };
const survivedOf = rp => rp.survived ?? rp.outcome !== 'dead';
const nextLabel = rp => rp.events.length >= rp.total ? 'Чем всё закончилось…' : rp.events.length ? 'Что было дальше…' : 'Открыть летопись';
const evMeta = e => `${e.heroes?.length ? `<p class="small">🏅 Отличились: ${esc(e.heroes.join(', '))}</p>` : ''}${e.items?.length ? `<p class="small muted">Помогло: ${esc(e.items.join(', '))}</p>` : ''}${e.cause?.length ? `<p class="small muted">Причина: ${esc(e.cause.join(', '))}</p>` : ''}`;
const verdictHead = rp => { const ok = survivedOf(rp); return `<div class="verdict ${ok ? 'ok' : 'bad'}"><span class="vbig">${ok ? '✅ ВЫЖИЛИ' : '💀 НЕ ВЫЖИЛИ'}</span>${esc(VERDICT_SUB[rp.outcome] || rp.title)}`; };
const whoOut = rp => rp.survivors ? `<p class="small">${rp.survivors.length ? `🚪 Вышли на поверхность: <b>${esc(rp.survivors.join(', '))}</b>` : '🚪 На поверхность не вышел никто'}${rp.lost?.length ? `<br>🕯 Погибли в убежище: ${esc(rp.lost.join(', '))}` : ''}</p>` : '';

function finalPanel() {
  const v = view, h = isHost(), surv = players().filter(p => p.alive), out = players().filter(p => !p.alive), rp = v.report;
  const card = p => `<li data-k="${p.id}">${ava(p.name, p.id)}<div class="ci"><div class="cn"><b>${esc(p.name)}</b>${p.id === v.me ? '<span class="tag you">вы</span>' : ''}</div>
    <div class="cs">${esc(p.cards.prof || '')}${hint('prof', p.cards.prof)}</div>
    <ul class="cl">${CATS.filter(c => c.key !== 'prof').map(c => `<li class="on c-${c.key}"><span class="k">${c.name}</span><span class="v">${esc(p.cards[c.key] ?? '—')}${hint(c.key, p.cards[c.key])}</span></li>`).join('')}</ul></div></li>`;
  const ico = { true: '✅', false: '❌', null: '⚠️' };
  const evCard = (e, i) => `<div class="card ev ${e.res || ''}" data-k="ev${i}" data-in="up">${e.when ? `<div class="ev-w">${esc(e.when)}</div>` : ''}<div class="ev-h"><b>${esc(e.title)}</b>${e.force ? `<span class="muted small">${esc(e.force)}</span>` : ''}</div>
      <p class="${e.res === 'neutral' ? '' : 'small'}">${esc(e.text)}</p>${e.result ? `<p class="ev-r">${EV_ICO[e.res] || ''} ${esc(e.result)}</p>` : ''}${evMeta(e)}</div>`;
  const events = rp?.total != null ? `<div class="cap">Летопись убежища</div><button class="btn ghost" data-act="narrOn">🎙 Режим рассказчика${h ? '' : ' (крупно)'}</button>${rp.events.map(evCard).join('')}
    ${rp.pending ? (h ? `<button class="btn" data-act="nextEvent">${nextLabel(rp)}</button><button class="btn ghost" data-act="allEvents">Показать всё сразу</button>`
      : `<p class="small muted center">Ведущий открывает летопись: ${rp.events.length} из ${rp.total}</p>`) : ''}` : '';
  const report = rp && !rp.pending ? `<div class="card hl verdict-card ${survivedOf(rp) ? 'ok' : 'bad'}" data-in="pop">${verdictHead(rp)}
        <small>расчёт по картам выживших и бункера${rp.years ? ` · ${esc(v.catastrophe?.stay || '')} под землёй` : ''}</small></div>
      ${rp.epilogue ? `<p class="epi">${esc(rp.epilogue)}</p>` : ''}${whoOut(rp)}
      <button class="btn" data-act="share">📤 Поделиться итогом</button>
      <div class="cap">Почему так</div><ul class="reasons small">${rp.reasons.filter(r => !r.ev).map(r => `<li>${ico[r.ok]} ${esc(r.text)}</li>`).join('')}</ul></div>` : '';
  return `<div class="card final hero2"><div class="muted small">${esc(v.catastrophe?.title || '')}</div><h3>В убежище попали ${surv.length} из ${v.startCount || players().length}</h3>
      <p class="small muted">Все карты теперь открыты.</p></div>
    ${events}
    ${report}
    <ul class="chats group final-list">${surv.map(card).join('')}</ul>
    ${out.length ? `<div class="cap">Не попали</div><div class="group small">${out.map(p => `<span class="outp">${ava(p.name, p.id, 'xs')}${esc(p.name)} <span class="muted">— ${esc(p.cards.prof || '')}</span></span>`).join('')}</div>` : ''}
    ${v.threat ? `<div class="cap">Испытание в убежище</div><div class="card"><p><b>${esc(v.threat.text)}</b></p></div>` : ''}
    ${h ? '<button class="btn" data-act="lobby">Новая партия</button>' : ''}`;
}

// ---------- режим рассказчика: одна карточка крупно, у ведущего — автопоказ ----------
let narr = false, narrAuto = true, narrKey = '', narrAt = 0, narrDur = 0, barKey = '', barEl = 0;
const narrTime = text => Math.max(7000, Math.min(20000, 4000 + String(text || '').length * 55));
function narratorScreen() {
  const v = view, rp = v.report, h = isHost(), last = rp.events[rp.events.length - 1];
  const key = `${rp.events.length}-${!!rp.pending}`;
  const fresh = key !== narrKey;
  if (fresh) { narrKey = key; narrAt = Date.now(); narrDur = narrTime(last ? last.text + (last.result || '') : v.bunker?.origin?.text); }
  let body;
  if (!rp.pending) body = `${verdictHead(rp)}</div>${rp.epilogue ? `<p class="epi">${esc(rp.epilogue)}</p>` : ''}${whoOut(rp)}`;
  else if (!last) body = `<div class="narr-w">${esc(v.catastrophe?.title || '')}${v.catastrophe?.stay ? ` · ${esc(v.catastrophe.stay)}` : ''}</div>
      <h2>${esc(v.bunker?.origin?.title || 'Убежище')}</h2><p>${esc(v.bunker?.origin?.text || '')}</p><p class="muted">Люк закрывается. Начинается летопись.</p>`;
  else body = `<div class="narr-w">${esc(last.when || '')}</div><h2>${esc(last.title)}</h2>${last.force ? `<div class="muted">${esc(last.force)}</div>` : ''}
      <p>${esc(last.text)}</p>${last.result ? `<p class="ev-r">${EV_ICO[last.res] || ''} ${esc(last.result)}</p>` : ''}${evMeta(last)}`;
  const run = h && narrAuto && rp.pending, bk = `${narrKey}-${narrAt}-${run}`;
  if (bk !== barKey) { barKey = bk; barEl = Math.min(Date.now() - narrAt, narrDur); } // полоса живёт своим CSS-таймером, пока ключ тот же
  const bar = !h ? `<p class="small muted center">${rp.pending ? 'Ведущий читает летопись' : 'Конец летописи'}</p>`
    : rp.pending ? `<div class="narr-prog"><i data-k="${bk}" style="animation-duration:${narrDur}ms;animation-delay:-${barEl}ms;animation-play-state:${run ? 'running' : 'paused'}"></i></div>
      <div class="row2"><button class="btn ghost" data-act="narrAuto">${narrAuto ? '⏸ Пауза' : '▶ Автопоказ'}</button><button class="btn" data-act="nextEvent">${nextLabel(rp)}</button></div>`
    : `<div class="row2"><button class="btn ghost" data-act="narrOff">Закрыть</button><button class="btn" data-act="share">📤 Поделиться</button></div>`;
  return `<div class="narr ${rp.pending ? '' : survivedOf(rp) ? 'ok' : 'bad'}" data-in="fade"><div class="narr-top"><span class="small muted">📖 Летопись · ${Math.min(rp.events.length, rp.total)} из ${rp.total}</span><button class="x" data-act="narrOff" aria-label="Закрыть">✕</button></div>
    <div class="narr-body" data-k="n-${narrKey}" data-in="up">${body}</div><div class="narr-bar">${bar}</div></div>`;
}
// автопоказ: следующая карточка, когда вышло время на чтение
setInterval(() => {
  if (!narr || !narrAuto || !view || view.phase !== 'final' || !view.report?.pending || !isHost() || !narrAt) return;
  if (Date.now() - narrAt < narrDur) return;
  narrAt = Date.now();
  dispatch({ type: 'nextEvent' });
}, 500);

// ---------- поделиться итогом ----------
function shareTextOf() {
  const v = view, rp = v.report, c = v.catastrophe, o = v.bunker?.origin, surv = players().filter(p => p.alive).map(p => p.name);
  return [
    `☢️ Ковчег: ${c?.title || ''}${c?.stay ? ` (${c.stay} под землёй)` : ''}`,
    o ? `🏚 Убежище: ${o.title}` : null,
    `В убежище попали ${surv.length} из ${v.startCount || players().length}: ${surv.join(', ')}`,
    '', '📜 Летопись',
    ...rp.events.map(e => `${EV_ICO[e.res] || '•'} ${e.when ? e.when + '. ' : ''}${e.title}${e.force ? ` (${e.force})` : ''}: ${e.result || e.text}`),
    '', `${survivedOf(rp) ? '✅ ВЫЖИЛИ' : '💀 НЕ ВЫЖИЛИ'} — ${VERDICT_SUB[rp.outcome] || rp.title}`,
    rp.epilogue || null,
    rp.survivors?.length ? `Вышли на поверхность: ${rp.survivors.join(', ')}` : null,
    rp.lost?.length ? `Погибли в убежище: ${rp.lost.join(', ')}` : null,
    '', `Сыграть: ${location.origin}${location.pathname}`,
  ].filter(x => x != null).join('\n');
}
function shareText() {
  const text = shareTextOf();
  if (navigator.share) return navigator.share({ title: 'Ковчег — итог', text }).catch(() => { });
  navigator.clipboard?.writeText(text).then(() => toast('Итог скопирован — вставьте в чат'), () => toast('Не удалось скопировать'));
}
// карточка-картинка 1080 px шириной, высота по содержимому
async function shareImage() {
  const v = view, rp = v.report, ok = survivedOf(rp), W = 1080, PAD = 80, MW = W - PAD * 2;
  const C = { bg: '#18212b', text: '#e9eef3', muted: '#8794a3', acc: ok ? '#4cc46a' : '#ee5d61', ok: '#4cc46a', hurt: '#d9822b', fail: '#ee5d61', neutral: '#5aa3ec' };
  const cv = document.createElement('canvas'), x = cv.getContext('2d');
  const F = (size, w = 400, st = '') => `${st} ${w} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  const wrap = (text, font, mw) => {
    x.font = font; const out = []; let line = '';
    for (const w of String(text).split(' ')) { const t = line ? line + ' ' + w : w; if (x.measureText(t).width > mw && line) { out.push(line); line = w; } else line = t; }
    if (line) out.push(line); return out;
  };
  const ops = []; let y = PAD;
  const text = (t, size, { w = 400, st = '', color = C.text, gap = 0.35, indent = 0, dot = null } = {}) => {
    const font = F(size, w, st), lines = wrap(t, font, MW - indent), lh = Math.round(size * 1.3);
    lines.forEach((l, i) => ops.push({ l, font, color, x: PAD + indent, y: y + size + i * lh, dot: i === 0 ? dot : null, size }));
    y += lines.length * lh + Math.round(size * gap);
  };
  text('КОВЧЕГ · ИТОГ ПАРТИИ', 30, { w: 700, color: C.muted });
  text(v.catastrophe?.title || '', 56, { w: 800, gap: 0.2 });
  if (v.bunker?.origin) text(v.bunker.origin.title, 34, { color: C.muted, gap: 0.8 });
  text(ok ? 'ВЫЖИЛИ' : 'НЕ ВЫЖИЛИ', 110, { w: 900, color: C.acc, gap: 0.1 });
  text(VERDICT_SUB[rp.outcome] || rp.title, 44, { w: 700, color: C.acc, gap: 0.8 });
  if (rp.epilogue) text(rp.epilogue, 34, { st: 'italic', gap: 0.9 });
  if (rp.survivors?.length) { text('Вышли на поверхность', 28, { w: 700, color: C.muted, gap: 0.15 }); text(rp.survivors.join(', '), 38, { w: 700, gap: 0.7 }); }
  if (rp.lost?.length) { text('Погибли в убежище', 28, { w: 700, color: C.muted, gap: 0.15 }); text(rp.lost.join(', '), 34, { gap: 0.7 }); }
  text('ЛЕТОПИСЬ', 28, { w: 700, color: C.muted, gap: 0.4 });
  for (const e of rp.events) text(`${e.when ? e.when + ' · ' : ''}${e.title}`, 32, { indent: 34, dot: C[e.res] || C.neutral, gap: 0.3 });
  y += 30; text(`${location.host}${location.pathname}`.replace(/\/$/, ''), 28, { color: C.muted, gap: 0 });
  cv.width = W; cv.height = y + PAD;
  x.fillStyle = C.bg; x.fillRect(0, 0, W, cv.height);
  x.fillStyle = C.acc; x.fillRect(0, 0, W, 16);
  for (const o of ops) {
    if (o.dot) { x.fillStyle = o.dot; x.beginPath(); x.arc(PAD + 11, o.y - o.size * 0.35, 11, 0, Math.PI * 2); x.fill(); }
    x.font = o.font; x.fillStyle = o.color; x.fillText(o.l, o.x, o.y);
  }
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  const file = new File([blob], 'kovcheg-itog.png', { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file], title: 'Ковчег — итог' }).catch(() => { });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('Картинка сохранена');
}

const kicksIn = r => view.schedule ? view.schedule[r - 1] || 0 : null;
const nKick = n => `${n} ${n === 1 ? 'игрока' : 'игроков'}`;

// план раунда: что раскрыть и сколько изгнать
function roundPlan() {
  const v = view;
  if (!v.schedule) return '';
  const fin = v.phase === 'final';
  const dots = v.schedule.map((k, i) => `<span class="rd ${fin || i + 1 < v.round ? 'past' : i + 1 === v.round ? 'cur' : ''}"><b><span class="w">Раунд </span>${i + 1}</b><small>${k ? `изгнать ${k}` : 'без изгнания'}</small></span>`).join('');
  return `<div class="rds" data-tab="bunker" title="План раундов — подробнее во вкладке «Убежище»">${dots}</div>`;
}

function voteRows(ids, act, sel) {
  return `<ul class="chats pick">${ids.map(id => { const p = P(id); const prof = p.cards.prof != null && p.revealed.prof ? p.cards.prof : 'профессия скрыта';
    const n = view.vote?.votes ? Object.values(view.vote.votes).filter(x => x === id).length : null;
    return `<li class="${sel === id ? 'sel' : ''}" data-k="${id}" data-act="${act}" data-id="${id}">${ava(p.name, p.id, 'sm')}<div class="ci"><div class="cn"><b>${esc(p.name)}</b></div><div class="cs">${esc(prof)}</div></div>
      ${n ? `<span class="cnt" data-pulse="${n}">${n}</span>` : ''}<span class="radio"></span></li>`; }).join('')}</ul>`;
}

function spCard(p) {
  if (!p) return '';
  const on = CATS.filter(c => p.revealed[c.key]), n = CATS.length - on.length;
  return `<ul class="cl">${on.map(c => `<li class="on c-${c.key}" data-k="${c.key}" data-in="flip"><span class="k">${c.name}</span><span class="v">${esc(p.cards[c.key])}${hint(c.key, p.cards[c.key])}</span></li>`).join('') || '<li><span class="muted">Пока ничего не раскрыто</span></li>'}</ul>
    ${p.specials.filter(s => !s.hidden && s.used).map(s => `<div class="small">⚡ ${esc(s.title)}</div>`).join('')}${n ? `<div class="small muted">Скрыто карт: ${n}</div>` : ''}`;
}

const homeTab = () => me()?.spectator ? 'players' : 'me';
// что требуется от игрока прямо сейчас — для плашки на остальных вкладках
function needOf() {
  const v = view, m = me();
  if (v.phase === 'final') return { ico: '🏁', t: 'Игра окончена — смотрите итоги' };
  if (v.phase !== 'game') return null;
  if ((v.stage === 'reveal' || v.stage === 'justify') && v.order[v.speaker] === v.me) return { ico: '🎤', t: v.stage === 'justify' ? 'Ваше слово в оправдание' : 'Ваш ход — раскройте карты' };
  if (v.stage === 'vote' && m && !m.spectator && m.alive && !m.flags.blocked && !v.vote.myVote) return { ico: '🗳', t: 'Голосование — выберите, кого не берём' };
  if (v.stage === 'hostpick' && isHost()) return { ico: '⚖️', t: 'Ничья — решите, кого изгнать' };
  return null;
}

// карточка «что делать сейчас»: новая на каждый этап и говорящего
function guideCard() {
  const v = view, m = me(), h = isHost();
  const sp = v.order[v.speaker] && P(v.order[v.speaker]);
  const myTurn = (v.stage === 'reveal' || v.stage === 'justify') && sp?.id === v.me;
  const k = Math.max(0, v.kicksLeft), kr = kicksIn(v.round);
  const playing = m && !m.spectator && m.alive;
  const card = (hl, title, body) => `<div class="card guide${hl ? ' hl' : ''}" data-k="g-${v.round}-${v.stage}-${v.speaker}-${v.vote?.isRevote ? 1 : 0}" data-in="up"><div class="gt">${title}</div>${body}</div>`;
  switch (v.stage) {
    case 'reveal': {
      if (!myTurn) {
        const pos = v.order.indexOf(v.me) - v.speaker;
        return card(false, `Говорит ${esc(sp?.name)}`, `${spCard(sp)}${playing && pos > 0 ? `<p class="small">Ваш ход ${pos === 1 ? '<b>следующий</b>' : `через ${pos}`}.</p>` : ''}
          <p class="small muted">Дальше: обсуждение${kr ? `, потом голосование — изгоняем ${nKick(kr)}` : ', в этом раунде никого не изгоняем'}.</p>`);
      }
      const first = v.round === 1 && !m.revealed.prof, need = turnQuota(v, m), done = v.turnReveals >= need, left = need - v.turnReveals;
      const hidden = done ? [] : CATS.filter(c => !m.revealed[c.key] && (!first || c.key === 'prof'));
      return card(true, '🎤 Ваш ход', `<ol class="steps"><li class="${done ? 'done' : ''}">Раскройте ${need === 1 ? '1 карту' : `${need} карты`}${first ? ' — первой <b>профессию</b>' : ''} <span class="prog" data-pulse="${v.turnReveals}">${Math.min(v.turnReveals, need)}/${need}</span></li></ol>
        <div class="chips">${hidden.map(c => `<button class="chip c-${c.key}" data-k="${c.key}" data-act="reveal" data-cat="${c.key}"><small>${c.name}</small>${esc(m.cards[c.key])}${hint(c.key, m.cards[c.key])}</button>`).join('') || `<span class="muted small">${done ? '✓ Готово' : 'Всё раскрыто'}</span>`}</div>
        <ol class="steps" start="2"><li>Расскажите, чем вы полезны в убежище.</li><li>Нажмите «Я закончил».</li></ol>
        <button class="btn" data-act="endTurn" ${done ? '' : 'disabled'}>${done ? 'Я закончил' : `Сначала раскройте ${left === 1 ? 'ещё 1 карту' : `ещё ${left} карты`}`}</button>`);
    }
    case 'justify':
      return myTurn ? card(true, '🎤 Ничья — ваше слово в оправдание', `<p class="small">Убедите остальных оставить вас. Потом будет переголосование.</p><button class="btn" data-act="endTurn">Я закончил</button>`)
        : card(false, `Ничья: оправдывается ${esc(sp?.name)}`, `${spCard(sp)}<p class="small">После оправданий — переголосование между: ${v.vote.candidates.map(id => esc(P(id).name)).join(', ')}.</p>`);
    case 'discuss':
      return card(false, '💬 Обсуждение', `<p class="small">${k ? `Решите, кого не брать: в этом раунде изгоняем <b>${nKick(k)}</b>. ${h ? 'Когда будете готовы — нажмите «Начать голосование».' : 'Ведущий запустит голосование.'}` : `В этом раунде никого не изгоняем. ${h ? 'Нажмите «Следующий раунд».' : 'Ведущий начнёт следующий раунд.'}`}</p>`);
    case 'vote':
      if (playing && m.flags.blocked) return card(false, '🗳 Голосование', '<p class="small">Вы лишены голоса в этом раунде.</p>');
      if (playing) return card(true, v.vote.myVote ? '🗳 Голос принят' : '🗳 Кого не берём?', `<p class="small muted">${m.flags.double ? 'Ваш голос считается за два. ' : ''}${v.vote.myVote ? 'Можно передумать, пока голосуют остальные.' : 'Нажмите на игрока. Голос можно поменять, пока голосуют остальные.'}</p>
        ${voteRows(v.vote.candidates.filter(id => id !== v.me), 'vote', v.vote.myVote)}`);
      return card(false, '🗳 Голосование', `<p class="small">Проголосовали: ${v.vote.voted.length}. Итог подведётся, когда проголосуют все.</p>`);
    case 'hostpick':
      return card(h, '⚖️ Снова ничья', `<p class="small">${h ? 'Решите сами, кого изгнать:' : 'Ведущий решает, кого изгнать.'}</p>
        ${h ? `${voteRows(v.vote.candidates, 'hostPick', null)}<button class="btn ghost" data-act="hostPick" data-id="">Никого не изгонять</button>` : ''}`);
    case 'roundEnd':
      return card(false, `Раунд ${v.round} завершён`, `<p class="small">${h ? 'Нажмите «Следующий раунд».' : 'Ведущий начнёт следующий раунд.'}</p>`);
  }
  return '';
}

// итог последнего голосования — полосками
function resultCard() {
  const v = view, r = v.lastResult;
  if (!r || !['discuss', 'roundEnd', 'justify', 'hostpick'].includes(v.stage)) return '';
  const rows = Object.entries(r.tally).sort((a, b) => b[1] - a[1]), max = Math.max(1, ...rows.map(x => x[1]));
  const votes = Object.entries(r.votes || {});
  return `<div class="card tally" data-in="up"><div class="gt">Последнее голосование</div>
    ${rows.map(([id, n]) => `<div class="trow">${ava(P(id)?.name, id, 'xs')}<span class="tn">${esc(P(id)?.name)}</span><span class="tb"><i style="width:${Math.round(n / max * 100)}%"></i></span><b>${n}</b></div>`).join('') || '<p class="small muted">Голосов не было</p>'}
    ${votes.length ? `<details><summary>Кто за кого</summary><div class="small">${votes.map(([a, b]) => `${esc(P(a)?.name)} → ${esc(P(b)?.name)}`).join('<br>')}</div></details>` : ''}</div>`;
}

// главные кнопки ведущего по ходу раунда
function hostFlow() {
  const v = view;
  if (!isHost() || v.phase !== 'game') return '';
  const main = [], aux = [];
  if (v.stage === 'discuss' || v.stage === 'roundEnd') {
    if (v.kicksLeft > 0) main.push(`<button class="btn go-vote" data-act="startVote">🗳 Начать голосование</button>`);
    if (v.kicksLeft <= 0 || v.stage === 'roundEnd') main.push(`<button class="btn go-ok" data-act="nextRound">${v.round >= v.totalRounds ? '🏁 Завершить игру' : '▶ Следующий раунд'}</button>`);
  }
  if (v.stage === 'vote') aux.push(`<button class="btn sm ghost" data-act="closeVote">Подвести итог сейчас</button>`);
  if (v.stage === 'reveal' || v.stage === 'justify') aux.push(`<button class="btn sm ghost" data-act="skipSpeaker">⏭ Передать ход</button>`);
  if (v.stage === 'reveal') aux.push(`<button class="btn sm ghost" data-act="toDiscuss">💬 К обсуждению</button>`);
  if (!main.length && !aux.length) return '';
  return `<div class="card host" data-k="hf-${v.stage}" data-in="up"><div class="hh">🎛 Ведущему</div>${main.join('')}${aux.length ? `<div class="aux">${aux.join('')}</div>` : ''}</div>`;
}

function gameScreen() {
  const v = view;
  if (v.phase !== 'final') narr = false;
  const tabs = [['me', 'Я'], ['players', 'Игроки'], ['bunker', 'Убежище'], ['log', 'Журнал']];
  if (isHost()) tabs.push(['host', 'Ведущий']);
  if (me().spectator && tab === 'me') tab = 'players';
  if (tab === 'host' && !isHost()) tab = homeTab();
  const side = wide.matches;
  if (side && tab === 'log') tab = homeTab();
  const home = homeTab(), need = needOf();
  const top = tab === home ? (v.phase === 'final' ? finalPanel() : guideCard() + resultCard() + hostFlow()) : tab === 'host' ? hostFlow() : '';
  const body = { me: meTab, players: playersTab, bunker: bunkerTab, log: logTab, host: hostTab }[tab]?.() ?? '';
  const lastT = v.log.length ? v.log[v.log.length - 1].t : 0;
  if (tab === 'log' || side) chatSeen = Math.max(chatSeen, lastT);
  const unread = v.log.filter(l => l.from && l.from !== v.me && l.t > chatSeen).length;
  const fi = { reveal: 0, justify: 2, discuss: 1, vote: 2, hostpick: 2, roundEnd: 3 }[v.stage] ?? -1;
  const flow = v.phase === 'game' ? `<div class="flow">${['Речи', 'Обсуждение', kicksIn(v.round) ? 'Голосование' : 'Без голосования'].map((x, i) => `<span class="${i < fi ? 'done' : i === fi ? 'on' : ''}${i === 2 && !kicksIn(v.round) ? ' skip' : ''}">${x}</span>`).join('')}</div>` : '';
  const kl = Math.max(0, v.kicksLeft);
  return `<div class="pin" data-in="down"><div class="pin-in">${stageLine()}${flow}
      <div class="pfoot">${roundPlan()}<div class="nums"><span><b data-pulse="${v.aliveCount}">${v.aliveCount}</b>в игре</span><span><b data-pulse="${v.capacity}">${v.capacity}</b>мест</span>
      ${v.phase === 'game' ? `<span class="${kl ? 'hot' : ''}"><b data-pulse="${kl}">${kl}</b>изгнать</span>` : ''}</div></div>
    </div>${need && tab !== home ? `<button class="nudge" data-tab="${home}" data-in="down"><span class="ni">${need.ico}</span><b>${need.t}</b><span class="go">Перейти</span></button>` : ''}</div>
    <main class="t-${tab}${tab === 'log' ? ' chat' : ''}" data-k="t-${tab}" data-in="up">${top}${body}</main>${narr && v.phase === 'final' && v.report ? narratorScreen() : ''}
    ${side ? `<aside class="side" data-k="side"><div class="side-h">${svg('log')}<b>Журнал</b></div>${logTab()}</aside>` : ''}
    <nav class="tabs">${tabs.filter(([k]) => !(k === 'me' && me().spectator) && !(k === 'log' && side)).map(([k, n]) => `<button class="${tab === k ? 'on' : ''}" data-tab="${k}">${svg(k)}<span>${n}</span>${k === 'log' && unread ? `<i class="badge" data-pulse="${unread}">${unread > 9 ? '9+' : unread}</i>` : ''}${k === home && need && tab !== home ? '<i class="badge dot" data-in="pop"></i>' : ''}</button>`).join('')}</nav>`;
}

function meTab() {
  const m = me(), v = view;
  const turn = m.alive && v.phase === 'game' && v.stage === 'reveal' && v.order[v.speaker] === v.me && v.turnReveals < turnQuota(v, m);
  const can = k => turn && (v.round !== 1 || m.revealed.prof || k === 'prof');
  const status = !m.alive ? '<div class="sys" data-in="pop">Вы изгнаны. Можно наблюдать и обсуждать.</div>' : '';
  const fl = [m.flags.immune && '🛡 защищены от голосов', m.flags.double && '✌️ двойной голос', m.flags.blocked && '🚫 без голоса'].filter(Boolean);
  const opened = CATS.filter(c => m.revealed[c.key]).length;
  return `${status}${fl.length ? `<div class="card small flags" data-in="pop">В этом раунде: ${fl.join(', ')}</div>` : ''}
    <div class="cap">Ваши карты <span class="cnum">открыто ${opened} из ${CATS.length}</span></div>
    <p class="muted small intro">Карты видите только вы. В свой ход раскрываете их — тогда их увидят все.</p>
    <ul class="cards group mycards">${CATS.map(c => `<li class="c-${c.key} ${m.revealed[c.key] ? 'open' : ''}" data-pulse="${m.revealed[c.key] ? 1 : 0}" data-fx="flip">
      <div class="cat">${c.name}</div><div class="val">${esc(m.cards[c.key])}${hint(c.key, m.cards[c.key])}</div>
      ${m.revealed[c.key] ? '<span class="tag ok">👁 открыта</span>' : (can(c.key) ? `<button class="btn sm" data-act="reveal" data-cat="${c.key}" data-in="pop">Раскрыть</button>` : '<span class="tag dim">🔒 скрыта</span>')}
    </li>`).join('')}</ul>
    <div class="cap">Спецусловия</div>
    <p class="muted small intro">Козыри на один раз. Остальные узнают о них, когда вы примените.</p>
    ${m.specials.map(s => `<div class="card special ${s.used ? 'used' : ''}" data-pulse="${s.used ? 1 : 0}"><b>⚡ ${esc(s.title)}</b><p>${esc(s.text)}</p>
      ${s.used ? '<span class="tag">использовано</span>' : s.onExile ? '<span class="tag">сработает при изгнании</span>' : (m.alive && view.phase === 'game' ? `<button class="btn sm" data-act="special" data-i="${s.i}">Использовать</button>` : '')}</div>`).join('')}`;
}

function playersTab() {
  const ps = players();
  const allOpen = ps.every(p => openPl.has(p.id));
  return `<div class="legend small"><span><span class="lk on"></span>раскрыто всем</span><span><span class="lk"></span>скрыто</span>
      <button class="link" data-act="plAll">${allOpen ? 'Свернуть всех' : 'Развернуть всех'}</button></div>
    <ul class="chats group plist">${ps.map(p => {
    const n = CATS.filter(c => p.revealed[c.key]).length, open = openPl.has(p.id);
    const prof = p.revealed.prof ? p.cards.prof : null;
    return `<li class="${p.alive ? '' : 'dead'} pli${open ? ' open' : ''}" data-k="${p.id}">${ava(p.name, p.id, p.alive && p.online ? 'live' : '')}<div class="ci">
    <div class="cn" data-act="plToggle" data-id="${p.id}"><b>${esc(p.name)}</b>${tags(p)}
      ${p.flags.immune ? '<span class="tag">🛡 защищён</span>' : ''}${p.flags.blocked ? '<span class="tag">🚫 без голоса</span>' : ''}
      ${view.vote && view.vote.voted.includes(p.id) ? '<span class="tick" data-in="pop">✓ голос</span>' : ''}<span class="chev r" aria-hidden="true"></span></div>
    <div class="cs ${p.alive && p.online ? 'on' : ''}" data-act="plToggle" data-id="${p.id}">${!p.alive ? '<span class="bad">изгнан</span> · ' : !p.online ? '<span class="muted">не в сети</span> · ' : ''}${prof ? esc(prof) + ' · ' : ''}открыто <span data-pulse="${n}">${n}</span> из ${CATS.length}</div>
    <div class="bar8">${CATS.map(c => `<i class="c-${c.key} ${p.revealed[c.key] ? 'on' : ''}" title="${c.name}"></i>`).join('')}</div>
    ${open ? `<div class="more" data-in="down"><ul class="cl">${CATS.map(c => `<li class="c-${c.key} ${p.revealed[c.key] ? 'on' : ''}" data-pulse="${p.revealed[c.key] ? 1 : 0}" data-fx="flip"><span class="k">${c.name}</span><span class="v">${p.revealed[c.key] ? esc(p.cards[c.key]) + hint(c.key, p.cards[c.key]) : p.cards[c.key] != null ? `${esc(p.cards[c.key])} <span class="muted">(видно только ${p.id === view.me ? 'вам' : 'ведущему'})</span>${hint(c.key, p.cards[c.key])}` : '<span class="muted">🔒 скрыто</span>'}</span></li>`).join('')}</ul>
      ${p.specials.filter(s => !s.hidden).map(s => `<div class="small ${s.used ? 'muted' : ''}">⚡ ${esc(s.title)}${s.used ? ' (использовано)' : ''}</div>`).join('')}
      ${isHost() && view.phase === 'game' ? (p.alive ? `<button class="btn sm warn" data-act="exile" data-id="${p.id}">Изгнать вручную</button>` : `<button class="btn sm ghost" data-act="revive" data-id="${p.id}">Вернуть в игру</button>`) : ''}</div>` : ''}
  </div></li>`; }).join('')}</ul>`;
}

function bunkerTab() {
  const v = view, c = v.catastrophe, b = v.bunker;
  return `<div class="card cat-card"><div class="muted small">☢️ Катастрофа</div><h3>${esc(c.title)}</h3><p>${esc(c.text)}</p>
      <div class="facts"><span><small>Провести в убежище</small><b>${esc(c.stay)}</b></span><span><small>Выжило</small><b>${esc(c.survivors)}</b></span></div></div>
    <div class="card"><div class="muted small">🏚 Убежище</div>${b.origin ? `<h3>${esc(b.origin.title)}</h3><p>${esc(b.origin.text)}</p>` : ''}
      <div class="facts"><span><small>Площадь</small><b>${b.area} м²</b></span><span><small>Еды</small><b>${b.months} мес.</b></span><span><small>Мест</small><b data-pulse="${v.capacity}">${v.capacity}</b></span></div>
      <ul class="list feats">${b.features.map((f, i) => `<li data-k="f${i}" data-in="pop"><span>${esc(f)}${hint('features', f)}</span></li>`).join('')}${Array.from({ length: b.total - b.features.length }, () => '<li class="muted locked">🔒 откроется в следующих раундах</li>').join('')}</ul></div>
    ${v.threat ? `<div class="card"><div class="muted small">⚠️ Испытание${v.phase === 'final' ? '' : ' (видно только ведущему)'}</div><p>${esc(v.threat.text)}</p></div>` : ''}
    <div class="card"><div class="muted small">📋 Как идёт раунд</div>
      <ol class="steps"><li>По очереди каждый раскрывает ${rulesOf(v) === 'quick' ? '2 карты' : 'карту (в 1-м раунде — 2)'} (в 1-м раунде первой — профессию) и рассказывает о себе. ${v.settings.timerOn !== false ? 'Время вышло — недостающие карты откроются случайно.' : 'Таймера нет — ход заканчивает сам игрок.'}</li>
      <li>Общее обсуждение.</li><li>Голосование: кого не берём. Ничья — оправдания и переголосование, снова ничья — решает ведущий.</li></ol>
      ${v.schedule ? `<p class="small">Изгоняем по раундам: ${v.schedule.map((k, i) => `${i + 1}-й — ${k}`).join(', ')}. Мест в убежище: ${v.capacity}.</p>` : ''}</div>`;
}

function logTab() {
  const byName = view.players.slice().sort((a, b) => b.name.length - a.name.length);
  const time = t => new Date(t).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' });
  const key = l => `${l.t}-${l.from || ''}-${l.text.length}`;
  return `<div class="feed">${view.log.map(l => {
    if (l.from) {
      const a = view.players.find(x => x.id === l.from) || { id: l.from, name: '?' }, mine = a.id === view.me;
      const big = /^\p{Extended_Pictographic}(️|‍\p{Extended_Pictographic})*$/u.test(l.text) ? ' emo' : '';
      return `<div class="msg ${mine ? 'out' : 'in'}" data-k="${key(l)}" data-in="${big ? 'pop' : mine ? 'right' : 'left'}">${mine ? '' : ava(a.name, a.id, 'sm')}<div class="bub${big}">${mine ? '' : `<div class="who" style="color:${colorOf(a.id)}">${esc(a.name)}</div>`}${esc(l.text)}<span class="tm">${time(l.t)}</span></div></div>`;
    }
    //реплики игроков («Имя раскрывает…», «Имя применяет…») — пузырями, остальное — системные сообщения
    const p = byName.find(x => l.text.startsWith(x.name + ' ') && /^(раскрывает|применяет) /.test(l.text.slice(x.name.length + 1)));
    if (!p) return `<div class="sys" data-k="${key(l)}" data-in="pop">${esc(l.text)} <span class="tm">${time(l.t)}</span></div>`;
    const mine = p.id === view.me, t = l.text.slice(p.name.length + 1);
    return `<div class="msg ${mine ? 'out' : 'in'}" data-k="${key(l)}" data-in="${mine ? 'right' : 'left'}">${mine ? '' : ava(p.name, p.id, 'sm')}<div class="bub">${mine ? '' : `<div class="who" style="color:${colorOf(p.id)}">${esc(p.name)}</div>`}${esc(t[0].toUpperCase() + t.slice(1))}<span class="tm">${time(l.t)}</span></div></div>`;
  }).join('') || '<div class="sys">Пока пусто</div>'}</div>
    <form class="composer" id="chatF" autocomplete="off"><div class="reacts">${REACTS.map(r => `<button type="button" data-act="react" data-v="${r}">${r}</button>`).join('')}</div>
      <div class="row"><input id="chatIn" maxlength="200" placeholder="Сообщение" value="${esc(chatDraft)}" enterkeyhint="send"><button class="btn send" aria-label="Отправить">➤</button></div></form>`;
}

function hostTab() {
  const v = view, g = v.phase === 'game', on = v.settings.timerOn !== false, flowHas = ['discuss', 'roundEnd'].includes(v.stage); // эти кнопки уже есть в «Ведущему»
  const step = (label, val, act) => `<div class="stepper"><span>${label}</span><button class="btn sm ghost" data-act="${act}" data-d="-1" aria-label="Меньше">−</button><b data-pulse="${val}">${val}</b><button class="btn sm ghost" data-act="${act}" data-d="1" aria-label="Больше">+</button></div>`;
  return `${g ? `<div class="cap">Раунд ${v.round} из ${v.totalRounds}</div><div class="group">
      ${step('Изгнать в этом раунде', kicksIn(v.round) ?? 0, 'schedule')}
      <div class="grid"><button class="btn ${on ? 'go-ok' : 'ghost'}" data-act="timerOn">⏱ Таймер: ${on ? 'вкл' : 'выкл'}</button>
      <button class="btn ghost" data-act="timer" data-s="${v.timerEnd ? 0 : 60}">${v.timerEnd ? '⏹ Стоп отсчёт' : '⏲ Отсчёт 1 мин'}</button>
      ${v.stage === 'vote' ? '<button class="btn ghost" data-act="restartVote">↺ Голосовать заново</button>' : flowHas ? '' : '<button class="btn ghost" data-act="startVote">🗳 Голосование</button>'}</div>
      ${flowHas ? '' : '<button class="btn ghost" data-act="nextRound">⏩ Следующий раунд</button>'}</div>` : ''}
    <div class="cap">Убежище</div><div class="group">${step('Мест в убежище', v.capacity, 'capacity')}
      ${g ? `<div class="grid"><button class="btn ghost" data-act="openFeature">🔓 Открыть карту</button><button class="btn ghost" data-act="rerollCatastrophe">🎲 Другая катастрофа</button></div>` : ''}</div>
    <div class="cap">Партия</div><div class="group">
      <button class="btn ghost" data-act="handoff">👑 Передать роль ведущего</button>
      <div class="grid">${g ? '<button class="btn warn" data-act="finish">🏁 Закончить игру</button>' : ''}<button class="btn warn" data-act="lobby">↩ В лобби</button></div>
      ${v.hostPlays ? '<p class="muted small">Вы играете, поэтому чужие скрытые карты вам не видны. Заменять их можно вслепую.</p>' : ''}</div>
    <div class="cap">Игроки</div>
    ${players().map(p => `<div class="card pl ${p.alive ? '' : 'dead'}${openAdmin === p.id ? ' open' : ''}" data-k="a-${p.id}">
      <div class="plh" data-act="toggleAdmin" data-id="${p.id}">${ava(p.name, p.id, 'sm')}<b>${esc(p.name)}</b> ${p.alive ? '' : '<span class="tag bad">изгнан</span>'} <span class="chev r" aria-hidden="true"></span></div>
      ${openAdmin === p.id ? `<div class="more" data-in="down"><ul class="cards">${CATS.map(c => `<li class="c-${c.key} ${p.revealed[c.key] ? 'open' : ''}"><div class="cat">${c.name}</div>
          <div class="val">${p.cards[c.key] != null ? esc(p.cards[c.key]) + hint(c.key, p.cards[c.key]) : '<span class="muted">скрыто</span>'}</div>
          <div class="btns"><button class="btn sm ghost" data-act="toggleReveal" data-id="${p.id}" data-cat="${c.key}">${p.revealed[c.key] ? 'Скрыть' : 'Раскрыть'}</button>
          <button class="btn sm ghost" data-act="reroll" data-id="${p.id}" data-cat="${c.key}">Новая</button>
          <button class="btn sm ghost" data-act="setCard" data-id="${p.id}" data-cat="${c.key}">Своя</button></div></li>`).join('')}</ul>
        <div class="grid">${p.alive ? `<button class="btn warn" data-act="exile" data-id="${p.id}">Изгнать</button>` : `<button class="btn ghost" data-act="revive" data-id="${p.id}">Вернуть</button>`}
          <button class="btn ghost" data-act="giveSpecial" data-id="${p.id}">Выдать спецусловие</button>
          ${p.id !== v.me ? `<button class="btn ghost" data-act="kick" data-id="${p.id}">Удалить из комнаты</button>` : ''}</div></div>` : ''}
    </div>`).join('')}`;
}

// ---------- обработчики ----------
document.addEventListener('input', e => { if (e.target.id === 'chatIn') chatDraft = e.target.value; });
// настройки лобби сохраняются сразу
const saveSettings = () => dispatch({ type: 'settings', settings: { speechSec: $('#sp').value, discussSec: $('#ds').value, revealOnExile: $('#roe').checked, timerOn: $('#tOn').checked }, hostPlays: $('#hp').checked });
document.addEventListener('change', e => {
  if (['tOn', 'sp', 'ds', 'roe', 'hp'].includes(e.target.id)) return saveSettings();
  if (e.target.id === 'tAs') { viewAs = e.target.value === st.hostId ? null : e.target.value; openAdmin = null; return broadcast(); }
  if (e.target.id === 'tAuto') { botsAuto = e.target.checked; return broadcast(); }
});
document.addEventListener('submit', e => {
  if (e.target.id === 'pmF') { e.preventDefault(); const v = $('#pmIn').value.trim(), fn = promptFn; closeModal(); if (v) fn?.(v); return; }
  if (e.target.id !== 'chatF') return;
  e.preventDefault();
  const text = chatDraft.trim();
  if (!text) return;
  chatDraft = ''; $('#chatIn').value = ''; logJump = true;
  dispatch({ type: 'chat', text });
});
document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab]');
  if (t) { tab = t.dataset.tab; logJump = tab === 'log'; window.scrollTo(0, 0); return render(); }
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const { act, id, cat } = b.dataset;
  const name = () => cleanName($('#name')?.value);
  switch (act) {
    case 'create': {
      if (!$('#name').value.trim()) return toast('Введите имя');
      const saved = store.getItem(HKEY);
      const go = () => { store.removeItem(HKEY); hostStart(name(), !$('#spect').checked); };
      return saved ? confirmModal('Старая комната будет закрыта. Продолжить?', 'Создать новую', go) : go();
    }
    case 'test': {
      const saved = store.getItem(HKEY);
      const go = () => { store.removeItem(HKEY); hostStart(name(), true, null, true); toast('Тестовый режим: сеть выключена, остальные — боты'); };
      return saved ? confirmModal('Старая комната будет закрыта. Продолжить?', 'Начать тест', go) : go();
    }
    case 'addBot': addBot(); return broadcast();
    case 'botStep': { const was = botsAuto; botsAuto = true; clearTimeout(botT); botAct(); botsAuto = was; return; }
    case 'join': {
      const code = normCode($('#code').value);
      if (!$('#name').value.trim()) return toast('Введите имя');
      if (code.length !== 4) return toast('Код — 4 буквы');
      if (session?.role === 'host') store.removeItem(HKEY);
      if (session?.code !== code) session = {};
      return clientStart(code, name());
    }
    case 'resume':
      if (session.role === 'host') { const s = JSON.parse(store.getItem(HKEY)); return hostStart(null, null, s); }
      return clientStart(session.code, session.name);
    case 'cancel': return leave(true);
    case 'takeover': return confirmModal('Продолжить игру с этого телефона? Вы станете ведущим, остальные переподключатся к вам.', 'Стать ведущим', () => { const s = rescue; if (!s) return toast('Нет копии игры'); takeOver(s, session.id); becomeHost(s); });
    case 'handoff': {
      const list = st.players.filter(p => p.id !== st.hostId && [...keyToPid.values()].includes(p.id));
      if (!list.length) return toast('Нет игроков в сети');
      return modal(`<p><b>Кому передать роль ведущего?</b><br><span class="small muted">Игра продолжится на его телефоне, вы останетесь игроком${st.hostPlays ? '' : ' (вы без карт — выйдете из партии)'}.</span></p>
        <ul class="chats pick">${list.map(p => `<li data-v="${p.id}">${ava(p.name, p.id, 'sm')}<div class="ci"><b>${esc(p.name)}</b></div></li>`).join('')}</ul>`, handoff);
    }
    case 'react': return dispatch({ type: 'chat', text: b.dataset.v });
    case 'narrOn': narr = true; narrAuto = true; narrKey = ''; return render();
    case 'narrOff': narr = false; return render();
    case 'narrAuto': narrAuto = !narrAuto; narrAt = Date.now(); return render();
    case 'share': return modal('<p><b>Поделиться итогом</b><br><span class="small muted">Летопись и вердикт — для чата компании</span></p><button class="btn" data-v="text">Текстом</button><button class="btn ghost" data-v="image">Картинкой</button>',
      x => x === 'image' ? shareImage().catch(() => toast('Не удалось сделать картинку')) : shareText());
    case 'theme': nextTheme(); return render();
    case 'pack': return dispatch({ type: 'settings', settings: { pack: b.dataset.v } });
    case 'rules': return dispatch({ type: 'settings', settings: { rules: b.dataset.v } });
    case 'tour': return showTour(0);
    case 'tourNext': return showTour(tourStep + 1);
    case 'tourSkip': return showTour(-1);
    case 'hideTip': hostTipHidden = true; sessionStorage.setItem('kovcheg-tip', '1'); return render();
    case 'menu': return modal(`<p>Комната ${esc(session.code)} · ${esc(statusText())}</p>
      <button class="btn ghost" data-v="sound">${soundOn ? '🔔 Звук и вибрация: вкл' : '🔕 Звук и вибрация: выкл'}</button>
      <button class="btn ghost" data-v="theme">🌓 Тема: ${THEME_NAME[theme]}</button>
      ${diagCard() || '<p class="small muted">Локальный режим</p>'}
      <p class="muted small">Версия ${VERSION}</p><button class="btn warn" data-v="leave">${session.role === 'host' ? 'Закрыть комнату' : 'Выйти из комнаты'}</button>`, v => {
      if (v === 'sound') { soundOn = !soundOn; localStorage.setItem(SOUND, soundOn ? '1' : '0'); if (soundOn) signal('turn'); return toast(soundOn ? 'Звук включён' : 'Звук выключен'); }
      if (v === 'theme') { nextTheme(); return toast(`Тема: ${THEME_NAME[theme]}`); }
      if (v === 'leave') confirmModal(session.role === 'host' ? 'Закрыть комнату? Игра закончится у всех.' : 'Выйти из комнаты?', session.role === 'host' ? 'Закрыть' : 'Выйти', () => leave(true), true);
    });
    case 'invite': {
      const link = b.dataset.link;
      if (navigator.share) navigator.share({ title: 'Ковчег', text: `Заходи в убежище! Код ${view.code}`, url: link }).catch(() => { });
      else navigator.clipboard?.writeText(link).then(() => toast('Ссылка скопирована'), () => toast(link));
      return;
    }
    case 'rename': return promptModal('Ваше имя в игре', me().name, n => dispatch({ type: 'rename', name: n }));
    case 'start': saveSettings(); tab = 'me'; return dispatch({ type: 'start' });
    case 'kick': return confirmModal(`Удалить ${esc(P(id).name)} из комнаты?`, 'Удалить', () => dispatch({ type: 'kick', target: id }), true);
    case 'reveal': return confirmModal(`Раскрыть всем «${CAT_NAME[cat]}»: <b>${esc(me().cards[cat])}</b>?`, 'Раскрыть', () => dispatch({ type: 'reveal', cat }));
    case 'endTurn': return dispatch({ type: 'endTurn' });
    case 'vote': return dispatch({ type: 'vote', target: id });
    case 'special': {
      const s = me().specials.find(x => x.i === +b.dataset.i);
      const use = target => dispatch({ type: 'special', idx: s.i, target });
      if (s.target === 'player' || s.target === 'dead') {
        const list = players().filter(p => s.target === 'dead' ? !p.alive : (p.alive && (s.self || p.id !== view.me)));
        if (!list.length) return toast('Нет подходящих игроков');
        return modal(`<p><b>${esc(s.title)}</b><br>${esc(s.text)}</p><div class="grid">${list.map(p => `<button class="btn ghost" data-v="${p.id}">${esc(p.name)}</button>`).join('')}</div>`, use);
      }
      return confirmModal(`<b>${esc(s.title)}</b><br>${esc(s.text)}`, 'Применить', () => use(null));
    }
    case 'plToggle': openPl.has(id) ? openPl.delete(id) : openPl.add(id); return render();
    case 'plAll': { const ps = players(); const all = ps.every(p => openPl.has(p.id)); ps.forEach(p => all ? openPl.delete(p.id) : openPl.add(p.id)); return render(); }
    case 'toggleAdmin': openAdmin = openAdmin === id ? null : id; return render();
    case 'setCard': return promptModal(`${CAT_NAME[cat]} для ${esc(P(id).name)}`, '', t => dispatch({ type: 'setCard', target: id, cat, text: t }), 200);
    case 'reroll': case 'toggleReveal': return dispatch({ type: act, target: id, cat });
    case 'exile': return confirmModal(`Изгнать ${esc(P(id).name)}?`, 'Изгнать', () => dispatch({ type: 'exile', target: id }), true);
    case 'revive': case 'giveSpecial': return dispatch({ type: act, target: id });
    case 'hostPick': return dispatch({ type: 'hostPick', target: id || null });
    case 'timer': return dispatch({ type: 'timer', sec: +b.dataset.s });
    case 'timerOn': return dispatch({ type: 'settings', settings: { timerOn: view.settings.timerOn === false } });
    case 'schedule': case 'capacity': return dispatch({ type: act, delta: +b.dataset.d });
    case 'finish': return confirmModal('Закончить игру сейчас?', 'Закончить', () => dispatch({ type: 'finish' }), true);
    case 'lobby': return confirmModal('Вернуть всех в лобби? Текущая партия будет сброшена.', 'В лобби', () => { tab = 'me'; dispatch({ type: 'lobby' }); }, true);
    default: return dispatch({ type: act });
  }
});

// ---------- запуск ----------
if ('serviceWorker' in navigator && !qs.has('local') && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
// ---------- обучение ----------
const TOUR_KEY = 'kovcheg-tour';
const TOUR = [
  ['☢️', 'Катастрофа уже случилась', 'Есть убежище, но мест в нём — на половину игроков. За несколько раундов вы решаете, кто туда попадёт.'],
  ['🃏', 'У вас 8 скрытых карт', 'Профессия, здоровье, хобби, багаж и другие. В свой ход раскрывайте карты (в 1-м раунде первой — профессию) и убедите всех, что без вас не выжить. Ещё есть 2 спецусловия — козыри на один раз.'],
  ['🗳️', 'Обсуждение и голосование', 'После речей — общее обсуждение и голосование: кого не берём. Сколько изгоняем в раунде, видно в строке сверху. Карточка «что делать сейчас» всегда подскажет следующий шаг.'],
  ['📱', 'Как собрать игру', 'Один создаёт комнату, остальные входят по коду, ссылке или QR-коду. Игра хранится на телефоне ведущего — ему нельзя сворачивать её до конца партии.'],
];
let tourStep = -1;
function showTour(i) {
  tourStep = i;
  let el = $('#tour');
  if (i < 0 || i >= TOUR.length) {
    localStorage.setItem(TOUR_KEY, '1');
    if (!el || calm.matches) return el?.remove();
    return el.animate([{ opacity: 1 }, { opacity: 0, transform: 'scale(1.03)' }], { duration: 260, easing: 'ease-in', fill: 'forwards' }).finished.then(() => el.remove(), () => { });
  }
  const fresh = !el;
  if (fresh) { el = document.createElement('div'); el.id = 'tour'; document.body.append(el); }
  const [ic, t, x] = TOUR[i];
  morph(el, `<div class="tour"><div class="tslide" data-k="s${i}" data-in="${fresh ? '' : 'right'}"><div class="tico">${ic}</div><h2>${t}</h2><p>${x}</p></div>
    <div class="tdots">${TOUR.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
    <button class="btn" data-act="tourNext">${i === TOUR.length - 1 ? 'Понятно, играем' : 'Далее'}</button>
    <button class="link${i < TOUR.length - 1 ? '' : ' gone'}" data-act="tourSkip">Пропустить</button></div>`);
  if (fresh) fx(el, 'fade', 0, 300);
}

(function boot() {
  const room = normCode(qs.get('room'));
  if (room && session?.code === room && session.role === 'client' && session.name) return clientStart(room, session.name);
  render();
  if (!localStorage.getItem(TOUR_KEY)) showTour(0);
})();
