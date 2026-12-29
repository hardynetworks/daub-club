// The night itself, in the 3D club: follows the server's caller ball by ball, marks your cards, and shows claims.
import {
  CLAIM_HUSH_MS, INKS, NICKNAMES, PATTERNS, ballName, claimStepMs, closest,
  type Action, type NightView, type PatternKey, type SeatInfo, type TableView,
} from '@daub/rules';
import { bridge } from './launcher-bridge.js';
import { ballColor, cardSize, paintCard } from './paint.js';
import { face, person, refresh, type Person } from './people.js';
import { prefs } from './prefs.js';
import { createClub, type Club, type HandCard, type Zones } from './scene.js';
import { hush, say, sound } from './sound.js';
import { $, esc, toast } from './ui.js';
import { voice } from './voice.js';

interface Links { send(a: Action): void; skip(): void; tapPerson(id: string): void; /** This phone sits next to the TV, so the TV does the talking. */ quiet(): boolean }
let links: Links;
export const wire = (l: Links) => { links = l; wireOnce(); };

let T: TableView | null = null;
let G: NightView | null = null;
let offset = 0;
let club: Club | null = null;
let broken = false;
let hand: HandCard[] = [];
/** Who stands where: seat numbers, you first, then people on camera, then the rest. */
let stands: number[] = [];
let crowd: Person[] = [];
let crowdKey = '';
/** Goes up whenever a new animation takes over, so an older one stops. */
let run = 0;
/** A ball is on its way: `flying` is out front, and `hidden` hasn't been read out yet. */
let busy = false;
let flying: number | null = null;
let hidden: number | null = null;
let cardsKey = '';
let phaseKey = '';

const wait = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms));
const now = () => Date.now() + offset;
const heard = () => (G ? G.order.filter(n => n !== hidden) : []);
const name = (n: number) => ballName(n, G!.balls);
const talk = (t: string) => { if (!links.quiet() && G && !document.hidden) say(t); };

/** A pattern drawn as a tiny card. k picks which of its shapes to show. */
export function mini(key: PatternKey, k = 0, cls = '') {
  const p = PATTERNS[key], on = new Set(p.shapes[k % p.shapes.length]);
  return `<span class="mini ${p.ticket ? 't' : ''} ${cls}" data-mini="${key}">${Array.from({ length: p.ticket ? 27 : 25 }, (_, i) => `<i${on.has(i) ? ' class="on"' : ''}></i>`).join('')}</span>`;
}

/* ------------------------------------------------------------------ keeping up with the server */
export function update(t: TableView, clockOffset: number) {
  const before = G;
  T = t; G = t.night; offset = clockOffset;
  if (!G || t.status !== 'playing') return stop();
  if (!open()) return;
  seatEveryone();
  const g = G, was = before?.id === g.id ? before : null;
  if (!was || was.deal !== g.deal || (g.mine?.cards.length ?? 0) !== hand.length) dealt();
  else {
    marks();
    const grew = g.order.length - was.order.length;
    if (grew === 1 && !document.hidden) void call(g.order.at(-1)!);
    else if (grew) { snap(); caption(g.order.at(-1)!); }
  }
  phase(was);
  hud();
}

/** First ball, new cards, or a screen that just joined. */
function dealt() {
  const g = G!, fresh = !g.order.length;
  run++; busy = false; flying = hidden = null;
  club!.setMode(g.balls);
  hand = (g.mine?.cards ?? []).map((c, i) => ({ ...c, daubs: new Set(g.mine!.daubs[i]), glow: null }));
  glow();
  club!.setHand(hand);
  club!.clear();
  club!.placed(g.order);
  if (g.next !== null) { if (fresh) void club!.lift(g.next); else club!.cradle(g.next); }
  $('#call').classList.remove('on');
  papers();
}

/** Put everything where it belongs, with no show. */
function snap() {
  run++; busy = false; flying = hidden = null;
  club!.clear();
  club!.placed(G!.order);
  if (G!.next !== null) club!.cradle(G!.next);
  lightUp(); papers();
}

/** The caller takes the ball from the cradle, shows it, reads it out, and puts it on the board. */
async function call(n: number) {
  const g = G!;
  if (busy) {
    // The last one is still on its way (a slow screen): put it on the board first.
    club!.clear();
    club!.placed(g.order.slice(0, -1));
    club!.cradle(n);
    flying = null; hidden = n; lightUp();
  }
  const id = ++run;
  busy = true; hidden = n;
  club!.air(0.95);
  await club!.show(n);
  if (id !== run) return;
  hidden = null; flying = n;
  caption(n); lightUp(); papers(); hud();
  if (g.mine && T!.settings.autoDaub) void stampAll(n, id);
  await wait(1000 * g.speed);
  if (id !== run) return;
  flying = null;
  void club!.seat(n);
  if (G!.next !== null) await club!.lift(G!.next);
  if (id !== run) return;
  busy = false;
  club!.air(0.5);
}

function caption(n: number) {
  const nick = G!.balls === 90 && prefs.nicknames ? NICKNAMES[n] : '';
  $('#call').innerHTML = `<b>${name(n)}</b>${esc(nick ?? '')}`;
  $('#call').classList.add('on');
  talk(G!.balls === 75 ? `${name(n)[0]}. ${n}` : nick ? `${n}. ${nick}` : String(n));
}

/* ------------------------------------------------------------------ your cards */
/** Take on ink the server knows about (another phone, or a computer that covered for you). Yours is never wiped. */
function marks() {
  G!.mine?.daubs.forEach((d, i) => {
    const mine = hand[i]?.daubs;
    if (!mine || T!.settings.autoDaub) return;
    const fresh = d.filter(k => !mine.has(k));
    fresh.forEach(k => mine.add(k));
    if (fresh.length) club!.redraw(i);
  });
}
function glow() {
  const s = new Set(heard());
  for (const c of hand) c.glow = T!.settings.glow ? new Set(c.n.flatMap((n, i) => (n && s.has(n) && !c.daubs.has(i) ? [i] : []))) : null;
}
function lightUp() {
  if (T!.settings.autoDaub) {
    // The ball out front gets its own stamp. Anything before it is marked now, even if a slow screen skipped its show.
    const s = new Set(heard());
    if (busy && flying !== null) s.delete(flying);
    for (const c of hand) c.n.forEach((n, i) => { if (n && s.has(n)) c.daubs.add(i); });
  }
  glow();
  if (T!.settings.glow || T!.settings.autoDaub) hand.forEach((_, i) => club!.redraw(i));
}
function stamp(card: number, i: number) {
  hand[card].daubs.add(i);
  hand[card].glow?.delete(i);
  void club!.dab(card, i);
}
async function stampAll(n: number, id: number) {
  const cards = hand;
  for (const [card, c] of cards.entries()) {
    const i = c.n.indexOf(n);
    if (i < 0 || c.daubs.has(i)) continue;
    stamp(card, i); hud();
    await wait(260);
    if (id !== run) return cards !== hand ? undefined : hand.forEach((x, k) => { const j = x.n.indexOf(n); if (j >= 0) { x.daubs.add(j); club!.redraw(k); } });
  }
  hud();
}
function tapSquare(card: number, i: number) {
  const n = hand[card]?.n[i];
  if (!G || n === null || n === undefined || hand[card].daubs.has(i)) return;
  if (n && !heard().includes(n)) return toast(`${name(n)} has not been called.`);
  stamp(card, i);
  links.send({ t: 'daub', card, i });
  hud();
}

/* ------------------------------------------------------------------ the people around the room */
function seatEveryone() {
  const t = T!, g = G!;
  const rank = (s: SeatInfo, i: number) => (i === t.you ? 0 : s.bot ? 3 : s.place === 'room' ? 2 : 1);
  const order = t.seats.map((s, i) => ({ i, r: rank(s, i) })).sort((a, b) => a.r - b.r || a.i - b.i).map(x => x.i);
  crowd = order.map(i => {
    const p = person(t.seats[i], i === t.you);
    p.near = g.phase !== 'intro' && g.players[i].near && i !== t.you;
    p.note = g.claim?.seat === i || g.winners.includes(i) ? 'Bingo!' : '';
    return p;
  });
  const key = `${g.id}|${crowd.map(p => p.id + p.ink).join()}`;
  stands = order;
  if (key !== crowdKey) { crowdKey = key; club!.setPlayers(crowd); club!.layout(); papers(); }
}
function papers() {
  const s = new Set(heard());
  stands.forEach((seat, i) => club!.podPaper(i, G!.players[seat].card, s));
}
const cheer = (seats: number[]) => stands.forEach((s, i) => club!.hop(i, seats.includes(s)));

/* ------------------------------------------------------------------ what's written on the screen */
export function hud() {
  if (!G || !club) return;
  const g = G, r = g.round, p = PATTERNS[r.key], balls = heard();
  $('#now').innerHTML = `Game ${r.game} of ${r.of}<small>${balls.length} called</small>`;
  $('#recent').innerHTML = balls.slice(-5).reverse().map(n => {
    const c = ballColor(n, g.balls);
    return `<li style="background:${c}" class="${c === '#e9edf0' ? 'w' : ''}" aria-label="${name(n)}">${n}</li>`;
  }).join('');
  if ($('#pat').dataset.k !== r.key + g.r) {
    $('#pat').dataset.k = r.key + g.r;
    $('#pat').innerHTML = `${mini(r.key)}<b>${p.name}</b><p>${p.how}</p><span class="z">${p.points} points</span>`;
  }
  const b = $<HTMLButtonElement>('#bingo'), s = new Set(balls), helped = T!.settings.glow || T!.settings.autoDaub;
  if (!g.mine) return;
  const away = Math.min(...g.mine.cards.map(c => closest(c, r.key, s).missing.length)), won = T!.you !== null && g.winners.includes(T!.you), queued = T!.you !== null && g.queue.includes(T!.you);
  b.disabled = !g.mine.canClaim;
  b.classList.toggle('hot', helped && away === 0 && !b.disabled);
  $('#hint').textContent = queued ? 'Your card is next.' : won ? 'You won this one.' : ['calling', 'others'].includes(g.phase) && balls.length && !g.mine.canClaim ? 'Wait for the next ball.' : !helped ? '' : away === 0 ? 'You have it!' : `${away} to go`;
}

function over(html: string, low = false) {
  const el = $('#over');
  el.className = low ? 'low' : '';
  el.innerHTML = html ? `<div>${html}</div>` : '';
}

/** Something other than the balls changed: a new game, a claim, a win. */
function phase(was: NightView | null) {
  const g = G!, r = g.round, p = PATTERNS[r.key];
  const key = [g.id, g.r, g.phase, g.claim?.at, g.winners.length].join(':');
  if (key === phaseKey) return ticker();
  const from = was?.phase;
  phaseKey = key;
  club!.dim(g.phase === 'claim' ? 1 : 0);
  if (g.phase === 'claim') {
    // Hold the ball that's out front, then set it down while the card is checked.
    if (hidden !== null) snap();
    run++; busy = true;
    if (flying !== null) { void club!.seat(flying); flying = null; }
    club!.air(0.2);
    cheer([g.claim!.seat]);
    sound('bell');
    talk('Bingo! Hold your cards.');
    claimCard();
  } else {
    // After a claim the ball in the cradle is still the next one.
    if (from === 'claim') snap();
    cheer(g.phase === 'won' ? g.winners : []);
  }
  if (g.phase === 'intro') {
    over(`<p>Game ${r.game} of ${r.of}</p><h2>${p.name}</h2>${mini(r.key)}<p>${p.how}</p><p><b>${p.points} points</b></p>`);
    talk(`${r.fresh ? `Game ${r.game}. ` : 'Next, '}${p.name}. ${r.fresh ? 'Eyes down.' : ''}`);
  }
  if (g.phase === 'calling') { over(''); if (from === 'claim') talk('Play goes on.'); }
  if (g.phase === 'others') {
    talk(g.lastCall && !g.winners.length ? 'That was the last ball. Does anyone have bingo?' : 'Any other bingos?');
    over(`<h2>${g.lastCall && !g.winners.length ? 'That was the last ball' : 'Any other bingos?'}</h2><p>The game closes in <b id="left"></b>. If you have one, call it now.</p>${g.mine?.canClaim ? `<div class="btns"><button class="cta" data-claim>${g.winners.length ? 'I have bingo too' : 'I have bingo'}</button></div>` : ''}`);
  }
  if (g.phase === 'won') wonCard();
  ticker();
}

function wonCard() {
  const g = G!, p = PATTERNS[g.round.key], last = g.r === g.rounds - 1, you = T!.you;
  const names = g.winners.map(s => (s === you ? 'You' : g.players[s].name));
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '';
  const verb = names.length > 1 || names[0] === 'You' ? 'win' : 'wins';
  const top = g.players.map(x => x).sort((a, b) => b.points - a.points).filter(x => x.points).slice(0, 3);
  const next = last ? 'See the results' : g.round.key === 'one' || g.round.key === 'two' ? 'Play on, same tickets' : 'Next game';
  if (g.winners.length) { club!.party(); sound('win'); talk(`${list} ${verb} ${p.name}.`); }
  over(`<h2>${g.winners.length ? `${esc(list)} ${verb} ${p.name}` : 'Nobody called it'}</h2>
    <p>${!g.winners.length ? 'No points this time.' : g.winners.length > 1 ? `The ${p.points} points are split, ${g.paid} each.` : `${g.paid} points, on ball ${g.order.length}.`}</p>
    <p class="top3">${top.map(x => `<span>${esc(x.name)} <b>${x.points}</b></span>`).join('')}</p>
    ${T!.host ? `<div class="btns"><button class="cta" data-skip>${next}</button></div>` : ''}<p class="soft">${last ? 'Results' : 'Next game'} in <b id="left"></b></p>`, true);
}

/* ------------------------------------------------------------------ reading a card back */
let read = -1;
function claimCard() {
  const g = G!, c = g.claim!, [w, h] = cardSize(c.card), who = c.seat === T!.you ? 'You' : g.players[c.seat].name;
  read = -1;
  over(`<div class="ver ${c.card.balls === 90 ? 't' : ''}"><canvas width="${w}" height="${h}"></canvas><div><p class="soft">Checking the card</p><h2>${esc(who)} called bingo</h2><p id="rb">Hold your cards. The caller reads the numbers back.</p><div id="vd"></div></div></div>`);
}
/** How far the caller has read, from the clock, so every screen is on the same number. */
function readOn() {
  const g = G!, c = g.claim!, cells = c.shape.filter(i => c.card.n[i]), step = claimStepMs(cells.length);
  const at = Math.min(cells.length, Math.floor(((now() - c.at) / g.speed - CLAIM_HUSH_MS) / step) + 1);
  if (at <= read || at < 0) return;
  const first = read < 0;
  read = at;
  const cv = $<HTMLCanvasElement>('#over canvas');
  if (!cv) return;
  const missing = new Set(c.missing), seen = cells.slice(0, at), p = g.players[c.seat];
  paintCard(cv.getContext('2d')!, c.card, {
    daubs: c.daubs, ink: INKS[p.ink], stamp: p.stamp, shape: new Set(c.shape.filter(i => c.card.n[i] !== null)),
    good: new Set(seen.filter(i => !missing.has(i))), bad: new Set(seen.filter(i => missing.has(i))),
  });
  if (at === 0) return;
  const i = cells[at - 1], n = c.card.n[i]!;
  if (at < cells.length || !first) sound(missing.has(i) ? 'no' : 'read');
  $('#rb').textContent = missing.has(i) ? `${name(n)}, not called` : `${name(n)}, called ball ${g.order.indexOf(n) + 1}`;
  if (at === cells.length) setTimeout(() => { if (G?.claim?.at === c.at) verdict(); }, 200 * g.speed);
}
function verdict() {
  const g = G!, c = g.claim!, you = c.seat === T!.you, who = g.players[c.seat].name;
  if (c.ok) {
    sound('win');
    talk(you ? 'That is a good bingo!' : `Good bingo, ${who}!`);
    $('#rb').textContent = `Every number was called. ${PATTERNS[g.round.key].name} on ball ${g.order.length}.`;
    $('#vd').innerHTML = '<span class="stamp y">Good bingo</span>';
    return;
  }
  sound('no');
  talk('Sorry, that is not a bingo.');
  const need = c.missing.map(i => name(c.card.n[i]!));
  $('#rb').textContent = c.why === 'late' ? 'All called, but the last number was not part of it. House rule: it has to be.' : `Still needs ${need.slice(0, 4).join(', ')}${need.length > 4 ? ' and more' : ''}.`;
  $('#vd').innerHTML = '<span class="stamp n">Not a bingo</span>';
}

/** Clocks on the screen. */
function ticker() {
  if (!G) return;
  if (G.phase === 'claim') return readOn();
  const el = document.getElementById('left');
  if (!el) return;
  const s = String(Math.max(0, Math.ceil((G.until - now()) / 1000)));
  if (el.textContent === s) return;
  if (el.textContent && G.phase === 'others') sound('tick');
  el.textContent = s;
}

/* ------------------------------------------------------------------ where things go: page boxes the 3D room fits itself into */
const SIDEWAYS = matchMedia('(max-height: 520px) and (orientation: landscape)');
const TALL = matchMedia('(max-width: 860px) and (orientation: portrait), (max-width: 600px)');
const PHONE_FACES = 8;
type Box = Zones['stage'];
const box = (sel: string): Box => {
  const a = $('#gl').getBoundingClientRect(), b = $(sel).getBoundingClientRect();
  return { x: b.left - a.left, y: b.top - a.top, w: b.width, h: b.height };
};
/** n camera stands inside a box, in rows, none wider than `most`. Tall stacks leave room for the desk under each one. */
function rowsOf(z: Box, n: number, cols: number, most: number): Box[] {
  const rows = Math.ceil(n / cols), gap = 8;
  const w = Math.min(most * (prefs.size / 100), (z.w - gap * (cols - 1)) / cols, (z.h / rows - gap) / (rows > 2 ? 1.02 : 0.86)), h = w * 0.86, dy = Math.min(z.h / rows, h * 1.5);
  return Array.from({ length: n }, (_, i) => {
    const r = Math.floor(i / cols), inRow = r === rows - 1 ? n - cols * r : cols, x0 = z.x + (z.w - inRow * w - (inRow - 1) * gap) / 2;
    return { x: x0 + (i % cols) * (w + gap), y: z.y + (z.h - dy * rows) / 2 + r * dy + (dy - h) / 2, w, h };
  });
}
function zones(): Zones {
  const s = box('#stage'), n = crowd.length, watching = !G?.mine;
  if (watching && !SIDEWAYS.matches) return { stage: s, hand: null, pods: rowsOf(box('#podsL'), n, n > 10 ? Math.ceil(n / 2) : n, 190) };
  const h = watching ? null : box('#hand');
  if (SIDEWAYS.matches) {
    const m = Math.min(n, 7), tall = 58, floor = s.y + s.h;
    return { stage: { ...s, h: s.h - tall - 8 }, hand: h, pods: rowsOf({ x: s.x + 4, y: floor - tall, w: s.w - 8, h: tall }, m, m, 66) };
  }
  if (TALL.matches && s.w >= 520) {
    // An opened fold phone or a tablet: everyone in a row under the board.
    const m = Math.min(n, PHONE_FACES), tall = Math.min(s.h * 0.3, 120);
    return { stage: { ...s, h: s.h - tall - 6 }, hand: h, pods: rowsOf({ x: 10, y: s.y + s.h - tall, w: s.w - 20, h: tall }, m, m, 130) };
  }
  if (TALL.matches) {
    const m = Math.min(n, PHONE_FACES), l = Math.ceil(m / 2), wide = s.w * 0.285, bh = s.h - Math.min(s.h * 0.5, s.w * 0.36), y = s.y + s.h - bh;
    const most = 92;
    const A = rowsOf({ x: 6, y, w: wide, h: bh }, l, l > 2 ? 2 : 1, most), B = m > l ? rowsOf({ x: s.w - wide - 6, y, w: wide, h: bh }, m - l, m - l > 2 ? 2 : 1, most) : [];
    return { stage: s, hand: h, pods: Array.from({ length: m }, (_, i) => (i % 2 ? B : A)[i >> 1]) };
  }
  // You're at the bottom left, the others fill both sides.
  const l = Math.ceil(n / 2), A = rowsOf(box('#podsL'), l, l > 5 ? 2 : 1, 200), B = n > l ? rowsOf(box('#podsR'), n - l, n - l > 5 ? 2 : 1, 200) : [];
  return { stage: s, hand: h, pods: Array.from({ length: n }, (_, i) => (i === 0 ? A[l - 1] : i % 2 ? B[i >> 1] : A[(i >> 1) - 1])) };
}
export const layout = () => { if (club && G) club.layout(); };

/* ------------------------------------------------------------------ opening and closing the room */
function open(): boolean {
  $('#club').classList.toggle('watching', !G!.mine);
  if (broken) return false;
  if (!club) {
    try {
      club = createClub($('#gl'), { zones, sound, tapSquare, tapPod: id => links.tapPerson(id), showCams: () => prefs.cameras, face });
    } catch (e) {
      console.error(e);
      broken = true;
      over('<h2>3D is not available here</h2><p>This browser did not start WebGL, which the bingo hall needs. Try a current Chrome, Safari, Edge or Firefox.</p>');
      return false;
    }
    document.addEventListener('visibilitychange', () => { if (!document.hidden && G && club) snap(); });
  }
  const me = T!.you === null ? null : T!.seats[T!.you], key = me ? me.ink + me.stamp : '';
  if (me && key !== cardsKey) { cardsKey = key; club.setLook({ ink: INKS[me.ink], stamp: me.stamp }); }
  club.run(true);
  return true;
}
export function stop() {
  G = null; run++; busy = false; flying = hidden = null; crowdKey = phaseKey = cardsKey = '';
  club?.run(false); club?.clear();
  over(''); hush();
}

function wireOnce() {
  $('#bingo').onclick = () => links.send({ t: 'claim' });
  $('#over').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest('button');
    if (b?.hasAttribute('data-claim')) links.send({ t: 'claim' });
    if (b?.hasAttribute('data-skip')) links.skip();
  });
  setInterval(ticker, 60);
  setInterval(() => { if (G) refresh(); }, 200);
  // Patterns with more than one winning shape take turns showing them.
  let turn = 0;
  setInterval(() => {
    turn++;
    document.querySelectorAll<HTMLElement>('.mini[data-mini]').forEach(el => {
      const p = PATTERNS[el.dataset.mini as PatternKey];
      if (p.shapes.length < 2 || el.closest('button')) return;
      const on = new Set(p.shapes[turn % p.shapes.length]);
      [...el.children].forEach((c, i) => c.classList.toggle('on', on.has(i)));
    });
  }, 900);
  voice.onChange(refresh);
  bridge.onChange(layout);
}
