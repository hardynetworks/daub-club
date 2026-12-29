// The table lobby: who's here, tonight's games, house rules and your dauber. The host changes the table; everyone sees it.
import {
  CARD_PATTERNS, INKS, INK_KEYS, MAX_GAMES, MAX_SEATS, PACES, PATTERNS, STAMPS, estimateMinutes,
  type Ink, type PatternKey, type Stamp, type TableSettings, type TableView,
} from '@daub/rules';
import { bridge } from './launcher-bridge.js';
import { mini } from './club.js';
import { FACE_H, FACE_W, paintPage, person } from './people.js';
import { FACE, paintStamp } from './paint.js';
import { prefs, setPrefs } from './prefs.js';
import { $, esc, toast } from './ui.js';

interface Links { send(type: string, data?: unknown): void; tapPerson(id: string): void; me(): string }
let links: Links;
let T: TableView | null = null;
let key = '';

const seg = (k: string, opts: [string | number, string | number][], val: string | number, off: string) =>
  `<div class="seg" data-k="${k}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" aria-pressed="${String(val) === String(v)}"${off}>${esc(l)}</button>`).join('')}</div>`;
export const toggle = (k: string, label: string, on: boolean, note = '', off = '') =>
  `<button type="button" class="tog" data-t="${k}" aria-pressed="${on}"${off}><span>${label}${note ? `<small>${note}</small>` : ''}</span><i></i></button>`;

export const faceCanvas = (id: string) => `<canvas width="${FACE_W}" height="${FACE_H}" data-face="${esc(id)}"></canvas>`;

export function wire(l: Links) {
  links = l;
  const root = $('#lobby');
  root.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button, [data-person]');
    if (!b || !T) return;
    const s = T.settings, set = (m: Partial<TableSettings>) => links.send('settings', m);
    if (b.dataset.rm) return links.send('removeSeat', { seat: Number(b.dataset.rm) });
    if (b.dataset.person) return links.tapPerson(b.dataset.person);
    if (b.dataset.go) return links.send(b.dataset.go);
    if (b.dataset.game) {
      const k = b.dataset.game as PatternKey, on = s.games.includes(k);
      if (on && s.games.length === 1) return toast('Keep at least one game.');
      if (!on && s.games.length >= MAX_GAMES) return toast(`${MAX_GAMES} games is the most for one night.`);
      return set({ games: on ? s.games.filter(x => x !== k) : [...s.games, k] });
    }
    if (b.dataset.t) return set({ [b.dataset.t]: b.getAttribute('aria-pressed') !== 'true' });
    const k = b.closest<HTMLElement>('[data-k]')?.dataset.k, v = b.dataset.v;
    if (!k || v === undefined) return;
    if (k === 'ink') { setPrefs({ ink: v as Ink }); return links.send('look', { ink: v }); }
    if (k === 'stamp') { setPrefs({ stamp: v as Stamp }); return links.send('look', { stamp: v }); }
    if (k === 'autoDaub' || k === 'open') return set({ [k]: v === '1' });
    set({ [k]: k === 'pace' ? v : Number(v) });
  });
  root.addEventListener('change', e => {
    const i = e.target as HTMLInputElement;
    if (i.id === 'tableName') links.send('settings', { name: i.value });
  });
}

export function render(t: TableView) {
  T = t;
  const s = t.settings, me = t.you === null ? null : t.seats[t.you];
  t.seats.forEach((x, i) => { const p = person(x, i === t.you); p.near = false; p.note = ''; });
  if (t.host) setPrefs({ host: s });
  const k = JSON.stringify([s, t.host, t.you, t.youAudience, t.audience.length, t.seats.map(x => [x.id, x.name, x.ink, x.stamp, x.host, x.connected, x.place]), bridge.invitedHtml(t.roomId, t.seats.map(x => x.id))]);
  if (k === key && $('#lobby').firstElementChild) return paint();
  key = k;
  // Keep the name box alone while the host types in it.
  const typing = document.activeElement?.id === 'tableName' ? ($('#tableName') as HTMLInputElement).value : null;
  const off = t.host ? '' : ' disabled', host = t.seats.find(x => x.host), P = PATTERNS;
  const people = t.seats.filter(x => !x.bot).length;
  const act = t.host ? '<button type="button" class="cta" data-go="start">Start the night</button>'
    : t.youAudience ? (people < MAX_SEATS ? '<button type="button" class="cta" data-go="sit">Take a seat</button>' : '<p class="soft">Every seat is taken.</p>')
    : `<p class="soft">${esc(host?.name ?? 'The host')} starts the night.</p>`;
  const y = $('#lobby').scrollTop;
  $('#lobby').innerHTML = `<div class="wide">
    <div class="head"><div><img src="${LOGO}" alt="Daub Club" class="logo"><h1>${esc(s.name || `${host?.name ?? 'Your'}${host ? "'s" : ''} bingo night`)}</h1></div><div class="headAct">${act}</div></div>
    <div class="cols"><div>
      <section class="p"><h2>${t.seats.length} at the table</h2>
        <div class="seats">${t.seats.map((x, i) => `<div class="seat" style="border-color:${INKS[x.ink]}" data-person="${esc(x.id)}">${faceCanvas(x.id)}${x.host ? '<span class="host">Host</span>' : ''}${x.bot && t.host ? `<button type="button" class="rm" data-rm="${i}" aria-label="Remove ${esc(x.name)}">✕</button>` : ''}</div>`).join('')}
        ${t.host && t.seats.length < MAX_SEATS ? '<button type="button" class="seat open" data-go="addBot">Add a computer</button>' : ''}</div>
        <div class="invited">${bridge.invitedHtml(t.roomId, t.seats.map(x => x.id), 'irow')}</div>
        <div class="btns">${t.youAudience ? '' : bridge.inviteButtonHtml('Invite friends', 'sec')}${me ? '<button type="button" class="sec" data-go="stand">Just watch</button>' : ''}</div>
        ${t.audience.length ? `<p class="soft">Watching: ${t.audience.map(a => esc(a.name)).join(', ')}</p>` : ''}
      </section>
      <section class="p"><h2>Tonight's games</h2>
        <fieldset class="f"><legend>Ball set</legend>${seg('balls', [[75, '75-ball patterns'], [90, '90-ball tickets']], s.balls, off)}</fieldset>
        ${s.balls === 75
    ? `<fieldset class="f"><legend>${t.host ? 'Tap patterns in the order you want to play them' : 'Patterns, in order'}</legend><div class="prog">${CARD_PATTERNS.map(g => { const n = s.games.indexOf(g); return `<button type="button" data-game="${g}" aria-pressed="${n >= 0}" title="${esc(P[g].how)}"${off}>${mini(g)}${P[g].name}${n >= 0 ? `<em>${n + 1}</em>` : ''}</button>`; }).join('')}</div></fieldset>`
    : `<fieldset class="f"><legend>Games tonight</legend>${seg('tickets', [1, 2, 3, 4].map(n => [n, n]), s.tickets, off)}<small>Each game pays three prizes on the same tickets: one line, then two lines, then a full house.</small></fieldset>`}
        <fieldset class="f"><legend>${s.balls === 75 ? 'Cards' : 'Tickets'} each</legend>${seg('cards', [1, 2, 3, 4, 5, 6].map(n => [n, n]), s.cards, off)}</fieldset>
        <fieldset class="f"><legend>Caller speed</legend>${seg('pace', Object.entries(PACES).map(([v, o]) => [v, `${o.name}, ${o.seconds} s a ball`]), s.pace, off)}</fieldset>
        <p class="soft est">About ${estimateMinutes(s, Math.max(1, t.seats.length))} minutes with everyone here.</p>
      </section></div>
    <div>${me ? `<section class="p"><h2>Your dauber</h2><canvas id="try" width="600" height="190"></canvas>
        <fieldset class="f"><legend>Ink</legend><div class="inks" data-k="ink">${INK_KEYS.map(i => `<button type="button" data-v="${i}" aria-label="${i}" aria-pressed="${me.ink === i}" style="background:${INKS[i]}"></button>`).join('')}</div></fieldset>
        <fieldset class="f"><legend>Stamp</legend>${seg('stamp', Object.entries(STAMPS), me.stamp, '')}</fieldset></section>` : ''}
      <section class="p"><h2>House rules</h2>
        <fieldset class="f"><legend>Marking cards</legend>${seg('autoDaub', [[0, 'By hand'], [1, 'Mark for us']], s.autoDaub ? 1 : 0, off)}</fieldset>
        <div class="togs">${toggle('glow', 'Light up called numbers', s.glow, 'Helps little kids find them.', off)}${toggle('lastNumber', 'Must use the last number', s.lastNumber, 'Strict hall rule: a bingo you missed earlier no longer counts.', off)}${toggle('showNear', 'Show who is one away', s.showNear, 'Puts a yellow tag on their camera.', off)}</div>
      </section>
      <section class="p"><h2>This table</h2>
        <fieldset class="f"><legend>Who can join</legend>${seg('open', [[1, 'Friends can join'], [0, 'Invite only']], s.open ? 1 : 0, off)}</fieldset>
        ${t.host ? `<label class="f"><span>Table name</span><input id="tableName" type="text" maxlength="28" value="${esc(s.name)}" placeholder="Bingo night" autocomplete="off"></label>` : ''}
        <p class="soft">Bingo is all luck, so nights are casual: no ranks. Your bingos and nights won still count on the game page.</p>
      </section></div></div></div>`;
  $('#lobby').scrollTop = y;
  if (typing !== null) { const i = $('#tableName') as HTMLInputElement; i.value = typing; i.focus(); }
  if (me) tryOut(INKS[me.ink], me.stamp);
  paint();
}

export const LOGO = `${import.meta.env.BASE_URL}logo.svg`;
export const paint = () => { if (!$('#lobby').hidden) paintPage($('#lobby')); };
export const reset = () => { key = ''; T = null; $('#lobby').innerHTML = ''; };

/** Your ink on a row of a card. */
function tryOut(ink: string, stamp: Stamp) {
  const g = ($('#try') as HTMLCanvasElement).getContext('2d')!;
  g.fillStyle = '#fffdf6'; g.fillRect(0, 0, 600, 190);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  [7, 22, 0, 51, 68].forEach((n, i) => {
    g.strokeStyle = '#2b3b40'; g.lineWidth = 3; g.strokeRect(20 + i * 112, 39, 112, 112);
    g.fillStyle = '#101c20'; g.font = `${n ? 700 : 800} ${n ? 64 : 28}px ${FACE}`;
    g.fillText(n ? String(n) : 'FREE', 76 + i * 112, 98);
    if (i !== 3) paintStamp(g, stamp, 76 + i * 112, 95, 45, ink);
  });
}
