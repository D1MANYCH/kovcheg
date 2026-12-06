import { CATS, CAT_NAME } from './data.js';
import { createState, addPlayer, handle, viewFor, cleanName, MAX_PLAYERS, MIN_PLAYERS } from './game.js';
import { HostNet, ClientNet } from './net.js';

const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const SKEY = 'kovcheg-session';
const HKEY = 'kovcheg-host-state';
const VERSION = '3';
const qs = new URLSearchParams(location.search);
const store = qs.has('local') ? sessionStorage : localStorage; // ?local — тест во вкладках одного браузера

let session = JSON.parse(store.getItem(SKEY) || 'null');
let net = null, st = null, view = null, status = 'offline', offset = 0;
let tab = 'me';
let openAdmin = null;
const keyToPid = new Map();

// ---------- хост ----------
function genCode() { const a = 'АБВГДЕЖИКЛМНПРСТУФХЦЧШЭЮЯ'; return Array.from({ length: 4 }, () => a[Math.floor(Math.random() * a.length)]).join(''); }
const online = () => Object.fromEntries([...keyToPid.values()].map(id => [id, true]));

function hostStart(name, hostPlays, restore) {
  if (restore) st = restore;
  else {
    const code = genCode();
    st = createState(code, 'h' + Math.random().toString(36).slice(2, 8), name, hostPlays);
  }
  const me = st.players.find(p => p.id === st.hostId);
  session = { role: 'host', code: st.code, id: me.id, name: me.name };
  saveSession();
  net = new HostNet(st.code, {
    onMessage: onHostMessage,
    onClose: key => { keyToPid.delete(key); broadcast(); },
    onStatus: s => { status = s; render(); },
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

function broadcast() {
  store.setItem(HKEY, JSON.stringify(st));
  const on = online();
  for (const [key, pid] of keyToPid) {
    if (!st.players.some(p => p.id === pid)) { net.send(key, { t: 'fatal', msg: 'Вас удалили из комнаты' }); keyToPid.delete(key); continue; }
    net.send(key, { t: 'state', view: viewFor(st, pid, on) });
  }
  view = viewFor(st, st.hostId, on);
  offset = 0;
  render();
}

// ---------- клиент ----------
function clientStart(code, name) {
  session = { ...(session && session.code === code && session.role === 'client' ? session : {}), role: 'client', code, name };
  saveSession();
  net = new ClientNet(code, {
    onMessage: msg => {
      if (msg.t === 'welcome') { session.id = msg.id; session.secret = msg.secret; saveSession(); }
      else if (msg.t === 'state') {
        const prev = view;
        view = msg.view; offset = msg.view.now - Date.now();
        notify(prev, view);
        render();
      } else if (msg.t === 'error') toast(msg.msg);
      else if (msg.t === 'fatal') { toast(msg.msg); leave(true); }
    },
    onStatus: s => { status = s; render(); },
  });
  net.onConnected = () => net.send({ t: 'hello', name: session.name, id: session.id, secret: session.secret });
  render();
}

function dispatch(a) {
  if (session.role === 'host') {
    try { handle(st, st.hostId, a); } catch (e) { toast(e.user ? e.message : 'Ошибка'); if (!e.user) console.error(e); }
    broadcast();
  } else net.send({ t: 'act', a });
}

function saveSession() { store.setItem(SKEY, JSON.stringify(session)); }
function leave(keepName) {
  const name = session?.name;
  net?.destroy(); net = null; view = null; st = null; keyToPid.clear();
  if (session?.role === 'host') store.removeItem(HKEY);
  session = keepName ? { name } : { name };
  saveSession();
  history.replaceState(null, '', location.pathname + (qs.has('local') ? '?local' : ''));
  render();
}

// ---------- уведомления ----------
function notify(prev, v) {
  if (!prev) return;
  const myTurnNow = v.stage === 'reveal' && v.order[v.speaker] === v.me;
  const myTurnBefore = prev.stage === 'reveal' && prev.order[prev.speaker] === prev.me && prev.speaker === v.speaker && prev.round === v.round;
  if ((myTurnNow && !myTurnBefore) || (v.stage === 'vote' && prev.stage !== 'vote')) navigator.vibrate?.(200);
}

let wakeLock = null;
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && net) keepAwake(); });

// ---------- UI-утилиты ----------
let toastT;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2800);
}
function modal(html, onClick) {
  const m = $('#modal');
  m.innerHTML = `<div class="sheet">${html}<button class="btn ghost" data-close>Отмена</button></div>`;
  m.classList.add('show');
  m.onclick = e => {
    const b = e.target.closest('[data-v],[data-close]');
    if (e.target === m || (b && b.hasAttribute('data-close'))) return closeModal();
    if (b) { closeModal(); onClick(b.dataset.v); }
  };
}
function closeModal() { $('#modal').classList.remove('show'); $('#modal').innerHTML = ''; }
function confirmModal(text, yes, fn) { modal(`<p>${text}</p><button class="btn" data-v="1">${yes}</button>`, fn); }

const P = id => view.players.find(p => p.id === id);
const me = () => P(view.me);
const isHost = () => view && view.me === view.hostId;
const players = () => view.players.filter(p => !p.spectator);

function timerTxt() {
  if (!view?.timerEnd) return '';
  const s = Math.max(0, Math.round((view.timerEnd - (Date.now() + offset)) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}
setInterval(() => { const t = $('#timer'); if (t) { t.textContent = timerTxt(); t.classList.toggle('over', timerTxt() === '0:00'); } }, 500);

// ---------- экраны ----------
function render() {
  const root = $('#app');
  const scroll = window.scrollY;
  if (!net) root.innerHTML = homeScreen();
  else if (!view) root.innerHTML = `${header()}<div class="center muted">${statusText()}…</div>`;
  else if (view.phase === 'lobby') root.innerHTML = header() + lobbyScreen();
  else root.innerHTML = header() + gameScreen();
  window.scrollTo(0, scroll);
}

function statusText() {
  return { online: 'В сети', connected: 'Подключено', connecting: 'Подключение', reconnecting: 'Переподключение', nohost: 'Комната не найдена — ведущий не в сети', taken: 'Код занят, создайте новую комнату', offline: 'Нет связи' }[status] || status;
}

function header() {
  const ok = status === 'online' || status === 'connected';
  return `<header><b class="logo">КОВЧЕГ</b><span class="code">${esc(session.code)}</span>
    <span class="dot ${ok ? 'ok' : 'bad'}" title="${esc(statusText())}"></span>
    <button class="icon" data-act="menu">⋯</button></header>
    ${ok ? '' : `<div class="banner">${esc(statusText())}</div>`}`;
}

function homeScreen() {
  const saved = session?.code;
  const room = (qs.get('room') || '').toUpperCase();
  const canResume = saved && (session.role === 'client' || store.getItem(HKEY));
  return `<div class="home">
    <h1 class="logo big">КОВЧЕГ</h1>
    <p class="muted">Катастрофа уже случилась. Мест в убежище — на половину из вас.</p>
    <label>Ваше имя<input id="name" maxlength="20" value="${esc(session?.name || '')}" placeholder="Имя"></label>
    ${canResume ? `<button class="btn" data-act="resume">Вернуться в комнату ${esc(saved)}</button>` : ''}
    <div class="card">
      <label>Код комнаты<input id="code" maxlength="4" value="${esc(room)}" placeholder="АБВГ" autocapitalize="characters"></label>
      <button class="btn" data-act="join">Войти</button>
    </div>
    <div class="card">
      <label class="row"><input type="checkbox" id="spect"> Я только веду игру, без своих карт</label>
      <button class="btn ghost" data-act="create">Создать комнату</button>
    </div>
    <details class="muted small"><summary>Как играть</summary>
      <p>Один создаёт комнату, остальные вводят код или открывают ссылку. Телефон создателя хранит игру: не закрывайте на нём вкладку, пока идёт партия.</p>
      <p>Каждый получает 8 характеристик и 2 спецусловия. В каждом раунде игроки по очереди раскрывают по одной карте (в первом — профессию) и убеждают остальных, что пригодятся в убежище. Потом голосование: кто не попадает. За 5 раундов в бункере должна остаться половина.</p>
    </details>
    <p class="muted small center">Версия ${VERSION}</p>
  </div>`;
}

function lobbyScreen() {
  const ps = view.players;
  const link = `${location.origin}${location.pathname}?room=${encodeURIComponent(view.code)}${qs.has('local') ? '&local' : ''}`;
  const n = players().length;
  return `<main>
    <div class="card center">
      <div class="muted">Код комнаты</div><div class="bigcode">${esc(view.code)}</div>
      <button class="btn ghost" data-act="share" data-link="${esc(link)}">Пригласить</button>
    </div>
    <h3>Игроки (${n})</h3>
    <ul class="list">${ps.map(p => `<li>${esc(p.name)} ${p.isHost ? '<span class="tag">ведущий</span>' : ''} ${p.spectator ? '<span class="tag">без карт</span>' : ''}
      ${!p.online ? '<span class="tag dim">не в сети</span>' : ''} ${p.id === view.me ? '<span class="tag you">вы</span>' : ''}
      ${isHost() && !p.isHost ? `<button class="x" data-act="kick" data-id="${p.id}">✕</button>` : ''}</li>`).join('')}</ul>
    <button class="btn ghost" data-act="rename">Сменить имя</button>
    ${isHost() ? `<div class="card">
      <h3>Настройки</h3>
      <label class="row">Время речи, сек <input type="number" id="sp" value="${view.settings.speechSec}" min="0" max="600"></label>
      <label class="row">Время обсуждения, сек <input type="number" id="ds" value="${view.settings.discussSec}" min="0" max="600"></label>
      <label class="row"><input type="checkbox" id="roe" ${view.settings.revealOnExile ? 'checked' : ''}> Раскрывать карты изгнанного</label>
      <label class="row"><input type="checkbox" id="hp" ${view.hostPlays ? 'checked' : ''}> Ведущий тоже играет</label>
      <button class="btn ghost" data-act="saveSettings">Сохранить</button>
      <button class="btn" data-act="start" ${n < MIN_PLAYERS ? 'disabled' : ''}>Начать игру</button>
      <p class="muted small">Рекомендуется 4–16 игроков.</p>
    </div>` : `<p class="muted center">Ждём, пока ведущий начнёт игру…</p>`}
  </main>`;
}

function stageLine() {
  const v = view;
  if (v.phase === 'final') return `<div class="stage final">Игра окончена</div>`;
  const sp = v.order[v.speaker] && P(v.order[v.speaker]);
  const t = v.timerEnd ? ` <span id="timer">${timerTxt()}</span>` : '';
  switch (v.stage) {
    case 'reveal': return `<div class="stage">Говорит: <b>${esc(sp?.name)}</b>${sp?.id === v.me ? ' (вы)' : ''}${t}</div>`;
    case 'justify': return `<div class="stage warn">Оправдывается: <b>${esc(sp?.name)}</b>${t}</div>`;
    case 'discuss': return `<div class="stage">Общее обсуждение${t}</div>`;
    case 'vote': return `<div class="stage warn">${v.vote.isRevote ? 'Переголосование' : 'Голосование'}: ${v.vote.voted.length} проголосовали</div>`;
    case 'hostpick': return `<div class="stage warn">Ничья — решает ведущий</div>`;
    case 'roundEnd': return `<div class="stage">Раунд ${v.round} завершён</div>`;
  }
  return '';
}

function actionPanel() {
  const v = view, m = me(), h = isHost();
  const out = [];
  if (v.phase === 'final') {
    const surv = players().filter(p => p.alive);
    out.push(`<div class="card final"><h3>В убежище попали</h3><ul class="list">${surv.map(p => `<li>${esc(p.name)} — ${esc(p.cards.prof || '')}</li>`).join('')}</ul>
      ${v.threat ? `<p><b>Испытание в убежище:</b> ${esc(v.threat)}</p><p class="muted small">Обсудите, справится ли эта команда.</p>` : ''}
      ${h ? '<button class="btn" data-act="lobby">Новая партия</button>' : ''}</div>`);
    return out.join('');
  }
  const myTurn = (v.stage === 'reveal' || v.stage === 'justify') && v.order[v.speaker] === v.me;
  if (myTurn && v.stage === 'reveal') out.push(`<div class="card hl">Ваш ход: раскройте ${v.round === 1 && !m.revealed.prof ? '<b>профессию</b>' : 'карту'} на вкладке «Я» и расскажите о себе.
    <button class="btn" data-act="endTurn" ${v.turnRevealed ? '' : 'disabled'}>Я закончил</button></div>`);
  if (myTurn && v.stage === 'justify') out.push(`<div class="card hl">Ваше слово в оправдание.<button class="btn" data-act="endTurn">Я закончил</button></div>`);
  if (v.stage === 'vote' && m?.alive && !m.spectator) {
    if (m.flags.blocked) out.push(`<div class="card">Вы лишены голоса в этом раунде.</div>`);
    else out.push(`<div class="card hl"><h3>Кого не берём в убежище?</h3>${m.flags.double ? '<p class="small">Ваш голос считается за два.</p>' : ''}
      <div class="grid">${v.vote.candidates.filter(id => id !== v.me).map(id => `<button class="btn ${v.vote.myVote === id ? '' : 'ghost'}" data-act="vote" data-id="${id}">${esc(P(id).name)}${v.vote.voted.length && v.vote.votes ? ` (${Object.values(v.vote.votes).filter(x => x === id).length})` : ''}</button>`).join('')}</div>
      <p class="muted small">Голос можно менять, пока голосуют остальные.</p></div>`);
  }
  if (v.lastResult && ['discuss', 'roundEnd', 'justify', 'hostpick'].includes(v.stage)) {
    const r = v.lastResult;
    out.push(`<div class="card small"><b>Последнее голосование:</b> ${Object.entries(r.tally).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${esc(P(id)?.name)} — ${n}`).join(', ') || 'нет голосов'}
      <details><summary>Кто за кого</summary>${Object.entries(r.votes).map(([a, b]) => `${esc(P(a)?.name)} → ${esc(P(b)?.name)}`).join('<br>')}</details></div>`);
  }
  if (h) {
    const b = [];
    if (v.stage === 'reveal' || v.stage === 'justify') b.push(`<button class="btn ghost" data-act="skipSpeaker">Следующий игрок</button>`);
    if (v.stage === 'reveal') b.push(`<button class="btn ghost" data-act="toDiscuss">К обсуждению</button>`);
    if (v.stage === 'discuss' || v.stage === 'roundEnd') {
      if (v.kicksLeft > 0) b.push(`<button class="btn" data-act="startVote">Начать голосование</button>`);
      if (v.kicksLeft <= 0 || v.stage === 'roundEnd') b.push(`<button class="btn" data-act="nextRound">${v.round >= v.totalRounds ? 'Завершить' : 'Следующий раунд'}</button>`);
    }
    if (v.stage === 'vote') b.push(`<button class="btn ghost" data-act="closeVote">Подвести итог сейчас</button>`);
    if (v.stage === 'hostpick') b.push(`<div class="grid">${v.vote.candidates.map(id => `<button class="btn warn" data-act="hostPick" data-id="${id}">Изгнать ${esc(P(id).name)}</button>`).join('')}<button class="btn ghost" data-act="hostPick" data-id="">Никого</button></div>`);
    if (b.length) out.push(`<div class="card host"><div class="muted small">Ведущий</div>${b.join('')}</div>`);
  }
  return out.join('');
}

function gameScreen() {
  const v = view;
  const tabs = [['me', 'Я'], ['players', 'Игроки'], ['bunker', 'Убежище'], ['log', 'Журнал']];
  if (isHost()) tabs.push(['host', 'Ведущий']);
  if (me().spectator && tab === 'me') tab = 'players';
  const body = { me: meTab, players: playersTab, bunker: bunkerTab, log: logTab, host: hostTab }[tab]?.() ?? '';
  return `<div class="status">
      <span>Раунд ${v.round}/${v.totalRounds}</span><span>Мест: ${v.capacity}</span><span>В игре: ${v.aliveCount}</span>
      ${v.phase === 'game' ? `<span>Изгнать: ${Math.max(0, v.kicksLeft)}</span>` : ''}
    </div>
    ${stageLine()}
    <main>${actionPanel()}${body}</main>
    <nav>${tabs.filter(([k]) => !(k === 'me' && me().spectator)).map(([k, n]) => `<button class="${tab === k ? 'on' : ''}" data-tab="${k}">${n}</button>`).join('')}</nav>`;
}

function meTab() {
  const m = me();
  const status = !m.alive ? '<div class="card dim">Вы изгнаны. Можно наблюдать и обсуждать.</div>' : '';
  const fl = [m.flags.immune && 'защищены от голосов', m.flags.double && 'двойной голос', m.flags.blocked && 'без голоса'].filter(Boolean);
  return `${status}${fl.length ? `<div class="card small">В этом раунде: ${fl.join(', ')}</div>` : ''}
    <h3>Ваши карты</h3>
    <ul class="cards">${CATS.map(c => `<li class="${m.revealed[c.key] ? 'open' : ''}">
      <div class="cat">${c.name}</div><div class="val">${esc(m.cards[c.key])}</div>
      ${m.revealed[c.key] ? '<span class="tag">раскрыто</span>' : (m.alive && view.phase === 'game' ? `<button class="btn sm" data-act="reveal" data-cat="${c.key}">Раскрыть</button>` : '<span class="tag dim">скрыто</span>')}
    </li>`).join('')}</ul>
    <h3>Спецусловия</h3>
    ${m.specials.map(s => `<div class="card special ${s.used ? 'used' : ''}"><b>${esc(s.title)}</b><p>${esc(s.text)}</p>
      ${s.used ? '<span class="tag">использовано</span>' : (m.alive && view.phase === 'game' ? `<button class="btn sm" data-act="special" data-i="${s.i}">Использовать</button>` : '')}</div>`).join('')}`;
}

function playersTab() {
  return players().map(p => `<div class="card pl ${p.alive ? '' : 'dead'}">
    <div class="plh"><b>${esc(p.name)}</b>${p.id === view.me ? ' <span class="tag you">вы</span>' : ''}
      ${!p.alive ? '<span class="tag bad">изгнан</span>' : ''}${!p.online ? '<span class="tag dim">не в сети</span>' : ''}
      ${p.flags.immune ? '<span class="tag">защищён</span>' : ''}${p.flags.blocked ? '<span class="tag">без голоса</span>' : ''}
      ${view.vote && view.vote.voted.includes(p.id) ? '<span class="tag">✓ голос</span>' : ''}</div>
    <dl>${CATS.map(c => p.cards[c.key] != null ? `<dt>${c.name}${p.revealed[c.key] ? '' : ' 🔒'}</dt><dd>${esc(p.cards[c.key])}</dd>` : '').join('') || '<dd class="muted">Пока ничего не раскрыто</dd>'}</dl>
    ${p.specials.filter(s => !s.hidden).map(s => `<div class="small ${s.used ? 'muted' : ''}">⚡ ${esc(s.title)}${s.used ? ' (использовано)' : ''}</div>`).join('')}
  </div>`).join('');
}

function bunkerTab() {
  const v = view, c = v.catastrophe, b = v.bunker;
  return `<div class="card"><div class="muted small">Катастрофа</div><h3>${esc(c.title)}</h3><p>${esc(c.text)}</p>
      <p class="small">Провести в убежище: <b>${esc(c.stay)}</b><br>Выжило: <b>${esc(c.survivors)}</b></p></div>
    <div class="card"><div class="muted small">Убежище</div>
      <p>Площадь: <b>${b.area} м²</b> · Еды на <b>${b.months} мес.</b> · Мест: <b>${v.capacity}</b></p>
      <ul class="list">${b.features.map(f => `<li>${esc(f)}</li>`).join('')}${Array.from({ length: b.total - b.features.length }, () => '<li class="muted">🔒 откроется в следующих раундах</li>').join('')}</ul></div>
    ${v.threat ? `<div class="card"><div class="muted small">Испытание${v.phase === 'final' ? '' : ' (видно только ведущему)'}</div><p>${esc(v.threat)}</p></div>` : ''}`;
}

function logTab() {
  return `<ul class="log">${view.log.slice().reverse().map(l => `<li><span class="muted">${new Date(l.t).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}</span> ${esc(l.text)}</li>`).join('')}</ul>`;
}

function hostTab() {
  const v = view;
  const g = v.phase === 'game';
  return `<div class="card host"><h3>Ход игры</h3><div class="grid">
      ${g ? `<button class="btn ghost" data-act="timer" data-s="60">Таймер 1 мин</button>
      <button class="btn ghost" data-act="timer" data-s="0">Убрать таймер</button>
      <button class="btn ghost" data-act="startVote">Голосование</button>
      <button class="btn ghost" data-act="restartVote">Голосовать заново</button>
      <button class="btn ghost" data-act="openFeature">Открыть карту убежища</button>
      <button class="btn ghost" data-act="rerollCatastrophe">Другая катастрофа</button>
      <button class="btn ghost" data-act="schedule" data-d="1">Изгнать +1 в раунде</button>
      <button class="btn ghost" data-act="schedule" data-d="-1">Изгнать −1 в раунде</button>
      <button class="btn ghost" data-act="nextRound">Следующий раунд</button>` : ''}
      <button class="btn ghost" data-act="capacity" data-d="1">Мест +1</button>
      <button class="btn ghost" data-act="capacity" data-d="-1">Мест −1</button>
      ${g ? '<button class="btn warn" data-act="finish">Закончить игру</button>' : ''}
      <button class="btn warn" data-act="lobby">В лобби (новая партия)</button>
    </div>
    ${v.hostPlays ? '<p class="muted small">Вы играете, поэтому чужие скрытые карты вам не видны. Заменять их можно вслепую.</p>' : ''}</div>
    ${players().map(p => `<div class="card pl ${p.alive ? '' : 'dead'}">
      <div class="plh" data-act="toggleAdmin" data-id="${p.id}"><b>${esc(p.name)}</b> ${p.alive ? '' : '<span class="tag bad">изгнан</span>'} <span class="muted">${openAdmin === p.id ? '▲' : '▼'}</span></div>
      ${openAdmin === p.id ? `<ul class="cards">${CATS.map(c => `<li class="${p.revealed[c.key] ? 'open' : ''}"><div class="cat">${c.name}</div>
          <div class="val">${p.cards[c.key] != null ? esc(p.cards[c.key]) : '<span class="muted">скрыто</span>'}</div>
          <div class="btns"><button class="btn sm ghost" data-act="toggleReveal" data-id="${p.id}" data-cat="${c.key}">${p.revealed[c.key] ? 'Скрыть' : 'Раскрыть'}</button>
          <button class="btn sm ghost" data-act="reroll" data-id="${p.id}" data-cat="${c.key}">Новая</button>
          <button class="btn sm ghost" data-act="setCard" data-id="${p.id}" data-cat="${c.key}">Своя</button></div></li>`).join('')}</ul>
        <div class="grid">${p.alive ? `<button class="btn warn" data-act="exile" data-id="${p.id}">Изгнать</button>` : `<button class="btn ghost" data-act="revive" data-id="${p.id}">Вернуть</button>`}
          <button class="btn ghost" data-act="giveSpecial" data-id="${p.id}">Выдать спецусловие</button>
          ${p.id !== v.me ? `<button class="btn ghost" data-act="kick" data-id="${p.id}">Удалить из комнаты</button>` : ''}</div>` : ''}
    </div>`).join('')}`;
}

// ---------- обработчики ----------
document.addEventListener('click', e => {
  const t = e.target.closest('[data-tab]');
  if (t) { tab = t.dataset.tab; window.scrollTo(0, 0); return render(); }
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
    case 'join': {
      const code = ($('#code').value || '').trim().toUpperCase();
      if (!$('#name').value.trim()) return toast('Введите имя');
      if (code.length !== 4) return toast('Код — 4 буквы');
      if (session?.role === 'host') store.removeItem(HKEY);
      if (session?.code !== code) session = {};
      return clientStart(code, name());
    }
    case 'resume':
      if (session.role === 'host') { const s = JSON.parse(store.getItem(HKEY)); return hostStart(null, null, s); }
      return clientStart(session.code, session.name);
    case 'menu': return modal(`<p>Комната ${esc(session.code)} · ${esc(statusText())}</p>
      <p class="small">Серверы связи: ${(net.brokers?.() || []).map(b => `${esc(b.name)} ${b.ok ? '✅' : '❌'}`).join(' · ') || 'локальный режим'}</p>
      <p class="muted small">Версия ${VERSION}</p><button class="btn warn" data-v="leave">${session.role === 'host' ? 'Закрыть комнату' : 'Выйти из комнаты'}</button>`, v => v === 'leave' && confirmModal('Точно выйти?', 'Выйти', () => leave(true)));
    case 'share': {
      const link = b.dataset.link;
      if (navigator.share) navigator.share({ title: 'Ковчег', text: `Заходи в убежище! Код ${view.code}`, url: link }).catch(() => { });
      else navigator.clipboard?.writeText(link).then(() => toast('Ссылка скопирована'), () => toast(link));
      return;
    }
    case 'rename': { const n = prompt('Новое имя', me().name); if (n) dispatch({ type: 'rename', name: n }); return; }
    case 'saveSettings': dispatch({ type: 'settings', settings: { speechSec: $('#sp').value, discussSec: $('#ds').value, revealOnExile: $('#roe').checked }, hostPlays: $('#hp').checked }); return toast('Сохранено');
    case 'start': dispatch({ type: 'settings', settings: { speechSec: $('#sp').value, discussSec: $('#ds').value, revealOnExile: $('#roe').checked }, hostPlays: $('#hp').checked }); tab = 'me'; return dispatch({ type: 'start' });
    case 'kick': return confirmModal(`Удалить ${esc(P(id).name)} из комнаты?`, 'Удалить', () => dispatch({ type: 'kick', target: id }));
    case 'reveal': return confirmModal(`Раскрыть «${CAT_NAME[cat]}» всем?`, 'Раскрыть', () => dispatch({ type: 'reveal', cat }));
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
    case 'toggleAdmin': openAdmin = openAdmin === id ? null : id; return render();
    case 'setCard': { const t = prompt(`${CAT_NAME[cat]} для ${P(id).name}:`); if (t) dispatch({ type: 'setCard', target: id, cat, text: t }); return; }
    case 'reroll': case 'toggleReveal': return dispatch({ type: act, target: id, cat });
    case 'exile': return confirmModal(`Изгнать ${esc(P(id).name)}?`, 'Изгнать', () => dispatch({ type: 'exile', target: id }));
    case 'revive': case 'giveSpecial': return dispatch({ type: act, target: id });
    case 'hostPick': return dispatch({ type: 'hostPick', target: id || null });
    case 'timer': return dispatch({ type: 'timer', sec: +b.dataset.s });
    case 'schedule': case 'capacity': return dispatch({ type: act, delta: +b.dataset.d });
    case 'finish': return confirmModal('Закончить игру сейчас?', 'Закончить', () => dispatch({ type: 'finish' }));
    case 'lobby': return confirmModal('Вернуть всех в лобби? Текущая партия будет сброшена.', 'В лобби', () => { tab = 'me'; dispatch({ type: 'lobby' }); });
    default: return dispatch({ type: act });
  }
});

// ---------- запуск ----------
if ('serviceWorker' in navigator && !qs.has('local') && location.protocol === 'https:') navigator.serviceWorker.register('sw.js');
(function boot() {
  const room = (qs.get('room') || '').toUpperCase();
  if (room && session?.code === room && session.role === 'client' && session.name) return clientStart(room, session.name);
  render();
})();
