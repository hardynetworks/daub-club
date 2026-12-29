import { describe, expect, it } from 'vitest';
import { CARD_PATTERNS, PATTERNS, card75, closest, column, range, seeded, share, strip90, verify, verifyBest, type Card } from '../src/index.js';

const r = seeded(3);

describe('cards', () => {
  it('75-ball cards keep every column in its range, with a free centre and no repeats', () => {
    for (let k = 0; k < 2000; k++) {
      const c = card75(r), nums = c.n.filter(Boolean) as number[];
      expect(c.n[12]).toBe(0);
      expect(new Set(nums).size).toBe(24);
      c.n.forEach((v, i) => v && expect(column(v, 75)).toBe(i % 5));
    }
  });
  it('a 90-ball strip uses every number once, on six proper tickets', () => {
    for (let k = 0; k < 500; k++) {
      const strip = strip90(r);
      expect(strip.length).toBe(6);
      expect(strip.flatMap(c => c.n.filter(v => v !== null)).sort((a, b) => a! - b!)).toEqual(range(1, 90));
      for (const c of strip) {
        for (let y = 0; y < 3; y++) expect(c.n.slice(y * 9, y * 9 + 9).filter(v => v !== null).length).toBe(5);
        for (let x = 0; x < 9; x++) {
          const col = [0, 1, 2].map(y => c.n[y * 9 + x]).filter(v => v !== null) as number[];
          expect(col.length).toBeGreaterThan(0);
          expect(col).toEqual([...col].sort((a, b) => a - b));
          col.forEach(v => expect(column(v, 90)).toBe(x));
        }
      }
    }
  });
});

describe('patterns and claims', () => {
  const plain: Card = { balls: 75, w: 5, h: 5, no: 1, n: range(0, 24).map(i => (i === 12 ? 0 : (i % 5) * 15 + Math.floor(i / 5) + 1)) };
  const at = (...i: number[]) => i.map(k => plain.n[k]!).filter(Boolean);

  it('has the right number of shapes and squares', () => {
    const shapes = Object.fromEntries(CARD_PATTERNS.map(k => [k, PATTERNS[k].shapes.length]));
    expect(shapes).toMatchObject({ line: 12, hard: 8, corners: 1, stamp: 4, crazyL: 4, blackout: 1 });
    const squares = Object.fromEntries(CARD_PATTERNS.map(k => [k, PATTERNS[k].shapes[0].length]));
    expect(squares).toMatchObject({ line: 5, corners: 4, stamp: 4, x: 9, plus: 9, t: 9, crazyL: 9, diamond: 8, frame: 16, blackout: 25 });
  });
  it('the free space counts for a line, but not for the hard way', () => {
    const order = at(10, 11, 13, 14);
    expect(verify(plain, 'line', order).ok).toBe(true);
    expect(verify(plain, 'hard', order).ok).toBe(false);
  });
  it('checks called balls and names what is missing', () => {
    const v = verify(plain, 'corners', at(0, 4, 20));
    expect(v).toMatchObject({ ok: false, why: 'missing', missing: [24] });
  });
  it('the strict rule turns down a bingo missed on an earlier ball', () => {
    const order = [...at(0, 1, 2, 3, 4), 75];
    expect(verify(plain, 'line', order).ok).toBe(true);
    expect(verify(plain, 'line', order, true)).toMatchObject({ ok: false, why: 'late' });
    expect(verify(plain, 'line', order.slice(0, 5), true).ok).toBe(true);
  });
  it('reads back the card that has it, or the closest one', () => {
    const other = card75(seeded(9));
    expect(verifyBest([other, plain], 'line', at(0, 1, 2, 3, 4))).toMatchObject({ ok: true, card: 1 });
    expect(verifyBest([other, plain], 'corners', at(0, 4, 20)).card).toBe(1);
  });
  it('a full house ignores the blanks', () => {
    const t = strip90(r)[0];
    expect(closest(t, 'house', new Set()).missing.length).toBe(15);
    expect(verify(t, 'house', t.n.filter(Boolean) as number[]).ok).toBe(true);
  });
  it('splits evenly and rounds up', () => { expect([share(100, 3), share(300, 2), share(150, 1)]).toEqual([34, 150, 150]); });
});
