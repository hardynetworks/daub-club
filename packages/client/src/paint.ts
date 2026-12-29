// 2D painting shared by the 3D cards, the camera stands and the pages.
import { column, type Balls, type Card, type Stamp } from '@daub/rules';

export const COLS75 = ['#2563eb', '#dc2430', '#e9edf0', '#159447', '#f07c12'];
const COLS90 = ['#2563eb', '#dc2430', '#159447', '#f07c12', '#8b3fe0', '#0d9aa5', '#d6307f', '#8a5a2b', '#d3a006'];
export const ballColor = (n: number, balls: Balls) => (balls === 75 ? COLS75 : COLS90)[column(n, balls)];
export const FACE = '"Rubik", "Arial Black", sans-serif';
export interface Look {
  ink: string;
  stamp: Stamp;
}
export interface CardPaint {
  daubs?: Iterable<number>;
  ink?: string;
  stamp?: Stamp;
  /** Squares lit up because they were called. */ glow?: Set<number>;
  /** The winning shape, and squares read back as called or not. */ shape?: Set<number>;
  good?: Set<number>;
  bad?: Set<number>;
}
type Ctx = CanvasRenderingContext2D;

const line = (g: Ctx, i: number, x: number, y: number) => (i ? g.lineTo(x, y) : g.moveTo(x, y));
export function paintStamp(g: Ctx, kind: Stamp, x: number, y: number, r: number, ink: string) {
  g.save();
  g.translate(x, y);
  g.fillStyle = ink;
  g.globalAlpha = 0.74;
  g.globalCompositeOperation = 'multiply';
  const seed = (x * 13 + y * 7) % 17,
    poly = (n: number, a: number, b: number, o = -Math.PI / 2) => {
      g.beginPath();
      for (let i = 0; i < n * 2; i++) {
        const q = i % 2 ? b : a,
          t = o + (i * Math.PI) / n;
        line(g, i, q * Math.cos(t), q * Math.sin(t));
      }
      g.closePath();
      g.fill();
    };
  if (kind === 'star') {
    g.lineJoin = 'round';
    poly(5, r * 1.12, r * 0.58);
  } else if (kind === 'heart') {
    g.beginPath();
    g.moveTo(0, r * 0.95);
    g.bezierCurveTo(-r * 1.5, -r * 0.1, -r * 0.75, -r * 1.2, 0, -r * 0.42);
    g.bezierCurveTo(r * 0.75, -r * 1.2, r * 1.5, -r * 0.1, 0, r * 0.95);
    g.fill();
  } else if (kind === 'paw') {
    g.beginPath();
    g.ellipse(0, r * 0.34, r * 0.62, r * 0.5, 0, 0, 7);
    g.fill();
    for (const [a, b] of [
      [-0.72, -0.18],
      [-0.28, -0.66],
      [0.28, -0.66],
      [0.72, -0.18],
    ]) {
      g.beginPath();
      g.ellipse(a * r, b * r, r * 0.24, r * 0.3, a * 0.5, 0, 7);
      g.fill();
    }
  } else if (kind === 'bolt') {
    g.beginPath();
    [
      [0.25, -1.1],
      [-0.7, 0.2],
      [-0.1, 0.2],
      [-0.3, 1.1],
      [0.7, -0.25],
      [0.08, -0.25],
    ].forEach(([a, b], i) => line(g, i, a * r, b * r));
    g.closePath();
    g.fill();
  } else {
    g.beginPath();
    for (let i = 0; i <= 28; i++) {
      const t = (i / 28) * 6.2832,
        q = r * (0.96 + 0.05 * Math.sin(t * 5 + seed) + 0.03 * Math.sin(t * 9 + seed * 2));
      line(g, i, q * Math.cos(t), q * Math.sin(t));
    }
    g.fill();
    g.globalAlpha = 0.28;
    g.beginPath();
    g.arc(0, 0, r * 0.72, 0, 7);
    g.fill();
  }
  g.globalAlpha = 0.6;
  for (let i = 0; i < 3; i++) {
    const t = seed + i * 2.3;
    g.beginPath();
    g.arc(r * 1.16 * Math.cos(t), r * 1.16 * Math.sin(t), r * 0.07, 0, 7);
    g.fill();
  }
  g.restore();
}
export const cardSize = (c: Card): [number, number] => (c.balls === 75 ? [600, 700] : [1080, 400]);
// Where cell i sits on the card's painting: x, y, width, height.
export const cellBox = (c: Card, i: number): [number, number, number, number] =>
  c.balls === 75 ? [20 + (i % 5) * 112, 122 + ((i / 5) | 0) * 112, 112, 112] : [18 + (i % 9) * 116, 52 + ((i / 9) | 0) * 110, 116, 110];
export function paintCard(g: Ctx, c: Card, o: CardPaint = {}) {
  const [W, H] = cardSize(c),
    R = (x: number, y: number, w: number, h: number, r: number) => {
      g.beginPath();
      g.roundRect(x, y, w, h, r);
    };
  g.clearRect(0, 0, W, H);
  g.fillStyle = '#fffdf6';
  R(0, 0, W, H, 26);
  g.fill();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#14262b';
  if (c.balls === 75) {
    g.save();
    R(0, 0, W, H, 26);
    g.clip();
    g.fillRect(0, 0, W, 110);
    g.restore();
    [...'BINGO'].forEach((l, x) => {
      g.fillStyle = x === 2 ? '#fff' : ['#6ea0ff', '#ff6d76', '', '#4ed482', '#ffa24a'][x];
      g.font = '78px Bungee, ' + FACE;
      g.fillText(l, 20 + x * 112 + 56, 62);
    });
  } else {
    g.save();
    R(0, 0, W, H, 26);
    g.clip();
    g.fillRect(0, 0, W, 42);
    g.restore();
    g.fillStyle = '#fff';
    g.font = '700 24px ' + FACE;
    g.textAlign = 'left';
    g.fillText('Daub Club', 26, 23);
    g.textAlign = 'right';
    g.fillText('Ticket ' + c.no, W - 26, 23);
    g.textAlign = 'center';
  }
  c.n.forEach((n, i) => {
    const [x, y, w, h] = cellBox(c, i),
      on = o.shape && o.shape.has(i);
    if (n === null) {
      g.fillStyle = '#e6e2d6';
      g.fillRect(x, y, w, h);
    } else if (on) {
      g.fillStyle = '#fff0b8';
      g.fillRect(x, y, w, h);
    }
    if (o.glow && o.glow.has(i)) {
      g.fillStyle = '#ffe06a';
      g.fillRect(x + 3, y + 3, w - 6, h - 6);
    }
    g.strokeStyle = '#2b3b40';
    g.lineWidth = 3;
    g.strokeRect(x, y, w, h);
    if (n === null) return;
    if (n === 0) {
      g.fillStyle = '#14262b';
      g.font = '800 27px ' + FACE;
      g.fillText('FREE', x + w / 2, y + h / 2 - 8);
      g.font = '600 20px ' + FACE;
      g.fillText(`No. ${c.no}`, x + w / 2, y + h / 2 + 20);
    } else {
      g.fillStyle = '#101c20';
      g.font = `700 ${c.balls === 75 ? 66 : 62}px ${FACE}`;
      g.fillText(String(n), x + w / 2, y + h / 2 + 4);
    }
    if (o.good && o.good.has(i)) {
      g.strokeStyle = '#0f8f4a';
      g.lineWidth = 10;
      g.strokeRect(x + 7, y + 7, w - 14, h - 14);
    }
    if (o.bad && o.bad.has(i)) {
      g.strokeStyle = '#d3121f';
      g.lineWidth = 10;
      g.strokeRect(x + 7, y + 7, w - 14, h - 14);
    }
  });
  if (o.daubs)
    for (const i of o.daubs) {
      const [x, y, w, h] = cellBox(c, i);
      paintStamp(g, o.stamp ?? 'dot', x + w / 2, y + h / 2, 45, o.ink ?? '#ff2f7d');
    }
}
