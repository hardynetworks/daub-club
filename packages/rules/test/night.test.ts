import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS, INK_KEYS, act, createNight, estimateMinutes, hold, roundsOf, sanitizeSettings, skip, standings, tick, verify, viewFor,
  type Night, type NightPlayer, type TableSettings,
} from '../src/index.js';

const people = (n: number, bots = false): NightPlayer[] => Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `P${i}`, bot: bots, kid: false, ink: INK_KEYS[i % 8], stamp: 'dot' }));
const night = (s: Partial<TableSettings>, n = 4, seed = 5) => createNight({ ...DEFAULT_SETTINGS, ...s }, people(n), seed, 0);
const nobody = () => false, everybody = () => true;
/** Run the clock until `stop`, in 100 ms steps. */
function until(n: Night, now: number, stop: () => boolean, auto = nobody) {
  for (let k = 0; k < 200_000 && !stop(); k++) { now += 100; tick(n, now, auto); }
  expect(stop()).toBe(true);
  return now;
}
const seatWithBingo = (n: Night) => n.cards.findIndex(cs => cs.some(c => verify(c, n.rounds[n.r].key, n.order).ok));

describe('a night', () => {
  it('computers play a whole 75-ball night, and the points add up', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const n = night({}, 6, seed);
      until(n, 0, () => n.phase === 'over', everybody);
      expect(n.won.flat().length).toBeGreaterThanOrEqual(5);
      expect(n.points.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(100 + 100 + 150 + 150 + 300);
      expect(standings(n)[0].place).toBe(1);
      expect(n.stats.reduce((a, s) => a + s.falseCalls, 0)).toBe(0);
    }
  });
  it('a 90-ball game pays three prizes on the same tickets', () => {
    const n = night({ balls: 90, tickets: 1, cards: 6 }, 5);
    expect(roundsOf(n.settings).map(r => r.key)).toEqual(['one', 'two', 'house']);
    let t = until(n, 0, () => n.r === 1, everybody);
    expect(n.deal).toBe(1);
    const called = n.order.length;
    t = until(n, t, () => n.phase === 'over', everybody);
    expect(n.deal).toBe(1);
    expect(n.order.length).toBeGreaterThanOrEqual(called);
    expect(new Set(n.order).size).toBe(n.order.length);
  });
  it('a wrong call stops the game, then the ball in the cradle is still the next one', () => {
    const n = night({ games: ['blackout'] });
    let t = until(n, 0, () => n.order.length === 3);
    const waiting = n.next;
    expect(act(n, 2, { t: 'claim' }, t)).toMatchObject({ ok: true });
    expect(n.phase).toBe('claim');
    expect(viewFor(n, 0).claim).toMatchObject({ seat: 2, ok: false, why: 'missing' });
    t = until(n, t, () => n.phase === 'calling');
    expect(n.next).toBe(waiting);
    expect(act(n, 2, { t: 'claim' }, t).error).toContain('next ball');
    until(n, t, () => n.order.length === 4);
    expect(n.order[3]).toBe(waiting);
    expect(n.stats[2].falseCalls).toBe(1);
  });
  it('a real bingo wins after "any other bingos?", with ink or without', () => {
    const n = night({ games: ['line'] });
    let t = until(n, 0, () => n.order.length > 0 && seatWithBingo(n) >= 0);
    const s = seatWithBingo(n);
    expect(act(n, s, { t: 'claim' }, t).ok).toBe(true);
    t = until(n, t, () => n.phase === 'others');
    expect(n.winners).toEqual([s]);
    expect(act(n, s, { t: 'claim' }, t).ok).toBe(false);
    t = until(n, t, () => n.phase === 'won');
    expect(n.points[s]).toBe(100);
    expect(skip(n, t)).toBe(true);
    expect(n.phase).toBe('over');
    expect(viewFor(n, null).standings![0]).toMatchObject({ seat: s, place: 1 });
  });
  it('two people who call at the same moment are both checked, and split the points', () => {
    const n = night({ games: ['line'], cards: 1 }, 2);
    n.cards[1] = n.cards[0].map(c => ({ ...c }));
    let t = until(n, 0, () => seatWithBingo(n) >= 0);
    act(n, 0, { t: 'claim' }, t);
    expect(act(n, 1, { t: 'claim' }, t).ok).toBe(true);
    expect(n.queue).toEqual([1]);
    t = until(n, t, () => n.phase === 'won');
    expect(n.points).toEqual([50, 50]);
    expect(standings(n).map(x => x.place)).toEqual([1, 1]);
  });
  it('a bad call does not cost the person queued behind it', () => {
    const n = night({ games: ['line'], cards: 1 }, 3);
    let t = until(n, 0, () => seatWithBingo(n) >= 0);
    const good = seatWithBingo(n), bad = [0, 1, 2].find(s => !n.cards[s].some(c => verify(c, 'line', n.order).ok))!;
    act(n, bad, { t: 'claim' }, t); act(n, good, { t: 'claim' }, t);
    t = until(n, t, () => n.phase === 'won');
    expect(n.winners).toEqual([good]);
  });
  it('nobody calls: every ball comes out, there is a last call, and the night goes on', () => {
    const n = night({ games: ['line', 'x'] });
    let t = until(n, 0, () => n.lastCall);
    expect(n.order.length).toBe(75);
    t = until(n, t, () => n.phase === 'won');
    expect(n.paid).toBe(0);
    until(n, t, () => n.r === 1);
    expect(n.order.length).toBe(0);
  });
  it('someone can still win on the last call', () => {
    const n = night({ games: ['blackout'] });
    let t = until(n, 0, () => n.lastCall);
    expect(act(n, 1, { t: 'claim' }, t).ok).toBe(true);
    until(n, t, () => n.phase === 'won');
    expect(n.points[1]).toBe(300);
  });
  it('only called numbers can be stamped', () => {
    const n = night({}, 1);
    const c = n.cards[0][0], t = until(n, 0, () => c.n.some(v => v && n.order.includes(v)));
    const on = c.n.findIndex(v => v && n.order.includes(v)), off = c.n.findIndex(v => v && !n.order.includes(v));
    expect(act(n, 0, { t: 'daub', card: 0, i: on }, t).ok).toBe(true);
    expect(act(n, 0, { t: 'daub', card: 0, i: off }, t).ok).toBe(false);
    expect(act(n, 0, { t: 'daub', card: 9, i: 0 }, t).ok).toBe(false);
    expect(viewFor(n, 0).mine!.daubs[0].sort()).toEqual([12, on].sort());
  });
  it('views never carry the balls to come, or other people’s hands', () => {
    const n = night({});
    until(n, 0, () => n.order.length === 5);
    const v = viewFor(n, 1), text = JSON.stringify(v);
    expect(text).not.toContain('bag');
    expect(text).not.toContain('seed');
    expect(v.mine!.cards).toBe(n.cards[1]);
    expect(viewFor(n, null).mine).toBeNull();
  });
  it('waits while nobody is here', () => {
    const n = night({});
    tick(n, 1000, nobody);
    hold(n, 60_000);
    expect(tick(n, 60_000, nobody)).toBe(false);
  });
  it('cleans up settings from outside', () => {
    const s = sanitizeSettings({ balls: 12 as any, games: ['x', 'x', 'house', 'nope'] as any, cards: 99, tickets: -4, pace: 'warp' as any, glow: 'yes' as any });
    expect(s).toMatchObject({ balls: 75, games: ['x'], cards: 6, tickets: 1, pace: 'normal', glow: false });
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({ pace: 'toString' as any }).pace).toBe('normal');
  });
  it('a default night takes a sensible time', () => {
    const m = estimateMinutes(DEFAULT_SETTINGS, 8);
    expect(m).toBeGreaterThan(5); expect(m).toBeLessThan(60);
  });
});
