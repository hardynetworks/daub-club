// Bingo itself: cards, patterns, claims and prizes. Pure functions; every random choice takes an `r` in [0, 1).

export type Balls = 75 | 90;
/** A card's squares in reading order: a number, 0 for the free space, null for a blank square on a 90-ball ticket. */
export interface Card { balls: Balls; w: number; h: number; n: (number | null)[]; no: number }
export type Rand = () => number;

export type PatternKey =
  | 'line' | 'hard' | 'corners' | 'stamp' | 'x' | 'plus' | 't' | 'crazyL' | 'diamond' | 'frame' | 'blackout'
  | 'one' | 'two' | 'house';
export interface Pattern { name: string; how: string; /** Any one of these shapes wins. */ shapes: number[][]; ticket: boolean; points: number }

export const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

/** Small seeded generator (mulberry32), so a whole night can be replayed from its seed. */
export function seeded(seed: number): Rand {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(list: T[], r: Rand): T[] {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Which column a number belongs to: B I N G O, or the tens on a 90-ball ticket (90 sits with the 80s). */
export const column = (n: number, balls: Balls) => (balls === 75 ? Math.floor((n - 1) / 15) : Math.min(8, Math.floor(n / 10)));
export const ballName = (n: number, balls: Balls) => (balls === 75 ? `${'BINGO'[column(n, 75)]} ${n}` : String(n));

/* ------------------------------------------------------------------ cards */
/** 75-ball: five columns of five (B 1-15, I 16-30, N 31-45, G 46-60, O 61-75) with a free centre. */
export function card75(r: Rand): Card {
  const cols = range(0, 4).map(c => shuffle(range(c * 15 + 1, c * 15 + 15), r).slice(0, 5));
  return { balls: 75, w: 5, h: 5, no: 0, n: range(0, 24).map(i => (i === 12 ? 0 : cols[i % 5][Math.floor(i / 5)])) };
}

/**
 * 90-ball: a strip of six 9 by 3 tickets that uses every number from 1 to 90 once. Each ticket has 15 numbers,
 * five to a row and one to three in every column, smallest at the top.
 */
export function strip90(r: Rand): Card[] {
  for (;;) {
    const counts = ticketColumns(r);
    if (!counts) continue;
    const layouts = counts.map(c => ticketLayout(c, r));
    if (layouts.some(l => !l)) continue;
    const pool = range(0, 8).map(x => shuffle(x === 0 ? range(1, 9) : x === 8 ? range(80, 90) : range(x * 10, x * 10 + 9), r));
    return layouts.map((at, t) => {
      const n: (number | null)[] = Array(27).fill(null);
      for (let x = 0; x < 9; x++) {
        const nums = pool[x].splice(0, counts[t][x]).sort((a, b) => a - b);
        for (let y = 0; y < 3; y++) if (at![y * 9 + x]) n[y * 9 + x] = nums.shift()!;
      }
      return { balls: 90, w: 9, h: 3, no: 0, n };
    });
  }
}

/** How many numbers each of the six tickets gets in each column: 15 a ticket, one to three a column. */
function ticketColumns(r: Rand): number[][] | null {
  const counts = range(0, 5).map(() => Array<number>(9).fill(1)), left = Array(6).fill(6);
  const extra = [3, 4, 4, 4, 4, 4, 4, 4, 5]; // numbers in the column (9, 10 ... 10, 11) beyond one per ticket
  for (const x of shuffle(range(0, 8), r)) {
    for (let k = 0; k < extra[x]; k++) {
      const t = shuffle(range(0, 5), r).filter(q => left[q] && counts[q][x] < 3).sort((a, b) => left[b] - left[a])[0];
      if (t === undefined) return null;
      counts[t][x]++; left[t]--;
    }
  }
  return left.some(Boolean) ? null : counts;
}

/** Which squares of one ticket hold a number, five to a row. */
function ticketLayout(count: number[], r: Rand): boolean[] | null {
  for (let go = 0; go < 200; go++) {
    const room = [5, 5, 5], at = Array<boolean>(27).fill(false);
    let good = true;
    for (const x of shuffle(range(0, 8), r).sort((a, b) => count[b] - count[a])) {
      for (const y of shuffle([0, 1, 2], r).sort((a, b) => room[b] - room[a]).slice(0, count[x])) {
        if (!room[y]) good = false;
        room[y]--; at[y * 9 + x] = true;
      }
    }
    if (good) return at;
  }
  return null;
}

export const deal = (balls: Balls, count: number, r: Rand): Card[] =>
  balls === 75 ? range(1, count).map(() => card75(r)) : shuffle(strip90(r), r).slice(0, count);

/* ------------------------------------------------------------------ patterns */
const picture = (s: string) => [...s.replace(/\s/g, '')].flatMap((c, i) => (c === '#' ? [i] : []));
const quarterTurn = (m: number[]) => m.map(i => (i % 5) * 5 + 4 - Math.floor(i / 5)).sort((a, b) => a - b);
function anyWayUp(m: number[]) {
  const out = [m];
  for (let i = 0; i < 3; i++) out.push(quarterTurn(out[i]));
  return out.filter((v, i) => out.findIndex(q => String(q) === String(v)) === i);
}
const ROWS = range(0, 4).map(y => range(0, 4).map(x => y * 5 + x));
const COLS = range(0, 4).map(x => range(0, 4).map(y => y * 5 + x));
const LINES = [...ROWS, ...COLS, [0, 6, 12, 18, 24], [4, 8, 12, 16, 20]];
const TICKET_ROWS = range(0, 2).map(y => range(0, 8).map(x => y * 9 + x));
const p = (name: string, how: string, points: number, shapes: number[][], ticket = false): Pattern => ({ name, how, points, shapes, ticket });

export const PATTERNS: Record<PatternKey, Pattern> = {
  line: p('Any line', 'Five in a row: across, down or corner to corner.', 100, LINES),
  hard: p('Hard way', 'Any line that does not use the free space.', 120, LINES.filter(l => !l.includes(12))),
  corners: p('Four corners', 'The four corner squares.', 120, [[0, 4, 20, 24]]),
  stamp: p('Postage stamp', 'A block of four in any corner.', 100, anyWayUp([3, 4, 8, 9])),
  x: p('Letter X', 'Both diagonals.', 150, [picture('#...# .#.#. ..#.. .#.#. #...#')]),
  plus: p('Plus sign', 'The middle row and the middle column.', 150, [picture('..#.. ..#.. ##### ..#.. ..#..')]),
  t: p('Letter T', 'The top row and the middle column.', 150, [picture('##### ..#.. ..#.. ..#.. ..#..')]),
  crazyL: p('Crazy L', 'One side row and one side column, turned any way.', 150, anyWayUp(picture('#.... #.... #.... #.... #####'))),
  diamond: p('Diamond', 'The eight squares that make a diamond.', 150, [picture('..#.. .#.#. #...# .#.#. ..#..')]),
  frame: p('Picture frame', 'All sixteen squares around the edge.', 200, [picture('##### #...# #...# #...# #####')]),
  blackout: p('Blackout', 'Every square on the card.', 300, [range(0, 24)]),
  one: p('One line', 'All five numbers on any row.', 100, TICKET_ROWS, true),
  two: p('Two lines', 'All ten numbers on any two rows of one ticket.', 150, [[0, 1], [0, 2], [1, 2]].map(q => q.flatMap(y => TICKET_ROWS[y])), true),
  house: p('Full house', 'All fifteen numbers on one ticket.', 300, [range(0, 26)], true),
};
export const CARD_PATTERNS = (Object.keys(PATTERNS) as PatternKey[]).filter(k => !PATTERNS[k].ticket);
export const TICKET_PATTERNS: PatternKey[] = ['one', 'two', 'house'];

/* ------------------------------------------------------------------ claims */
export interface Closest { shape: number[]; /** Squares of that shape whose number has not been called. */ missing: number[] }

/** The shape of a pattern this card is closest to finishing. Blanks and the free space never need a ball. */
export function closest(card: Card, key: PatternKey, called: ReadonlySet<number>): Closest {
  let best: Closest | null = null;
  for (const shape of PATTERNS[key].shapes) {
    const missing = shape.filter(i => card.n[i] && !called.has(card.n[i]!));
    if (!best || missing.length < best.missing.length) best = { shape, missing };
  }
  return best!;
}

export interface Verdict extends Closest { ok: boolean; why?: 'missing' | 'late' }

/**
 * A claim is checked against the balls that were called, never against the ink on the card.
 * lastOnly is the strict hall rule: the last number called has to be part of the bingo.
 */
export function verify(card: Card, key: PatternKey, order: number[], lastOnly = false): Verdict {
  const best = closest(card, key, new Set(order));
  if (best.missing.length) return { ok: false, why: 'missing', ...best };
  if (lastOnly && !closest(card, key, new Set(order.slice(0, -1))).missing.length) return { ok: false, why: 'late', ...best };
  return { ok: true, ...best };
}

/** The first of these cards that has it, else the nearest miss (that's the card the caller reads back). */
export function verifyBest(cards: Card[], key: PatternKey, order: number[], lastOnly = false): Verdict & { card: number } {
  const all = cards.map((c, card) => ({ card, ...verify(c, key, order, lastOnly) }));
  return all.find(v => v.ok) ?? all.sort((a, b) => a.missing.length - b.missing.length)[0];
}

/** Each winning player gets an equal share, rounded up so nobody loses a point to a fraction. */
export const share = (points: number, winners: number) => Math.ceil(points / Math.max(1, winners));

/** Family-friendly pick of the traditional 90-ball calls. */
export const NICKNAMES: Record<number, string> = {
  1: "Kelly's eye", 2: 'one little duck', 3: 'cup of tea', 4: 'knock at the door', 5: 'man alive', 6: 'half a dozen', 7: 'lucky seven', 8: 'garden gate',
  9: "doctor's orders", 11: 'legs eleven', 12: 'one dozen', 13: 'unlucky for some', 14: "Valentine's Day", 15: 'young and keen', 16: 'sweet sixteen',
  17: 'dancing queen', 18: 'coming of age', 20: 'one score', 21: 'key of the door', 22: 'two little ducks', 24: 'two dozen', 25: 'duck and dive',
  26: 'pick and mix', 27: 'gateway to heaven', 30: 'flirty thirty', 32: 'buckle my shoe', 39: 'steps', 40: 'life begins', 44: 'droopy drawers',
  45: 'halfway there', 50: 'half a century', 55: 'all the fives', 57: 'all the beans', 59: 'the Brighton line', 60: 'five dozen', 62: 'tickety-boo',
  66: 'clickety-click', 71: 'bang on the drum', 74: 'candy store', 76: 'trombones', 77: 'sunset strip', 83: 'time for tea', 84: 'seven dozen',
  85: 'staying alive', 87: 'Torquay in Devon', 88: 'two fat ladies', 89: 'nearly there', 90: 'top of the shop',
};
