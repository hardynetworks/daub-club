import { describe, expect, it } from 'vitest';
import { deal, seeded } from '@daub/rules';
import { ballColor, cardSize, cellBox } from '../src/paint.js';

describe('painted cards', () => {
  for (const balls of [75, 90] as const) {
    it(`keeps every ${balls}-ball square on the card and apart from the others`, () => {
      const card = deal(balls, 1, seeded(7))[0], [w, h] = cardSize(card), boxes = card.n.map((_, i) => cellBox(card, i));
      for (const [x, y, bw, bh] of boxes) {
        expect(x).toBeGreaterThanOrEqual(0); expect(y).toBeGreaterThanOrEqual(0);
        expect(x + bw).toBeLessThanOrEqual(w); expect(y + bh).toBeLessThanOrEqual(h);
      }
      expect(new Set(boxes.map(b => `${b[0]},${b[1]}`)).size).toBe(card.n.length);
    });
  }
  it('colors balls by their letter', () => {
    expect(ballColor(1, 75)).toBe(ballColor(15, 75));
    expect(ballColor(15, 75)).not.toBe(ballColor(16, 75));
    expect(ballColor(90, 90)).toBe(ballColor(80, 90));
  });
});
