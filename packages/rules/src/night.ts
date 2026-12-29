// A bingo night: the caller, the players' cards, claims and points. Pure state plus a clock that's passed in, so the
// server owns every ball and tests can play a whole night in a blink.
//
//   intro -> calling -> claim -> others ("Any other bingos?") -> won -> the next game, or over
//
// A claim stops the balls. A bad one sends everyone back to calling with the same ball still waiting in the cradle.
import {
  CARD_PATTERNS, PATTERNS, TICKET_PATTERNS, closest, deal, range, seeded, share, shuffle, verifyBest,
  type Balls, type Card, type PatternKey, type Rand, type Verdict,
} from './bingo.js';
import { tidy } from './filter.js';

export const MAX_SEATS = 20;
export const MAX_CARDS = 6;
export const MAX_GAMES = 10;

export const INKS = {
  pink: '#ff2f7d', aqua: '#12b8b0', orange: '#ff7a1a', green: '#3fae3a', blue: '#2f6bff', purple: '#9a4dff', red: '#e5262f', gold: '#e0a400',
} as const;
export type Ink = keyof typeof INKS;
export const INK_KEYS = Object.keys(INKS) as Ink[];
export const STAMPS = { dot: 'Dot', star: 'Star', heart: 'Heart', paw: 'Paw', bolt: 'Bolt' } as const;
export type Stamp = keyof typeof STAMPS;

export type Pace = 'slow' | 'normal' | 'fast';
export const PACES: Record<Pace, { name: string; seconds: number }> = {
  slow: { name: 'Easy', seconds: 15 }, normal: { name: 'Normal', seconds: 12 }, fast: { name: 'Quick', seconds: 9 },
};

export interface TableSettings {
  name: string;
  /** Friends can find and join the table; otherwise invite only. */
  open: boolean;
  balls: Balls;
  /** 75-ball: one game per pattern, in this order. */
  games: PatternKey[];
  /** 90-ball: how many games. Each pays one line, two lines and a full house on the same tickets. */
  tickets: number;
  /** Cards or tickets each. */
  cards: number;
  pace: Pace;
  /** Stamp called numbers for everyone. */
  autoDaub: boolean;
  /** Light up called numbers on your own cards. */
  glow: boolean;
  /** The last number called has to be part of the bingo. */
  lastNumber: boolean;
  /** Mark who is one number away. */
  showNear: boolean;
}

export const DEFAULT_SETTINGS: TableSettings = {
  name: '', open: true, balls: 75, games: ['line', 'stamp', 'x', 'crazyL', 'blackout'], tickets: 2, cards: 3, pace: 'normal',
  autoDaub: false, glow: false, lastNumber: false, showNear: true,
};

const whole = (v: unknown, lo: number, hi: number, d: number) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Math.round(Number(v)))) : d);

export function sanitizeSettings(s?: Partial<TableSettings> | null): TableSettings {
  const o = (s && typeof s === 'object' ? s : {}) as Partial<TableSettings>, d = DEFAULT_SETTINGS;
  const flag = (k: 'open' | 'autoDaub' | 'glow' | 'lastNumber' | 'showNear') => (typeof o[k] === 'boolean' ? o[k]! : d[k]);
  const games = (Array.isArray(o.games) ? o.games : []).filter((k, i, a) => CARD_PATTERNS.includes(k) && a.indexOf(k) === i).slice(0, MAX_GAMES);
  return {
    name: tidy(o.name ?? '', 28), open: flag('open'), balls: Number(o.balls) === 90 ? 90 : 75, games: games.length ? games : [...d.games],
    tickets: whole(o.tickets ?? d.tickets, 1, 4, d.tickets), cards: whole(o.cards ?? d.cards, 1, MAX_CARDS, d.cards),
    pace: o.pace && Object.hasOwn(PACES, o.pace) ? o.pace : d.pace,
    autoDaub: flag('autoDaub'), glow: flag('glow'), lastNumber: flag('lastNumber'), showNear: flag('showNear'),
  };
}

export interface Round { key: PatternKey; /** 1-based game number, out of `of`. */ game: number; of: number; /** New cards and all the balls back in the machine. */ fresh: boolean }
export const roundsOf = (s: TableSettings): Round[] => (s.balls === 75
  ? s.games.map((key, i) => ({ key, game: i + 1, of: s.games.length, fresh: true }))
  : range(1, s.tickets).flatMap(game => TICKET_PATTERNS.map((key, i) => ({ key, game, of: s.tickets, fresh: i === 0 }))));

/* ------------------------------------------------------------------ timing */
const INTRO_MS = 3300, OTHERS_MS = 5000, WON_MS = 9000, LAST_CALL_MS = 10_000;
/** How the caller reads a card back: a hush, then the numbers one by one, then the verdict. The screens follow the same clock. */
export const CLAIM_HUSH_MS = 900;
export const claimStepMs = (squares: number) => (squares > 10 ? 130 : 330);
export const verdictMs = (ok: boolean) => (ok ? 1700 : 3200);

export type Phase = 'intro' | 'calling' | 'claim' | 'others' | 'won' | 'over';

export interface NightPlayer { id: string; name: string; bot: boolean; kid: boolean; ink: Ink; stamp: Stamp }
export interface Claim extends Verdict { seat: number; card: number; at: number }
export interface SeatStats { bingos: number; blackouts: number; falseCalls: number; /** Fewest balls it took, 0 before a first bingo. */ fastest: number }

export interface Night {
  settings: TableSettings;
  seed: number;
  /** Multiplies every timer; tests set this low. */
  speed: number;
  players: NightPlayer[];
  rounds: Round[];
  r: number;
  phase: Phase;
  /** When the phase (or the wait for the next ball) began and when it ends. */
  at: number;
  until: number;
  /** Goes up with every fresh deal. */
  deal: number;
  cards: Card[][];
  daubs: Set<number>[][];
  order: number[];
  /** Balls still in the machine, in the order they will come out. Never sent to anyone. */
  bag: number[];
  /** The ball waiting in the cradle: the next one called, whatever happens. */
  next: number | null;
  claim: Claim | null;
  queue: number[];
  winners: number[];
  /** Every ball is out and nobody has called it yet. */
  lastCall: boolean;
  /** Points each winner got, once a game is paid. */
  paid: number;
  points: number[];
  won: PatternKey[][];
  stats: SeatStats[];
  /** Each seat's card nearest to winning. */
  near: { card: number; away: number }[];
  /** When a computer (or a covered seat) will notice its bingo. 0: nothing to notice. */
  botAt: number[];
  /** The ball count at a player's last wrong claim: they wait for another ball before the next one. */
  wrongAt: number[];
  startedAt: number;
  endedAt: number;
  rand: Rand;
}

export type Action = { t: 'daub'; card: number; i: number } | { t: 'claim' };

export function createNight(settings: TableSettings, players: NightPlayer[], seed: number, now: number, speed = 1): Night {
  const zero = () => players.map(() => 0);
  const n: Night = {
    settings, seed, speed, players, rounds: roundsOf(settings), r: -1, phase: 'intro', at: now, until: now, deal: 0, cards: [], daubs: [], order: [], bag: [], next: null,
    claim: null, queue: [], winners: [], lastCall: false, paid: 0, points: zero(), won: players.map(() => []),
    stats: players.map(() => ({ bingos: 0, blackouts: 0, falseCalls: 0, fastest: 0 })), near: [], botAt: zero(), wrongAt: players.map(() => -1),
    startedAt: now, endedAt: 0, rand: seeded(seed),
  };
  startRound(n, now);
  return n;
}

export const round = (n: Night) => n.rounds[n.r];
const enter = (n: Night, phase: Phase, now: number, ms: number) => { n.phase = phase; n.at = now; n.until = now + ms * n.speed; };

function startRound(n: Night, now: number) {
  n.r++;
  n.winners = []; n.queue = []; n.claim = null; n.lastCall = false; n.paid = 0;
  n.botAt.fill(0); n.wrongAt.fill(-1);
  if (round(n).fresh) {
    n.deal++;
    let no = 100 + Math.floor(n.rand() * 800);
    n.cards = n.players.map(() => deal(n.settings.balls, n.settings.cards, n.rand).map(c => ({ ...c, no: no++ })));
    n.daubs = n.cards.map(cs => cs.map(c => new Set(c.n.flatMap((v, i) => (v === 0 ? [i] : [])))));
    n.order = [];
    n.bag = shuffle(range(1, n.settings.balls), n.rand);
    n.next = n.bag.shift() ?? null;
  }
  lookOver(n);
  enter(n, 'intro', now, INTRO_MS);
}

/** Find everyone's nearest card. */
function lookOver(n: Night) {
  const called = new Set(n.order), { key } = round(n);
  n.near = n.cards.map(cs => cs.map((c, card) => ({ card, away: closest(c, key, called).missing.length })).sort((a, b) => a.away - b.away)[0]);
}

const has = (n: Night, seat: number) => verifyBest(n.cards[seat], round(n).key, n.order, n.settings.lastNumber).ok;

/** Computers and covered seats notice a bingo after a short pause, so a quick person can beat them to it. */
function wakeBots(n: Night, now: number, auto: (seat: number) => boolean) {
  const spare = Math.max(300, Math.min(1700, PACES[n.settings.pace].seconds * 1000 - 1700));
  n.players.forEach((_, s) => {
    n.botAt[s] = auto(s) && !n.winners.includes(s) && n.near[s].away === 0 && has(n, s) ? now + (900 + Math.random() * spare) * n.speed : 0;
  });
}

function call(n: Night, now: number, auto: (seat: number) => boolean) {
  const ball = n.next;
  if (ball === null) { n.lastCall = true; enter(n, 'others', now, LAST_CALL_MS); return wakeBots(n, now, auto); }
  n.order.push(ball);
  n.next = n.bag.shift() ?? null;
  n.players.forEach((_, s) => { if (n.settings.autoDaub || auto(s)) n.cards[s].forEach((c, k) => { const i = c.n.indexOf(ball); if (i >= 0) n.daubs[s][k].add(i); }); });
  lookOver(n);
  enter(n, 'calling', now, PACES[n.settings.pace].seconds * 1000);
  wakeBots(n, now, auto);
}

/** Stop the balls and read this player's card back. */
function readBack(n: Night, seat: number, now: number) {
  const v = verifyBest(n.cards[seat], round(n).key, n.order, n.settings.lastNumber);
  const squares = v.shape.filter(i => n.cards[seat][v.card].n[i]).length;
  n.claim = { ...v, seat, at: now };
  n.botAt.fill(0);
  enter(n, 'claim', now, CLAIM_HUSH_MS + squares * claimStepMs(squares) + verdictMs(v.ok));
}

function settle(n: Night, now: number, auto: (seat: number) => boolean) {
  const c = n.claim!;
  n.claim = null;
  if (c.ok) {
    const st = n.stats[c.seat], { key } = round(n);
    n.winners.push(c.seat);
    st.bingos++;
    if (key === 'blackout' || key === 'house') st.blackouts++;
    st.fastest = st.fastest ? Math.min(st.fastest, n.order.length) : n.order.length;
  } else {
    n.stats[c.seat].falseCalls++;
    n.wrongAt[c.seat] = n.order.length;
  }
  const again = n.queue.shift();
  if (again !== undefined) return readBack(n, again, now);
  if (n.winners.length === n.players.length) return pay(n, now);
  if (n.winners.length || n.lastCall) enter(n, 'others', now, OTHERS_MS);
  else enter(n, 'calling', now, 1200); // the ball in the cradle is still the next one
  wakeBots(n, now, auto);
}

function pay(n: Night, now: number) {
  const { key } = round(n);
  n.paid = n.winners.length ? share(PATTERNS[key].points, n.winners.length) : 0;
  for (const s of n.winners) { n.points[s] += n.paid; n.won[s].push(key); }
  n.botAt.fill(0);
  enter(n, 'won', now, WON_MS);
}

function moveOn(n: Night, now: number) {
  if (n.r < n.rounds.length - 1) return startRound(n, now);
  enter(n, 'over', now, 0);
  n.endedAt = now;
}

/** Advance the clock. auto(seat): a computer plays this seat. True when something changed. */
export function tick(n: Night, now: number, auto: (seat: number) => boolean): boolean {
  if (n.phase === 'over') return false;
  if (n.phase === 'calling' || n.phase === 'others') {
    const s = n.botAt.findIndex(t => t && now >= t);
    if (s >= 0) { n.botAt[s] = 0; if (auto(s) && claim(n, s, now).ok) return true; }
  }
  if (now < n.until) return false;
  switch (n.phase) {
    case 'intro': enter(n, 'calling', now, round(n).fresh ? 300 : 2500); wakeBots(n, now, auto); break;
    case 'calling': call(n, now, auto); break;
    case 'claim': settle(n, now, auto); break;
    case 'others': pay(n, now); break;
    case 'won': moveOn(n, now); break;
  }
  return true;
}

/** Nobody is here to play: push every timer back. */
export function hold(n: Night, ms: number) {
  n.at += ms; n.until += ms;
  if (n.claim) n.claim.at += ms;
  n.botAt = n.botAt.map(t => t && t + ms);
}

/** The host moves on from the winner's screen without waiting. */
export function skip(n: Night, now: number): boolean {
  if (n.phase !== 'won') return false;
  moveOn(n, now);
  return true;
}

export interface Reply { ok: boolean; error?: string; /** Others need to see it. */ news?: boolean }

function claim(n: Night, seat: number, now: number): Reply {
  if (n.winners.includes(seat)) return { ok: false, error: 'You already won this one' };
  if (n.wrongAt[seat] === n.order.length) return { ok: false, error: 'Wait for the next ball before you call again' };
  if (n.phase === 'claim') {
    if (n.claim!.seat === seat || n.queue.includes(seat)) return { ok: false };
    n.queue.push(seat);
    return { ok: true, news: true };
  }
  if (n.phase !== 'calling' && n.phase !== 'others') return { ok: false, error: 'No balls are being called right now' };
  if (!n.order.length) return { ok: false, error: 'No balls have been called yet' };
  readBack(n, seat, now);
  return { ok: true, news: true };
}

export function act(n: Night, seat: number, a: Action | null | undefined, now: number): Reply {
  if (!n.players[seat] || n.phase === 'over') return { ok: false };
  if (a?.t === 'claim') return claim(n, seat, now);
  if (a?.t !== 'daub') return { ok: false };
  const card = n.cards[seat][a.card], v = card?.n[a.i];
  if (v === undefined || v === null) return { ok: false };
  if (v && !n.order.includes(v)) return { ok: false, error: 'That number has not been called' };
  n.daubs[seat][a.card].add(a.i);
  return { ok: true };
}

/** Points decide the night, then games won. A tie is a tie. */
export function standings(n: Night) {
  const rows = n.players.map((_, seat) => ({ seat, points: n.points[seat], won: n.won[seat] })).sort((a, b) => b.points - a.points || b.won.length - a.won.length || a.seat - b.seat);
  let place = 0;
  return rows.map((r, i) => {
    const up = rows[i - 1];
    if (!up || up.points !== r.points || up.won.length !== r.won.length) place = i + 1;
    return { ...r, place };
  });
}
export type Standing = ReturnType<typeof standings>[number];

/* ------------------------------------------------------------------ what each screen gets */
export interface NightView {
  /** A different number for every night at this table. */
  id: number;
  balls: Balls;
  deal: number;
  round: Round;
  r: number;
  rounds: number;
  phase: Phase;
  at: number;
  until: number;
  speed: number;
  order: number[];
  /** The ball in the cradle. In a hall everyone can see it too; it doesn't count until it's called. */
  next: number | null;
  claim: (Omit<Claim, 'card'> & { card: Card; daubs: number[] }) | null;
  queue: number[];
  winners: number[];
  paid: number;
  lastCall: boolean;
  players: { id: string; name: string; bot: boolean; ink: Ink; stamp: Stamp; points: number; won: PatternKey[]; /** The card on their stand. */ card: Card; near: boolean }[];
  mine: { cards: Card[]; daubs: number[][]; canClaim: boolean } | null;
  standings: Standing[] | null;
}

export function viewFor(n: Night, seat: number | null): NightView {
  const near = n.settings.showNear;
  return {
    id: n.startedAt, balls: n.settings.balls, deal: n.deal, round: round(n), r: n.r, rounds: n.rounds.length, phase: n.phase, at: n.at, until: n.until, speed: n.speed, order: n.order, next: n.next,
    claim: n.claim && { ...n.claim, card: n.cards[n.claim.seat][n.claim.card], daubs: [...n.daubs[n.claim.seat][n.claim.card]] },
    queue: n.queue, winners: n.winners, paid: n.paid, lastCall: n.lastCall,
    // Someone who has it but hasn't noticed looks the same as someone who is one away.
    players: n.players.map((p, s) => ({ id: p.id, name: p.name, bot: p.bot, ink: p.ink, stamp: p.stamp, points: n.points[s], won: n.won[s], card: n.cards[s][near ? n.near[s].card : 0], near: near && n.near[s].away <= 1 })),
    mine: seat === null ? null : {
      cards: n.cards[seat], daubs: n.daubs[seat].map(d => [...d]),
      canClaim: ['calling', 'others', 'claim'].includes(n.phase) && n.order.length > 0 && !n.winners.includes(seat) && !n.queue.includes(seat) && n.claim?.seat !== seat && n.wrongAt[seat] !== n.order.length,
    },
    standings: n.phase === 'over' ? standings(n) : null,
  };
}

/** Rough length of a night in minutes, by playing the balls a few times over. */
export function estimateMinutes(s: TableSettings, players: number, runs = 12): number {
  const r = seeded(7);
  let balls = 0;
  for (let q = 0; q < runs; q++) {
    let cards: Card[] = [], bag: number[] = [], called = new Set<number>();
    for (const g of roundsOf(s)) {
      if (g.fresh) { cards = range(1, players).flatMap(() => deal(s.balls, s.cards, r)); bag = shuffle(range(1, s.balls), r); called = new Set(); }
      while (bag.length && !cards.some(c => !closest(c, g.key, called).missing.length)) { called.add(bag.pop()!); balls++; }
    }
  }
  return Math.max(1, Math.round((balls / runs * PACES[s.pace].seconds + roundsOf(s).length * 25) / 60));
}
