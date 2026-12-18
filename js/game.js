import {
  CATS, CAT_NAME, PROFESSIONS, HEALTH, SEVERITY, NONLETHAL, HOBBIES, PHOBIAS, TRAITS, FACTS, BAGGAGE,
  CATASTROPHES, BUNKER_FEATURES, THREATS, EVENTS, SPECIALS, SPECIALS_PER_PLAYER,
  PACKS, FAMILY_EXCLUDE, FAMILY_EXTRA, HARD_HEALTH_EXCLUDE, HARD_EXTRA,
  BUNKER_ORIGINS, BUNKER_FINDS, BUNKER_FINDS_HARD, EPISODES, EPILOGUES, FEATURE_W,
} from './data.js?v=20';
import { cardInfo } from './info.js?v=17';

const rnd = n => Math.floor(Math.random() * n);
const pick = a => a[rnd(a.length)];
export const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const uid = () => Math.random().toString(36).slice(2, 10);

export const MIN_PLAYERS = 2; // для теста; рекомендуется 4+
export const MAX_PLAYERS = 16;
// правила: board — как в настолке (5 раундов, 1-й раунд профессия + любая, дальше по 1 карте); quick — 4 раунда по 2 карты
export const RULES = {
  board: { name: 'Как в настолке', desc: '5 раундов. В 1-м — профессия и ещё одна карта, дальше по 1 за ход. 2 карты остаются тайной до финала.', rounds: 5 },
  quick: { name: 'Быстрая', desc: '4 раунда по 2 карты за ход. К финалу открыты все карты.', rounds: 4 },
};
export const rulesOf = st => RULES[st.settings?.rules] ? st.settings.rules : st.totalRounds === 4 ? 'quick' : 'board'; // партии до версии 18 — быстрые
export const roundsOf = st => RULES[rulesOf(st)].rounds;
export const perTurn = st => rulesOf(st) === 'quick' || st.round <= 1 ? 2 : 1;
export const TOTAL_ROUNDS = RULES.board.rounds;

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
  const top = NONLETHAL.has(name) ? 3 : 4;
  return sev ? `${name} (${pick(p === 'family' ? SEVERITY.slice(0, 2) : SEVERITY.slice(p === 'hardcore' ? 1 : 0, top))})` : name;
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
    settings: { speechSec: 60, discussSec: 120, timerOn: true, rules: 'board', revealOnExile: true, pack: 'classic' },
    players: [], log: [], decks: {},
    round: 0, totalRounds: TOTAL_ROUNDS, schedule: [], kicked: 0,
    stage: null, order: [], speaker: 0, turnReveals: 0, timerEnd: null,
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

// изгнания по таблице настольных правил: в 1-м раунде голосования нет, остальные заполняются с последнего раунда
export function makeSchedule(n, rounds = TOTAL_ROUNDS) {
  const s = new Array(rounds).fill(0);
  let k = n - Math.max(1, Math.floor(n / 2));
  const first = rounds > 1 ? 1 : 0;
  let i = rounds - 1;
  while (k > 0) { s[i]++; k--; i--; if (i < first) i = rounds - 1; }
  return s;
}

function startGame(st) {
  const ps = players(st);
  if (ps.length < MIN_PLAYERS) throw err(`Нужно минимум ${MIN_PLAYERS} игрока`);
  st.decks = newDecks(st);
  st.report = null;
  st.phase = 'game';
  st.log = [];
  st.startCount = ps.length;
  st.capacityBonus = 0;
  st.catastrophe = CATASTROPHES[draw(st, 'catastrophe')];
  st.bunker = {
    area: 30 + rnd(15) * 10,
    months: 6 + rnd(31),
    features: Array.from({ length: roundsOf(st) }, () => draw(st, 'features')),
    open: 0,
  };
  pickOrigin(st);
  st.threat = pick(THREATS.filter(t => famOk(st)(t.text)));
  st.extraEvents = [];
  for (const p of st.players) {
    if (!st.hostPlays && p.id === st.hostId) { p.alive = false; p.cards = {}; p.specials = []; continue; }
    dealPlayer(st, p);
  }
  st.totalRounds = roundsOf(st);
  st.schedule = makeSchedule(ps.length, st.totalRounds);
  st.round = 0;
  if (pack(st) !== 'classic') log(st, `Набор карт: ${PACKS[pack(st)].name}.`);
  log(st, `Катастрофа: ${st.catastrophe.title}. Мест в бункере: ${capacity(st)} из ${ps.length}.`);
  nextRound(st);
}

// легенда убежища; при потопе бункер в горах — убежища в низине не подходят
function pickOrigin(st) {
  const ok = o => !(o.nofam && pack(st) === 'family') && !(o.low && st.catastrophe?.title === 'Всемирный потоп');
  if (st.bunker.origin && ok(st.bunker.origin)) return;
  const o = pick(BUNKER_ORIGINS.filter(ok));
  st.bunker.origin = { id: o.id, title: o.title, text: o.text, low: o.low };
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
  st.turnReveals = 0;
  st.vote = null;
  st.stage = 'reveal';
  setTimer(st, st.settings.speechSec);
  log(st, `— Раунд ${st.round}. Открыта карта бункера: ${st.bunker.features[st.bunker.open - 1]}`);
}

// timerOn выключен — этапы идут без отсчёта; force — ручной таймер ведущего
function setTimer(st, sec, force) { st.timerEnd = sec && (force || st.settings.timerOn !== false) ? Date.now() + sec * 1000 : null; }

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

// сколько карт игрок должен раскрыть за ход: 2 или сколько осталось скрытых
export function turnQuota(st, p) {
  const hidden = Object.keys(p.revealed).filter(k => !p.revealed[k]).length;
  return Math.min(perTurn(st), (st.turnReveals || 0) + hidden);
}

// время речи вышло: недостающие карты раскрываются случайно, ход переходит дальше
function timeUp(st) {
  if (st.stage === 'reveal') {
    const p = P(st, st.order[st.speaker]);
    if (p) {
      while ((st.turnReveals || 0) < turnQuota(st, p)) {
        const hidden = Object.keys(p.revealed).filter(k => !p.revealed[k]);
        const k = st.round === 1 && !p.revealed.prof ? 'prof' : pick(hidden);
        p.revealed[k] = true; st.turnReveals = (st.turnReveals || 0) + 1;
        log(st, `Время вышло — у ${p.name} раскрыто «${CAT_NAME[k]}»: ${p.cards[k]}`);
      }
    }
  }
  endTurn(st);
}

function endTurn(st) {
  if (st.stage === 'reveal' || st.stage === 'justify') {
    st.speaker++;
    st.turnReveals = 0;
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
  log(st, `Из бункера изгоняют: ${p.name}`);
  onExiled(st, p);
  afterExile(st);
}

// карты, которые срабатывают при изгнании владельца
function onExiled(st, p) {
  for (const sp of p.specials || []) {
    if (!sp.onExile || sp.used) continue;
    sp.used = true;
    let note = '';
    switch (sp.type) {
      case 'grudge': st.capacityBonus--; note = `мест: ${capacity(st)}`; break;
      case 'keys': {
        if (!st.bunker.open) { note = 'раскрытых карт бункера нет'; break; }
        const [f] = st.bunker.features.splice(rnd(st.bunker.open), 1); st.bunker.open--; note = `бункер теряет «${f}»`; break;
      }
      case 'revenge': (st.extraEvents ||= []).push({ id: 'revenge', exile: p.name }); note = 'изгнанник обещает вернуться'; break;
      case 'last_word': {
        const t = pick(alive(st)); if (!t) break;
        for (const k in t.revealed) t.revealed[k] = true; note = `${t.name} раскрывает все карты`; break;
      }
    }
    log(st, `У ${p.name} срабатывает «${sp.title}»${note ? `: ${note}` : ''}`);
  }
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
  st.stage = null;
  st.timerEnd = null;
  st.vote = null;
  st.bunker.open = st.bunker.features.length;
  log(st, `Игра окончена. В бункер попали: ${alive(st).map(p => p.name).join(', ')}`);
  st.events = rollEvents(st);
  st.report = survivalReport(st);
  st.eventsShown = 0;
}

// ведущий раскрывает летопись по карточке; итог — отдельным шагом после последней
function nextEvent(st) {
  const ev = st.report?.events || [];
  if (st.phase !== 'final' || st.eventsShown > ev.length) return;
  if (st.eventsShown++ === ev.length) return log(st, `Итог: ${st.report.title}`);
  const e = ev[st.eventsShown - 1];
  log(st, `${e.when}. ${e.title}${e.result ? `: ${e.result}` : ''}`);
  if (st.eventsShown === ev.length) log(st, `Итог: ${st.report.title}`);
}

// ---------- финальные события: 1–3 случайных, вес зависит от катастрофы и убежища ----------
const EVENT_COUNT = [1, 2, 2, 3];
const rollLevel = st => {
  const r = Math.random(), p = pack(st);
  return p === 'family' ? (r < 0.6 ? 0 : 1) : p === 'hardcore' ? (r < 0.2 ? 0 : r < 0.6 ? 1 : 2) : (r < 0.4 ? 0 : r < 0.8 ? 1 : 2);
};
function rollEvents(st) {
  const cat = st.catastrophe?.title, preg = alive(st).some(p => /беременна/.test(p.cards?.bio || ''));
  const ow = BUNKER_ORIGINS.find(o => o.id === st.bunker?.origin?.id)?.w || {}, feats = st.bunker?.features || [];
  const fw = id => feats.reduce((k, f) => k * (FEATURE_W[f]?.[id] ?? 1), 1);
  const w = e => e.only || (e.nofam && pack(st) === 'family') || (e.cond === 'pregnant' && !preg) ? 0
    : e.feat ? (e.feat.some(f => feats.includes(f)) ? e.featW ?? 3 : 0)
    : (e.w?.[cat] ?? e.base ?? 1) * (ow[e.id] ?? 1) * fw(e.id);
  const pool = EVENTS.filter(e => w(e) > 0);
  const out = (st.extraEvents || []).map(x => ({ ...x, level: rollLevel(st) }));
  for (let n = pick(EVENT_COUNT); n > 0 && pool.length; n--) {
    let r = Math.random() * pool.reduce((a, e) => a + w(e), 0), i = 0;
    while (i < pool.length - 1 && (r -= w(pool[i])) > 0) i++;
    out.push({ id: pool[i].id, level: rollLevel(st) });
    pool.splice(i, 1);
  }
  return out;
}

function backToLobby(st) {
  st.phase = 'lobby';
  st.stage = null;
  st.round = 0;
  st.vote = null;
  st.lastResult = null;
  st.report = null;
  st.timerEnd = null;
  for (const p of st.players) { p.alive = true; p.cards = {}; p.revealed = {}; p.specials = []; }
}

// ---------- спецусловия ----------
function useSpecial(st, me, idx, target) {
  const sp = me.specials[idx];
  if (!sp || sp.used) throw err('Карта уже использована');
  if (!me.alive) throw err('Изгнанные не используют карты');
  if (sp.onExile) throw err('Карта сработает сама, если вас изгонят');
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
    case 'manual': case 'sacrifice': break;
    default: throw err('Неизвестная карта');
  }
  sp.used = true;
  log(st, `${me.name} применяет «${sp.title}»${tp ? ` → ${tp.name}` : ''}${note ? `: ${note}` : ''}`);
  if (sp.type === 'sacrifice') leave(st, me);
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
      if (!(st.stage === 'reveal' && st.order[st.speaker] === pid)) throw err('Карты раскрываются в свой ход');
      if (st.round === 1 && a.cat !== 'prof' && !me.revealed.prof) throw err('В первом раунде сначала раскрывается профессия');
      if ((st.turnReveals || 0) >= perTurn(st)) throw err(perTurn(st) === 1 ? 'За ход раскрывается 1 карта' : `За ход раскрывается ${perTurn(st)} карты`);
      me.revealed[a.cat] = true;
      st.turnReveals = (st.turnReveals || 0) + 1;
      log(st, `${me.name} раскрывает «${CAT_NAME[a.cat]}»: ${me.cards[a.cat]}`);
      return;
    }
    case 'endTurn': {
      inGame();
      const cur = st.order[st.speaker];
      if (!(st.stage === 'reveal' || st.stage === 'justify')) throw err('Сейчас не ход');
      if (cur !== pid && !isHost) throw err('Сейчас не ваш ход');
      if (cur === pid && st.stage === 'reveal' && (st.turnReveals || 0) < turnQuota(st, me) && !isHost) throw err(turnQuota(st, me) === 1 ? 'Раскройте 1 карту' : `Раскройте ${turnQuota(st, me)} карты`);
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

    // ---- ведущий ----
    case 'start': needHost(); if (st.phase === 'game') throw err('Уже идёт'); startGame(st); return;
    case 'settings': needHost();
      if (a.settings) for (const k of ['speechSec', 'discussSec']) if (a.settings[k] != null) st.settings[k] = Math.max(0, Math.min(600, +a.settings[k] || 0));
      if (a.settings && a.settings.timerOn != null) {
        st.settings.timerOn = !!a.settings.timerOn;
        if (!st.settings.timerOn) st.timerEnd = null;
        else if (st.phase === 'game' && !st.paused) setTimer(st, st.stage === 'discuss' ? st.settings.discussSec : (st.stage === 'reveal' || st.stage === 'justify') ? st.settings.speechSec : 0);
      }
      if (a.settings && a.settings.revealOnExile != null) st.settings.revealOnExile = !!a.settings.revealOnExile;
      if (a.settings && a.settings.pack in PACKS && st.phase !== 'game') st.settings.pack = a.settings.pack;
      if (a.settings && a.settings.rules in RULES && st.phase !== 'game') st.settings.rules = a.settings.rules;
      if (a.hostPlays != null && st.phase === 'lobby') st.hostPlays = !!a.hostPlays;
      return;
    case 'kick': needHost();
      if (a.target === st.hostId) throw err('Нельзя');
      if (st.phase === 'lobby') st.players = st.players.filter(p => p.id !== a.target);
      else { const t = P(st, a.target); if (t) { if (t.alive) exileManual(st, t); } }
      return;
    case 'startVote': needHost(); inGame();
      if (!['discuss', 'roundEnd'].includes(st.stage)) throw err('Голосование — после речей');
      startVote(st, alive(st).map(p => p.id)); return;
    case 'closeVote': needHost(); inGame(); if (st.stage !== 'vote') throw err('Голосование не идёт'); closeVote(st); return;
    case 'restartVote': needHost(); inGame(); if (st.stage !== 'vote') throw err('Голосование не идёт'); st.vote.votes = {}; log(st, 'Ведущий перезапустил голосование.'); return;
    case 'hostPick': needHost(); inGame();
      if (a.target) exile(st, a.target);
      else { st.vote = null; log(st, 'Ведущий решил никого не изгонять.'); st.kicked++; afterExile(st); }
      return;
    case 'skipSpeaker': needHost(); inGame(); endTurn(st); return;
    case 'timeUp': needHost(); inGame();
      if (!(st.stage === 'reveal' || st.stage === 'justify') || st.paused || !st.timerEnd || Date.now() < st.timerEnd - 1000) return;
      timeUp(st); return;
    case 'toDiscuss': needHost(); inGame(); afterSpeeches(st); return;
    case 'nextRound': needHost(); inGame(); proceedRound(st); return;
    case 'timer': needHost(); setTimer(st, +a.sec || 0, true); return;
    case 'exile': needHost(); inGame(); { const t = P(st, a.target); if (!t || !t.alive) throw err('Нет такого живого игрока'); exileManual(st, t); } return;
    case 'revive': needHost(); inGame(); { const t = P(st, a.target); if (!t || t.alive) throw err('Игрок жив'); t.alive = true; log(st, `Ведущий вернул в игру: ${t.name}`); } return;
    case 'reroll': needHost(); { const t = P(st, a.target); if (!t || !(a.cat in t.cards)) throw err('Нет карты'); t.cards[a.cat] = drawCard(st, t, a.cat); log(st, `Ведущий заменил карту «${CAT_NAME[a.cat]}» игрока ${t.name}${t.revealed[a.cat] ? `: ${t.cards[a.cat]}` : ''}`); } return;
    case 'setCard': needHost(); { const t = P(st, a.target); if (!t || !(a.cat in t.cards)) throw err('Нет карты'); t.cards[a.cat] = String(a.text || '').slice(0, 200); log(st, `Ведущий изменил карту «${CAT_NAME[a.cat]}» игрока ${t.name}`); } return;
    case 'toggleReveal': needHost(); { const t = P(st, a.target); if (!t || !(a.cat in t.revealed)) throw err('Нет карты'); t.revealed[a.cat] = !t.revealed[a.cat]; if (t.revealed[a.cat]) log(st, `Ведущий раскрыл «${CAT_NAME[a.cat]}» игрока ${t.name}: ${t.cards[a.cat]}`); } return;
    case 'giveSpecial': needHost(); { const t = P(st, a.target); if (!t) throw err('Нет игрока'); t.specials.push({ ...SPECIALS[draw(st, 'specials')], used: false }); log(st, `Ведущий выдал ${t.name} новое спецусловие`); } return;
    case 'schedule': needHost(); { const i = st.round - 1; st.schedule[i] = Math.max(st.kicked, (st.schedule[i] || 0) + (a.delta || 0)); } return;
    case 'capacity': needHost(); st.capacityBonus += a.delta || 0; log(st, `Ведущий изменил число мест: ${capacity(st)}`); return;
    case 'rerollCatastrophe': needHost(); inGame(); st.catastrophe = CATASTROPHES[draw(st, 'catastrophe')]; pickOrigin(st); log(st, `Новая катастрофа: ${st.catastrophe.title}`); return;
    case 'openFeature': needHost(); inGame(); st.bunker.open = Math.min(st.bunker.features.length, st.bunker.open + 1); log(st, `Открыта карта бункера: ${st.bunker.features[st.bunker.open - 1]}`); return;
    case 'finish': needHost(); inGame(); finish(st); return;
    case 'lobby': needHost(); backToLobby(st); return;
    case 'nextEvent': needHost(); nextEvent(st); return;
    case 'allEvents': needHost(); while (st.phase === 'final' && st.eventsShown <= (st.report?.events?.length || 0)) nextEvent(st); return;
    default: throw err('Неизвестное действие');
  }
}

// ---------- итог: выжили или нет ----------
const NEED_NAME = { food: 'еда и вода', tech: 'техника и энергия', build: 'ремонт и стройка', med: 'медицина', defense: 'защита', psych: 'психология и порядок', know: 'знания', morale: 'боевой дух' };
const PERSON_CATS = ['prof', 'hobby', 'health', 'phobia', 'trait', 'fact', 'baggage'];

// название карты без уточнения в скобках: «Охотник (стаж 5 лет)» → «Охотник»
const base = t => String(t ?? '').replace(/ \([^()]*\)$/, '');
const plural = (n, a, b, c) => { const x = n % 100, y = n % 10; return x >= 11 && x <= 14 ? c : y === 1 ? a : y >= 2 && y <= 4 ? b : c; };
// подпись карточки летописи: m — месяцев от входа, M — весь срок
function whenTxt(m, M) {
  if (m >= M) return 'Перед выходом';
  if (m <= 0) return 'Первая ночь';
  if (m < 0.3) return 'Первая неделя';
  if (m < 1.5) return 'Первый месяц';
  if (m < 11.5) { const n = Math.round(m); return n === 6 ? 'Через полгода' : `Через ${n} ${plural(n, 'месяц', 'месяца', 'месяцев')}`; }
  const y = Math.round(m / 6) / 2;
  return y === 1 ? 'Через год' : y === 1.5 ? 'Через полтора года' : `Через ${String(y).replace('.', ',')} ${y % 1 ? 'года' : ageWord(y)}`;
}

// детерминированный расчёт по открытым картам выживших и бункера + летопись: события по порядку времени
export function survivalReport(st) {
  const ppl = alive(st).filter(p => p.cards?.bio);
  const reasons = [];
  const add = (ok, text) => reasons.push({ ok, text });
  const sum = {}, by = {};
  const put = (tags, who) => { for (const k in tags) { sum[k] = (sum[k] || 0) + tags[k]; if (who && tags[k] > 0) (by[k] = by[k] || {})[who] = (by[k][who] || 0) + tags[k]; } };
  const bios = new Map();
  const top = k => Object.entries(by[k] || {}).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]).join(', ');
  const years = st.catastrophe?.years || 0, M = (years || 1) * 12;
  const at = (a, b) => M * (a + Math.random() * (b - a));
  const chron = [];
  const lost = new Map(); // id → месяц гибели
  let score = 0;
  const done = (outcome, rest) => {
    const survived = outcome !== 'dead';
    const TITLE = { revived: 'Выжили и возродили человечество', norod: 'Выжили, но род прервётся', losses: 'Выжили, но дорогой ценой', dead: 'Не выжили' };
    const events = chron.sort((a, b) => a.m - b.m).map(({ m, ...c }) => ({ ...c, when: whenTxt(m, M) }));
    return {
      outcome, survived, title: TITLE[outcome], score, reasons, years, events,
      survivors: survived ? rest.map(p => p.name) : [],
      lost: ppl.filter(p => !survived || !rest.includes(p)).map(p => p.name),
      epilogue: pick(EPILOGUES[outcome]),
    };
  };

  // 1. медик и здоровье
  const medics = ppl.filter(p => ['prof', 'hobby'].some(c => (cardInfo(c, p.cards[c])?.tags.med || 0) >= 1));
  const hasMed = medics.length > 0;
  const dead = hasMed ? [] : ppl.filter(p => /критическое состояние\)$/.test(p.cards.health || '') && !NONLETHAL.has(base(p.cards.health)));
  if (hasMed) add(true, `Медик есть: ${medics.map(p => p.name).join(', ')}`);
  for (const p of dead) {
    add(false, `${p.name} умирает без врача (${p.cards.health})`); score -= 1;
    chron.push({ m: Math.min(at(0.02, 0.1), 0.2 + Math.random()), kind: 'loss', title: 'Без врача', text: `${base(p.cards.health)}: без лечения болезнь берёт своё.`, res: 'fail', result: `${p.name} не переживает первых недель.` });
  }
  const live = ppl.filter(p => !dead.includes(p));
  const pk = pack(st), seen = new Set();
  const fill = (text, p, extra = {}) => text.replace('{name}', p.name).replace('{n}', ppl.length).replace('{item}', extra.item || '').replace('{alt}', extra.alt || '');
  const choose = list => { const fresh = list.filter(p => !seen.has(p.id)); const p = pick(fresh.length ? fresh : list); seen.add(p.id); return p; };
  const origin = BUNKER_ORIGINS.find(o => o.id === st.bunker?.origin?.id);
  if (ppl.length) {
    const find = origin && Math.random() < 0.6 ? pick(origin.finds) : pick([...BUNKER_FINDS, ...(pk === 'hardcore' ? BUNKER_FINDS_HARD : [])]);
    chron.push({ m: 0, kind: 'find', title: 'Что ждало внутри', text: fill(find, choose(live.length ? live : ppl)), res: 'neutral' });
  }
  if (!live.length) return done('dead', []);
  for (const p of live) {
    const b = cardInfo('bio', p.cards.bio); bios.set(p.id, b); put(b.tags, null);
    for (const c of PERSON_CATS) { const i = cardInfo(c, p.cards[c]); if (i) put(i.tags, p.name); }
  }
  for (const f of st.bunker?.features || []) { const i = cardInfo('features', f) || cardInfo('baggage', f); if (i) put(i.tags, 'бункер'); }
  const pen = (sum.needMed || 0) * (hasMed ? 0.5 : 1);
  const hp = Math.min(3, Math.round(pen / 3));
  if (hp) { score -= hp; add(false, `Болезни отнимают силы (−${hp}${hasMed ? ', медик снизил вдвое' : ', медика нет'})`); }

  // 2. потребности катастрофы
  const needs = st.catastrophe?.needs || {};
  for (const k in needs) {
    const have = Math.round((sum[k] || 0) * 10) / 10, n = needs[k], who = top(k);
    if (have >= n) { score += 2; add(true, `${NEED_NAME[k]}: закрыто (${have} из ${n})${who ? ' — ' + who : ''}`); }
    else if (have >= n / 2) add(null, `${NEED_NAME[k]}: частично (${have} из ${n})${who ? ' — ' + who : ''}`);
    else { score -= 3; add(false, `${NEED_NAME[k]}: не хватает (${have} из ${n})`); }
  }

  // 3. испытание
  if (st.threat) {
    const ks = [].concat(st.threat.need), have = ks.reduce((a, k) => a + (sum[k] || 0), 0), who = ks.map(top).filter(Boolean).join(', ');
    if (have >= 1) { score += 2; add(true, `Испытание пройдено: ${ks.map(k => NEED_NAME[k]).join(' / ')}${who ? ' — ' + who : ''}`); }
    else { score -= 3; add(false, `Испытание провалено: никто не разбирается (${ks.map(k => NEED_NAME[k]).join(' / ')})`); }
  }

  // 3б. финальные события по порядку: навык + 2 за каждый предмет-ответ против силы события
  const feats = st.bunker?.features || [];
  const both = ts => ts.flatMap(t => [t, base(t)]);
  const owned = new Set(both([...live.flatMap(p => PERSON_CATS.map(c => p.cards[c]).filter(Boolean)), ...feats]));
  const inBunker = new Set(both(feats));
  const aliveAt = m => live.filter(p => !(lost.get(p.id) <= m));
  // чья карта помогла больше всех: навык по нужным тегам + 2 за предмет-ответ
  const hero = (p, ks, counter) => {
    let best = null, sc = 0;
    for (const c of PERSON_CATS) {
      const t = p.cards[c]; if (!t) continue;
      let v = ks.reduce((a, k) => a + Math.max(0, cardInfo(c, t)?.tags[k] || 0), 0);
      if (counter.includes(t) || counter.includes(base(t))) v += 2;
      sc += v; if (v > (best?.v || 0)) best = { v, card: base(t) };
    }
    return sc > 0 ? { sc, text: `${p.name} (${best.card})` } : null;
  };
  const pregMonths = p => +(p.cards.bio.match(/беременна \((\d+)/)?.[1] || 6);
  const evs = (st.events || []).map(x => ({ ...x, e: EVENTS.find(e => e.id === x.id) })).filter(x => x.e);
  for (const x of evs) {
    const mom = live.find(p => bios.get(p.id).pregnant);
    x.m = x.id === 'hatch' ? M : x.id === 'birth' && mom ? Math.min(M * 0.95, Math.max(0.3, 9 - pregMonths(mom))) : x.e.only ? at(0.1, 0.4) : at(0.12, 0.9);
  }
  evs.sort((a, b) => a.m - b.m);
  let birthRes = null;
  for (const { e, level, exile, m } of evs) {
    const ks = [].concat(e.need), [force, thr] = e.levels[level] || e.levels[0];
    const pool = aliveAt(m);
    const mom = e.victim === 'pregnant' ? pool.find(p => bios.get(p.id).pregnant) : null;
    if (e.victim === 'pregnant' && !mom) continue;
    const used = e.counter.filter(c => owned.has(c));
    const have = Math.round((ks.reduce((a, k) => a + (sum[k] || 0), 0) + 2 * used.length) * 10) / 10;
    let res = have >= thr ? 'ok' : have >= thr - 1 ? 'hurt' : 'fail', victim = null;
    if (mom && res !== 'ok') victim = mom;
    else if (res === 'hurt') { if (pool.length > 1) victim = pick(pool); else res = 'fail'; }
    if (victim) lost.set(victim.id, m);
    if (e.id === 'birth') birthRes = res;
    const result = e[res].replace('{name}', victim?.name || '');
    const heroes = res === 'fail' ? [] : pool.filter(p => p !== victim).map(p => hero(p, ks, e.counter)).filter(Boolean).sort((a, b) => b.sc - a.sc).slice(0, 2).map(h => h.text);
    score += { ok: 1, hurt: -1, fail: -3 }[res];
    const cause = feats.filter(f => e.feat?.includes(f) || (FEATURE_W[f]?.[e.id] ?? 1) > 1);
    if ((origin?.w?.[e.id] ?? 1) > 1) cause.push(origin.title);
    chron.push({ m, kind: 'event', title: e.title, text: e.text.replace('{exile}', exile || 'изгнанник'), force, res, result, heroes, items: used.filter(c => inBunker.has(c)), cause, victim: victim?.name || null });
    reasons.push({ ok: res === 'ok' ? true : res === 'hurt' ? null : false, ev: true, text: `${e.title} (${force}): ${result}${used.length ? ' Помогло: ' + used.join(', ') + '.' : ''}` });
  }
  const rest = live.filter(p => !lost.has(p.id));

  // 3в. нейтральные эпизоды — на счёт не влияют
  const cat = st.catastrophe?.title;
  const cardOf = (p, list) => PERSON_CATS.map(c => p.cards[c]).find(t => t && (list.includes(t) || list.includes(base(t))));
  let cand = EPISODES.filter(x => !(x.nofam && pk === 'family') && !(x.hard && pk !== 'hardcore') && (!x.cat || x.cat === cat) && !(x.m >= M * 0.95) && !evs.some(v => v.id === x.noEv))
    .map(x => ({ x, who: x.who ? live.filter(p => cardOf(p, x.who)) : [], feat: !!x.feat?.some(f => feats.includes(f)) }))
    .filter(c => !(c.x.who || c.x.feat) || c.who.length || c.feat);
  const weight = c => c.x.cat ? 4 : c.x.who || c.x.feat ? 3 : 1;
  for (let n = Math.max(2, Math.min(4, 6 - evs.length)); n > 0 && cand.length;) {
    let r = Math.random() * cand.reduce((a, c) => a + weight(c), 0), i = 0;
    while (i < cand.length - 1 && (r -= weight(cand[i])) > 0) i++;
    const [c] = cand.splice(i, 1), x = c.x;
    const m = x.m ?? (x.at != null ? x.at * M : at(0.08, 0.92));
    const now = aliveAt(m), heroes = c.who.filter(p => now.includes(p));
    if (!now.length || (c.who.length && !heroes.length && !c.feat)) continue;
    const p = choose(heroes.length ? heroes : now);
    chron.push({ m, kind: 'episode', title: x.title, text: fill(x.text, p, { item: heroes.length ? base(cardOf(p, x.who)) : '', alt: x.alt && pick(x.alt) }), res: 'neutral' });
    n--;
  }

  // 4. обуза и мораль
  if ((sum.burden || 0) >= 1) { const b = Math.min(3, Math.round(sum.burden / 3)); if (b) { score -= b; add(false, `Обуза для группы: старики, увечья, слабость (−${b})`); } }
  const mood = (sum.morale || 0) + (sum.psych || 0) - (sum.conflict || 0);
  if (mood < 0) { score -= 2; add(false, `Ссоры и упадок духа (конфликты перевешивают на ${Math.round(-mood * 10) / 10})`); }
  else if (mood >= 3) { score += 1; add(true, 'Крепкий дух команды'); }

  // 5. продолжение рода — только среди доживших до выхода
  const fertile = (p, male) => { const b = bios.get(p.id); return b.male === male && !b.infertile && b.age <= (male ? 65 : 45) && (!b.orient || /^гетеро|^бисексуал/.test(b.orient)); };
  const pregnant = rest.filter(p => bios.get(p.id).pregnant);
  const pair = rest.some(p => fertile(p, true)) && rest.some(p => fertile(p, false));
  const born = birthRes ? birthRes !== 'fail' : pregnant.length > 0 && (hasMed || (sum.birth || 0) > 0);
  const rod = pair || born;
  if (pair) { score += 2; add(true, 'Есть пара, способная завести детей — род продолжится'); }
  else if (born) { score += 1; add(true, birthRes ? 'Родился ребёнок — в бункере новый житель' : `Беременность (${pregnant.map(p => p.name).join(', ')}) — родится новый житель`); }
  else if (pregnant.length && !birthRes) add(false, `${pregnant.map(p => p.name).join(', ')}: без медика роды под угрозой`);
  if (!rod) { if (years >= 3) { score -= 2; add(false, `Пары для продолжения рода нет, а сидеть ${years} лет`); } else add(null, 'Пары для продолжения рода нет'); }

  return done(!rest.length || score < -5 ? 'dead' : score < 1 ? 'losses' : !rod ? 'norod' : 'revived', rest);
}

// смена ведущего (передача роли или замена пропавшего): новый ведущий играет, старый-наблюдатель выбывает
export function takeOver(st, pid) {
  const nu = P(st, pid);
  if (!nu) throw err('Нет такого игрока');
  if (!st.hostPlays) { st.players = st.players.filter(p => p.id !== st.hostId); st.hostPlays = true; }
  st.hostId = pid;
  st.epoch = (st.epoch || 0) + 1;
  resume(st);
  log(st, `Новый ведущий: ${nu.name}`);
}

// добровольный уход: багаж остаётся в бункере, в счёт изгнаний раунда не идёт
function leave(st, t) {
  t.alive = false;
  for (const k in t.revealed) t.revealed[k] = true;
  st.order = st.order.filter(id => id !== t.id);
  if (st.vote) { st.vote.candidates = st.vote.candidates.filter(id => id !== t.id); delete st.vote.votes[t.id]; }
  if (t.cards.baggage) { st.bunker.features.splice(st.bunker.open, 0, t.cards.baggage); st.bunker.open++; }
  log(st, `${t.name} покидает бункер${t.cards.baggage ? `, оставив «${t.cards.baggage}»` : ''}`);
  if (alive(st).length <= capacity(st)) finish(st);
  else if (st.stage === 'vote') maybeCloseVote(st);
}

function exileManual(st, t) {
  t.alive = false;
  if (st.settings.revealOnExile) for (const k in t.revealed) t.revealed[k] = true;
  st.order = st.order.filter(id => id !== t.id);
  if (st.vote) { st.vote.candidates = st.vote.candidates.filter(id => id !== t.id); delete st.vote.votes[t.id]; }
  st.kicked++;
  log(st, `Ведущий изгнал: ${t.name}`);
  onExiled(st, t);
  if (alive(st).length <= capacity(st)) finish(st);
  else if (st.stage === 'vote') maybeCloseVote(st);
}

// ---------- представление для игрока ----------
// пока события не раскрыты, вердикт скрыт
function reportView(st) {
  const rp = st.report; if (!rp) return null;
  const ev = rp.events || [], shown = st.eventsShown ?? ev.length + 1;
  const events = ev.slice(0, shown);
  return shown <= ev.length ? { pending: true, events, total: ev.length } : { ...rp, events, total: ev.length };
}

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
    stage: st.stage, order: st.order, speaker: st.speaker, turnReveals: st.turnReveals || 0, revealsPerRound: perTurn(st), timerEnd: st.timerEnd, paused: !!st.paused, pausedLeft: st.pausedLeft ?? null,
    capacity: st.phase === 'lobby' ? null : capacity(st), aliveCount: alive(st).length,
    vote: st.vote ? {
      candidates: st.vote.candidates, isRevote: st.vote.isRevote,
      voted: Object.keys(st.vote.votes), myVote: st.vote.votes[pid] || null,
      votes: omniscient ? st.vote.votes : null,
    } : null,
    lastResult: st.lastResult,
    catastrophe: st.catastrophe,
    bunker: st.bunker ? { area: st.bunker.area, months: st.bunker.months, origin: st.bunker.origin || null, features: st.bunker.features.slice(0, st.bunker.open), total: st.bunker.features.length } : null,
    threat: (st.phase === 'final' || omniscient) ? st.threat : null,
    startCount: st.startCount || null,
    report: st.phase === 'final' ? reportView(st) : null,
  };
}
