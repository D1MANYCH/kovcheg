import {
  CATS, CAT_NAME, PROFESSIONS, HEALTH, SEVERITY, HOBBIES, PHOBIAS, TRAITS, FACTS, BAGGAGE,
  CATASTROPHES, BUNKER_FEATURES, THREATS, SPECIALS, SPECIALS_PER_PLAYER,
  PACKS, FAMILY_EXCLUDE, FAMILY_EXTRA, HARD_HEALTH_EXCLUDE, HARD_EXTRA,
} from './data.js';

const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
export const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const uid = () => Math.random().toString(36).slice(2, 10);

export const MIN_PLAYERS = 2; // для теста; рекомендуется 4+
export const MAX_PLAYERS = 16;
export const TOTAL_ROUNDS = 5;

// ---------- генерация карт ----------
const pack = st => st.settings.pack || 'classic';
const famOk = st => x => pack(st) !== 'family' || !FAMILY_EXCLUDE.has(x);
function genAge(st) {
  const r = Math.random();
  if (pack(st) === 'hardcore' && r < 0.35) return 60 + rnd(31);
  if (r < 0.15) return 18 + rnd(7);
  if (r < 0.75) return 25 + rnd(30);
  if (r < 0.93) return 55 + rnd(20);
  return 75 + rnd(16);
}
function genBio(st) {
  const male = Math.random() < 0.5;
  const age = genAge(st);
  let s = `${male ? 'Мужчина' : 'Женщина'}, ${age} ${ageWord(age)}`;
  if (pack(st) !== 'family') {
    const o = Math.random();
    s += ', ' + (o < 0.75 ? 'гетеро' : o < 0.85 ? (male ? 'бисексуал' : 'бисексуалка') : o < 0.95 ? (male ? 'гей' : 'лесбиянка') : (male ? 'асексуал' : 'асексуалка'));
  }
  const r = pack(st) === 'family' ? 1 : Math.random();
  if (r < 0.15) s += male ? ', бесплоден' : ', бесплодна';
  else if (!male && age < 45 && r < 0.27) s += `, беременна (${1 + rnd(8)} мес.)`;
  return { text: s, age };
}
function ageWord(n) {
  const a = n % 100, b = n % 10;
  if (a >= 11 && a <= 14) return 'лет';
  if (b === 1) return 'год';
  if (b >= 2 && b <= 4) return 'года';
  return 'лет';
}
const yearsTxt = n => `${n} ${ageWord(n)}`;

function genProf(age) {
  const maxExp = Math.max(0, (age || 40) - 18);
  const exp = Math.min(maxExp, rnd(Math.min(maxExp, 30) + 1));
  return { name: null, exp };
}
function genHealth(st) {
  const p = pack(st);
  const list = HEALTH.filter(([n]) => famOk(st)(n) && !(p === 'hardcore' && HARD_HEALTH_EXCLUDE.has(n)));
  const [name, sev] = pick(list);
  return sev ? `${name} (${pick(p === 'family' ? SEVERITY.slice(0, 2) : p === 'hardcore' ? SEVERITY.slice(1) : SEVERITY)})` : name;
}

const DECK_SRC = { prof: PROFESSIONS, hobby: HOBBIES, phobia: PHOBIAS, trait: TRAITS, fact: FACTS, baggage: BAGGAGE, features: BUNKER_FEATURES };

function fresh(st, key) {
  if (key === 'specials') return shuffle(SPECIALS.map((_, i) => i));
  if (key === 'catastrophe') return shuffle(CATASTROPHES.map((_, i) => i).filter(i => famOk(st)(CATASTROPHES[i].title)));
  const extra = { family: FAMILY_EXTRA, hardcore: HARD_EXTRA }[pack(st)]?.[key] || [];
  return shuffle(DECK_SRC[key].filter(famOk(st)).concat(extra));
}
function newDecks(st) {
  const d = {};
  for (const k of [...Object.keys(DECK_SRC), 'specials', 'catastrophe']) d[k] = fresh(st, k);
  return d;
}
function draw(st, key) {
  let deck = st.decks[key];
  if (!deck || !deck.length) deck = st.decks[key] = fresh(st, key);
  return deck.pop();
}

function playerAge(p) { return p.age || 40; }

export function drawCard(st, p, cat) {
  switch (cat) {
    case 'bio': { const b = genBio(st); p.age = b.age; return b.text; }
    case 'health': return genHealth(st);
    case 'prof': {
      const name = draw(st, 'prof');
      const exp = genProf(playerAge(p)).exp;
      return exp === 0 ? `${name} (без опыта)` : `${name} (стаж ${yearsTxt(exp)})`;
    }
    case 'hobby': {
      const name = draw(st, 'hobby');
      return `${name} (${yearsTxt(1 + rnd(Math.max(1, Math.min(20, playerAge(p) - 10))))})`;
    }
    default: return draw(st, cat);
  }
}

function dealPlayer(st, p) {
  p.cards = {};
  p.revealed = {};
  p.cards.bio = drawCard(st, p, 'bio');
  for (const c of CATS) {
    if (c.key !== 'bio') p.cards[c.key] = drawCard(st, p, c.key);
    p.revealed[c.key] = false;
  }
  p.specials = [];
  for (let i = 0; i < SPECIALS_PER_PLAYER; i++) p.specials.push({ ...SPECIALS[draw(st, 'specials')], used: false });
  p.alive = true;
}

// ---------- состояние ----------
export function createState(code, hostId, hostName, hostPlays = true) {
  const st = {
    v: 1, code, phase: 'lobby', hostId, hostPlays,
    settings: { speechSec: 60, discussSec: 120, revealOnExile: true, pack: 'classic' },
    players: [], log: [], decks: {},
    round: 0, totalRounds: TOTAL_ROUNDS, schedule: [], kicked: 0,
    stage: null, order: [], speaker: 0, turnRevealed: false, timerEnd: null,
    vote: null, lastResult: null, flags: newFlags(),
    catastrophe: null, bunker: null, threat: null, startCount: 0, capacityBonus: 0,
  };
  addPlayer(st, hostName, hostId);
  return st;
}
function newFlags() { return { double: {}, immune: {}, blocked: {} }; }

export function addPlayer(st, name, id = uid()) {
  const p = { id, secret: uid() + uid(), name: cleanName(name), alive: true, cards: {}, revealed: {}, specials: [] };
  st.players.push(p);
  return p;
}
export const cleanName = n => (String(n || '').trim().slice(0, 20) || 'Игрок');

const P = (st, id) => st.players.find(p => p.id === id);
const players = st => st.players.filter(p => st.hostPlays || p.id !== st.hostId);
const alive = st => players(st).filter(p => p.alive);
export const capacity = st => Math.max(1, Math.floor(st.startCount / 2) + st.capacityBonus);
const log = (st, text) => { st.log.push({ t: Date.now(), text }); if (st.log.length > 300) st.log.shift(); };
const nm = (st, id) => P(st, id)?.name ?? '?';

export function makeSchedule(n, rounds = TOTAL_ROUNDS) {
  const s = new Array(rounds).fill(0);
  let k = n - Math.max(1, Math.floor(n / 2));
  let i = rounds - 1;
  while (k > 0) { s[i]++; k--; i--; if (i < 1) i = rounds - 1; }
  return s;
}

function startGame(st) {
  const ps = players(st);
  if (ps.length < MIN_PLAYERS) throw err(`Нужно минимум ${MIN_PLAYERS} игрока`);
  st.decks = newDecks(st);
  st.verdict = null;
  st.phase = 'game';
  st.log = [];
  st.startCount = ps.length;
  st.capacityBonus = 0;
  st.catastrophe = CATASTROPHES[draw(st, 'catastrophe')];
  st.bunker = {
    area: 30 + rnd(15) * 10,
    months: 6 + rnd(31),
    features: Array.from({ length: TOTAL_ROUNDS }, () => draw(st, 'features')),
    open: 0,
  };
  st.threat = pick(THREATS.filter(famOk(st)));
  for (const p of st.players) {
    if (!st.hostPlays && p.id === st.hostId) { p.alive = false; p.cards = {}; p.specials = []; continue; }
    dealPlayer(st, p);
  }
  st.schedule = makeSchedule(ps.length);
  st.round = 0;
  if (pack(st) !== 'classic') log(st, `Набор карт: ${PACKS[pack(st)].name}.`);
  log(st, `Катастрофа: ${st.catastrophe.title}. Мест в бункере: ${capacity(st)} из ${ps.length}.`);
  nextRound(st);
}

function nextRound(st) {
  st.round++;
  st.kicked = 0;
  st.flags = newFlags();
  st.bunker.open = Math.min(st.bunker.features.length, st.round);
  const ids = alive(st).map(p => p.id);
  const shift = (st.round - 1) % Math.max(1, ids.length);
  st.order = ids.slice(shift).concat(ids.slice(0, shift));
  st.speaker = 0;
  st.turnRevealed = false;
  st.vote = null;
  st.stage = 'reveal';
  setTimer(st, st.settings.speechSec);
  log(st, `— Раунд ${st.round}. Открыта карта бункера: ${st.bunker.features[st.bunker.open - 1]}`);
}

function setTimer(st, sec) { st.timerEnd = sec ? Date.now() + sec * 1000 : null; }

// ведущий свернул игру: замораживаем таймер, игроки видят паузу
export function pause(st) {
  if (st.paused) return;
  st.paused = true;
  st.pausedLeft = st.timerEnd ? Math.max(0, st.timerEnd - Date.now()) : null;
}
export function resume(st) {
  if (!st.paused) return;
  if (st.pausedLeft != null && st.timerEnd) st.timerEnd = Date.now() + st.pausedLeft;
  st.paused = false; st.pausedLeft = null;
}

function kicksLeft(st) { return (st.schedule[st.round - 1] || 0) - st.kicked; }

function afterSpeeches(st) {
  st.stage = 'discuss';
  st.speaker = -1;
  setTimer(st, st.settings.discussSec);
}

function endTurn(st) {
  if (st.stage === 'reveal' || st.stage === 'justify') {
    st.speaker++;
    st.turnRevealed = false;
    if (st.speaker >= st.order.length) {
      if (st.stage === 'reveal') afterSpeeches(st);
      else startVote(st, st.vote.candidates, true);
    } else setTimer(st, st.settings.speechSec);
  }
}

function startVote(st, candidates, isRevote = false) {
  st.stage = 'vote';
  st.vote = { candidates: candidates.slice(), votes: {}, isRevote };
  st.timerEnd = null;
  log(st, isRevote ? `Переголосование: ${candidates.map(id => nm(st, id)).join(', ')}` : 'Началось голосование.');
}

const voters = st => alive(st).filter(p => !st.flags.blocked[p.id]);

function maybeCloseVote(st) {
  if (voters(st).every(p => st.vote.votes[p.id])) closeVote(st);
}

function closeVote(st) {
  const tally = {};
  for (const id of st.vote.candidates) tally[id] = 0;
  const raw = {};
  for (const [voter, target] of Object.entries(st.vote.votes)) {
    const w = st.flags.double[voter] ? 2 : 1;
    raw[target] = (raw[target] || 0) + w;
    if (st.flags.immune[target]) continue;
    if (target in tally) tally[target] += w;
  }
  const max = Math.max(0, ...Object.values(tally));
  const top = Object.keys(tally).filter(id => tally[id] === max && max > 0);
  st.lastResult = { tally: raw, counted: tally, votes: { ...st.vote.votes }, top };
  log(st, 'Итоги голосования: ' + Object.entries(raw).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${nm(st, id)} — ${n}`).join(', '));
  if (top.length === 1) return exile(st, top[0]);
  if (top.length > 1 && !st.vote.isRevote) {
    st.stage = 'justify';
    st.order = top;
    st.speaker = 0;
    st.vote.candidates = top;
    setTimer(st, st.settings.speechSec);
    log(st, `Ничья. Оправдываются: ${top.map(id => nm(st, id)).join(', ')}`);
    return;
  }
  st.stage = 'hostpick';
  st.vote.candidates = top.length ? top : st.vote.candidates;
  log(st, 'Голосование не определило изгнанного. Решает ведущий.');
}

function exile(st, id) {
  const p = P(st, id);
  if (!p || !p.alive) throw err('Игрок уже изгнан');
  p.alive = false;
  if (st.settings.revealOnExile) for (const k in p.revealed) p.revealed[k] = true;
  st.kicked++;
  st.vote = null;
  log(st, `Изгнан: ${p.name}`);
  afterExile(st);
}

function afterExile(st) {
  if (alive(st).length <= capacity(st)) return finish(st);
  if (kicksLeft(st) > 0) { st.stage = 'discuss'; setTimer(st, st.settings.discussSec); return; }
  st.stage = 'roundEnd';
  st.timerEnd = null;
}

function proceedRound(st) {
  if (st.round >= st.totalRounds) {
    if (alive(st).length > capacity(st)) {
      st.schedule[st.round - 1]++;
      st.stage = 'discuss';
      log(st, 'Раунды закончились, но в бункере не хватает мест — ещё одно голосование.');
      return;
    }
    return finish(st);
  }
  nextRound(st);
}

function finish(st) {
  st.phase = 'final';
  st.verdict = { votes: {}, closed: false };
  st.stage = null;
  st.timerEnd = null;
  st.vote = null;
  st.bunker.open = st.bunker.features.length;
  log(st, `Игра окончена. В бункер попали: ${alive(st).map(p => p.name).join(', ')}`);
}

function backToLobby(st) {
  st.phase = 'lobby';
  st.stage = null;
  st.round = 0;
  st.vote = null;
  st.lastResult = null;
  st.verdict = null;
  st.timerEnd = null;
  for (const p of st.players) { p.alive = true; p.cards = {}; p.revealed = {}; p.specials = []; }
}

// ---------- спецусловия ----------
function useSpecial(st, me, idx, target) {
  const sp = me.specials[idx];
  if (!sp || sp.used) throw err('Карта уже использована');
  if (!me.alive) throw err('Изгнанные не используют карты');
  if (st.phase !== 'game') throw err('Игра не идёт');
  let tp = null;
  if (sp.target === 'player') {
    tp = P(st, target);
    if (!tp || !tp.alive) throw err('Выберите живого игрока');
    if (tp.id === me.id && !sp.self) throw err('Нельзя выбрать себя');
  } else if (sp.target === 'dead') {
    tp = P(st, target);
    if (!tp || tp.alive || !players(st).includes(tp)) throw err('Выберите изгнанного игрока');
  }
  const c = sp.cat;
  let note = '';
  switch (sp.type) {
    case 'reroll_self': me.cards[c] = drawCard(st, me, c); me.revealed[c] = true; note = `новая карта «${CAT_NAME[c]}»: ${me.cards[c]}`; break;
    case 'swap':
      [me.cards[c], tp.cards[c]] = [tp.cards[c], me.cards[c]];
      if (c === 'bio') [me.age, tp.age] = [tp.age, me.age];
      me.revealed[c] = tp.revealed[c] = true; break;
    case 'reveal_target': tp.revealed[c] = true; note = `${tp.name}: ${CAT_NAME[c]} — ${tp.cards[c]}`; break;
    case 'heal': tp.cards.health = 'Идеально здоров'; tp.revealed.health = true; break;
    case 'reroll_all': for (const p of alive(st)) { p.cards[c] = drawCard(st, p, c); p.revealed[c] = true; } break;
    case 'shuffle_revealed': {
      const ps = alive(st).filter(p => p.revealed[c]);
      const vals = shuffle(ps.map(p => p.cards[c]));
      ps.forEach((p, i) => { p.cards[c] = vals[i]; });
      break;
    }
    case 'steal': me.cards[c] = tp.cards[c]; me.revealed[c] = true; tp.cards[c] = drawCard(st, tp, c); break;
    case 'double_vote': st.flags.double[me.id] = true; break;
    case 'immunity': st.flags.immune[me.id] = true; break;
    case 'protect': st.flags.immune[tp.id] = true; break;
    case 'block_vote': st.flags.blocked[tp.id] = true; if (st.vote) delete st.vote.votes[tp.id]; break;
    case 'cancel_vote':
      if (st.stage !== 'vote') throw err('Только во время голосования');
      st.vote.votes = {}; break;
    case 'revive': tp.alive = true; st.kicked = Math.max(0, st.kicked - 1); break;
    case 'reroll_bunker': {
      const i = rnd(Math.max(1, st.bunker.open));
      const old = st.bunker.features[i];
      st.bunker.features[i] = draw(st, 'features');
      note = `«${old}» → «${st.bunker.features[i]}»`; break;
    }
    case 'reroll_catastrophe': {
      let next = CATASTROPHES[draw(st, 'catastrophe')];
      if (next.title === st.catastrophe.title) next = CATASTROPHES[draw(st, 'catastrophe')];
      st.catastrophe = next; note = next.title; break;
    }
    case 'capacity_plus': st.capacityBonus++; note = `мест: ${capacity(st)}`; break;
    case 'capacity_minus': st.capacityBonus--; note = `мест: ${capacity(st)}`; break;
    case 'reveal_random': {
      const hidden = Object.keys(tp.revealed).filter(k => !tp.revealed[k]);
      if (!hidden.length) throw err('У игрока всё раскрыто');
      const k = pick(hidden); tp.revealed[k] = true; note = `${tp.name}: ${CAT_NAME[k]} — ${tp.cards[k]}`; break;
    }
    case 'manual': break;
    default: throw err('Неизвестная карта');
  }
  sp.used = true;
  log(st, `${me.name} применяет «${sp.title}»${tp ? ` → ${tp.name}` : ''}${note ? `: ${note}` : ''}`);
  if (sp.type === 'revive' && st.stage === 'vote') st.vote.candidates.push(tp.id);
  if (sp.type === 'capacity_plus' && alive(st).length <= capacity(st)) finish(st);
  if (st.stage === 'vote') maybeCloseVote(st);
}

// ---------- обработка действий ----------
function err(msg) { const e = new Error(msg); e.user = true; return e; }

export function handle(st, pid, a) {
  const me = P(st, pid);
  if (!me) throw err('Вы не в комнате');
  const isHost = pid === st.hostId;
  const needHost = () => { if (!isHost) throw err('Только ведущий'); };
  const inGame = () => { if (st.phase !== 'game') throw err('Игра не идёт'); };

  switch (a.type) {
    case 'rename': me.name = cleanName(a.name); return;
    case 'chat': {
      if (st.phase === 'lobby') throw err('Чат доступен в игре');
      const text = String(a.text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      if (!text) return;
      const now = Date.now();
      if (now - (me.chatAt || 0) < 1000) throw err('Не так быстро');
      me.chatAt = now;
      st.log.push({ t: now, text, from: pid }); if (st.log.length > 300) st.log.shift();
      return;
    }

    case 'reveal': {
      inGame();
      if (!me.alive) throw err('Вы изгнаны');
      if (!(a.cat in me.revealed)) throw err('Нет такой карты');
      if (me.revealed[a.cat]) return;
      const myTurn = st.stage === 'reveal' && st.order[st.speaker] === pid;
      if (myTurn && st.round === 1 && !st.turnRevealed && a.cat !== 'prof' && !me.revealed.prof) throw err('В первом раунде сначала раскрывается профессия');
      me.revealed[a.cat] = true;
      if (myTurn) st.turnRevealed = true;
      log(st, `${me.name} раскрывает «${CAT_NAME[a.cat]}»: ${me.cards[a.cat]}`);
      return;
    }
    case 'endTurn': {
      inGame();
      const cur = st.order[st.speaker];
      if (!(st.stage === 'reveal' || st.stage === 'justify')) throw err('Сейчас не ход');
      if (cur !== pid && !isHost) throw err('Сейчас не ваш ход');
      if (cur === pid && st.stage === 'reveal' && !st.turnRevealed && !isHost) throw err('Раскройте хотя бы одну карту');
      endTurn(st);
      return;
    }
    case 'vote': {
      inGame();
      if (st.stage !== 'vote') throw err('Голосование не идёт');
      if (!me.alive) throw err('Изгнанные не голосуют');
      if (st.flags.blocked[pid]) throw err('Вы лишены голоса в этом раунде');
      if (!st.vote.candidates.includes(a.target)) throw err('Нельзя голосовать за этого игрока');
      if (a.target === pid) throw err('Нельзя голосовать за себя');
      st.vote.votes[pid] = a.target;
      maybeCloseVote(st);
      return;
    }
    case 'special': useSpecial(st, me, a.idx, a.target); return;
    case 'verdict': {
      // финал: все игроки (и изгнанные) решают, справится ли команда с испытанием
      if (st.phase !== 'final' || !st.verdict) throw err('Игра ещё идёт');
      if (st.verdict.closed) throw err('Итог уже подведён');
      if (!players(st).some(p => p.id === pid)) throw err('Ведущий без карт не голосует');
      st.verdict.votes[pid] = a.v === 'yes' ? 'yes' : 'no';
      if (players(st).every(p => st.verdict.votes[p.id])) closeVerdict(st);
      return;
    }
    case 'closeVerdict': needHost(); if (st.phase !== 'final' || !st.verdict || st.verdict.closed) throw err('Нечего подводить'); closeVerdict(st); return;

    // ---- ведущий ----
    case 'start': needHost(); if (st.phase === 'game') throw err('Уже идёт'); startGame(st); return;
    case 'settings': needHost();
      if (a.settings) for (const k of ['speechSec', 'discussSec']) if (a.settings[k] != null) st.settings[k] = Math.max(0, Math.min(600, +a.settings[k] || 0));
      if (a.settings && a.settings.revealOnExile != null) st.settings.revealOnExile = !!a.settings.revealOnExile;
      if (a.settings && a.settings.pack in PACKS && st.phase !== 'game') st.settings.pack = a.settings.pack;
      if (a.hostPlays != null && st.phase === 'lobby') st.hostPlays = !!a.hostPlays;
      return;
    case 'kick': needHost();
      if (a.target === st.hostId) throw err('Нельзя');
      if (st.phase === 'lobby') st.players = st.players.filter(p => p.id !== a.target);
      else { const t = P(st, a.target); if (t) { if (t.alive) exileManual(st, t); } }
      return;
    case 'startVote': needHost(); inGame();
      if (!['discuss', 'reveal', 'roundEnd'].includes(st.stage)) throw err('Сейчас нельзя');
      startVote(st, alive(st).map(p => p.id)); return;
    case 'closeVote': needHost(); inGame(); if (st.stage !== 'vote') throw err('Голосование не идёт'); closeVote(st); return;
    case 'restartVote': needHost(); inGame(); if (st.stage !== 'vote') throw err('Голосование не идёт'); st.vote.votes = {}; log(st, 'Ведущий перезапустил голосование.'); return;
    case 'hostPick': needHost(); inGame();
      if (a.target) exile(st, a.target);
      else { st.vote = null; log(st, 'Ведущий решил никого не изгонять.'); st.kicked++; afterExile(st); }
      return;
    case 'skipSpeaker': needHost(); inGame(); endTurn(st); return;
    case 'toDiscuss': needHost(); inGame(); afterSpeeches(st); return;
    case 'nextRound': needHost(); inGame(); proceedRound(st); return;
    case 'timer': needHost(); setTimer(st, +a.sec || 0); return;
    case 'exile': needHost(); inGame(); { const t = P(st, a.target); if (!t || !t.alive) throw err('Нет такого живого игрока'); exileManual(st, t); } return;
    case 'revive': needHost(); inGame(); { const t = P(st, a.target); if (!t || t.alive) throw err('Игрок жив'); t.alive = true; log(st, `Ведущий вернул в игру: ${t.name}`); } return;
    case 'reroll': needHost(); { const t = P(st, a.target); if (!t || !(a.cat in t.cards)) throw err('Нет карты'); t.cards[a.cat] = drawCard(st, t, a.cat); log(st, `Ведущий заменил карту «${CAT_NAME[a.cat]}» игрока ${t.name}${t.revealed[a.cat] ? `: ${t.cards[a.cat]}` : ''}`); } return;
    case 'setCard': needHost(); { const t = P(st, a.target); if (!t || !(a.cat in t.cards)) throw err('Нет карты'); t.cards[a.cat] = String(a.text || '').slice(0, 200); log(st, `Ведущий изменил карту «${CAT_NAME[a.cat]}» игрока ${t.name}`); } return;
    case 'toggleReveal': needHost(); { const t = P(st, a.target); if (!t || !(a.cat in t.revealed)) throw err('Нет карты'); t.revealed[a.cat] = !t.revealed[a.cat]; if (t.revealed[a.cat]) log(st, `Ведущий раскрыл «${CAT_NAME[a.cat]}» игрока ${t.name}: ${t.cards[a.cat]}`); } return;
    case 'giveSpecial': needHost(); { const t = P(st, a.target); if (!t) throw err('Нет игрока'); t.specials.push({ ...SPECIALS[draw(st, 'specials')], used: false }); log(st, `Ведущий выдал ${t.name} новое спецусловие`); } return;
    case 'schedule': needHost(); { const i = st.round - 1; st.schedule[i] = Math.max(st.kicked, (st.schedule[i] || 0) + (a.delta || 0)); } return;
    case 'capacity': needHost(); st.capacityBonus += a.delta || 0; log(st, `Ведущий изменил число мест: ${capacity(st)}`); return;
    case 'rerollCatastrophe': needHost(); inGame(); st.catastrophe = CATASTROPHES[draw(st, 'catastrophe')]; log(st, `Новая катастрофа: ${st.catastrophe.title}`); return;
    case 'openFeature': needHost(); inGame(); st.bunker.open = Math.min(st.bunker.features.length, st.bunker.open + 1); log(st, `Открыта карта бункера: ${st.bunker.features[st.bunker.open - 1]}`); return;
    case 'finish': needHost(); inGame(); finish(st); return;
    case 'lobby': needHost(); backToLobby(st); return;
    default: throw err('Неизвестное действие');
  }
}

function closeVerdict(st) {
  st.verdict.closed = true;
  const vs = Object.values(st.verdict.votes), y = vs.filter(x => x === 'yes').length, n = vs.length - y;
  log(st, `Вердикт: ${y > n ? 'команда справится' : y < n ? 'команда не справится' : 'мнения разделились'} (${y} за, ${n} против)`);
}

// смена ведущего (передача роли или замена пропавшего): новый ведущий играет, старый-наблюдатель выбывает
export function takeOver(st, pid) {
  const nu = P(st, pid);
  if (!nu) throw err('Нет такого игрока');
  if (!st.hostPlays) { st.players = st.players.filter(p => p.id !== st.hostId); st.hostPlays = true; }
  st.hostId = pid;
  st.epoch = (st.epoch || 0) + 1;
  resume(st);
  log(st, `Ведущим стал ${nu.name}`);
}

function exileManual(st, t) {
  t.alive = false;
  if (st.settings.revealOnExile) for (const k in t.revealed) t.revealed[k] = true;
  st.order = st.order.filter(id => id !== t.id);
  if (st.vote) { st.vote.candidates = st.vote.candidates.filter(id => id !== t.id); delete st.vote.votes[t.id]; }
  st.kicked++;
  log(st, `Ведущий изгнал: ${t.name}`);
  if (alive(st).length <= capacity(st)) finish(st);
  else if (st.stage === 'vote') maybeCloseVote(st);
}

// ---------- представление для игрока ----------
export function viewFor(st, pid, online = {}) {
  const isHost = pid === st.hostId;
  const omniscient = st.phase === 'final' || (isHost && !st.hostPlays);
  const ps = st.players.map(p => {
    const self = p.id === pid;
    const showAll = self || omniscient;
    const cards = {};
    for (const k in p.cards) if (showAll || p.revealed[k]) cards[k] = p.cards[k];
    return {
      id: p.id, name: p.name, alive: p.alive, online: !!online[p.id] || p.id === st.hostId,
      isHost: p.id === st.hostId, spectator: !st.hostPlays && p.id === st.hostId,
      cards, revealed: { ...p.revealed },
      specials: p.specials.map((s, i) => (showAll || s.used) ? { ...s, i } : { hidden: true, i }),
      flags: { double: !!st.flags.double[p.id], immune: !!st.flags.immune[p.id], blocked: !!st.flags.blocked[p.id] },
    };
  });
  return {
    me: pid, now: Date.now(), code: st.code, phase: st.phase, hostId: st.hostId, hostPlays: st.hostPlays,
    settings: st.settings, players: ps, log: st.log.slice(-120),
    round: st.round, totalRounds: st.totalRounds, schedule: st.schedule || null, kicksLeft: st.phase === 'game' ? kicksLeft(st) : 0,
    stage: st.stage, order: st.order, speaker: st.speaker, turnRevealed: st.turnRevealed, timerEnd: st.timerEnd, paused: !!st.paused, pausedLeft: st.pausedLeft ?? null,
    capacity: st.phase === 'lobby' ? null : capacity(st), aliveCount: alive(st).length,
    vote: st.vote ? {
      candidates: st.vote.candidates, isRevote: st.vote.isRevote,
      voted: Object.keys(st.vote.votes), myVote: st.vote.votes[pid] || null,
      votes: omniscient ? st.vote.votes : null,
    } : null,
    lastResult: st.lastResult,
    catastrophe: st.catastrophe,
    bunker: st.bunker ? { area: st.bunker.area, months: st.bunker.months, features: st.bunker.features.slice(0, st.bunker.open), total: st.bunker.features.length } : null,
    threat: (st.phase === 'final' || omniscient) ? st.threat : null,
    startCount: st.startCount || null,
    verdict: st.verdict ? {
      yes: Object.values(st.verdict.votes).filter(x => x === 'yes').length, no: Object.values(st.verdict.votes).filter(x => x === 'no').length,
      total: players(st).length, mine: st.verdict.votes[pid] || null, closed: st.verdict.closed,
      votes: st.verdict.closed ? { ...st.verdict.votes } : null,
    } : null,
  };
}
