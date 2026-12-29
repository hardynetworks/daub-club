// The club's front room: open tables, who's online, and starting your own night.
import type { Room } from 'colyseus.js';
import { PACES, type TableMeta } from '@daub/rules';
import type { Me } from './auth.js';
import { av } from './launcher-av.js';
import { bridge } from './launcher-bridge.js';
import { LOGO } from './lobby.js';
import { goTable } from './main.js';
import { authed } from './net.js';
import { prefs } from './prefs.js';
import { $, esc, toast } from './ui.js';

interface Listing { roomId: string; metadata?: TableMeta }
type Online = { id: string; name: string; fam: string | null };

let room: Room | null = null;
let me: Me | null = null;
let online: Online[] = [];
let trouble = '';
let wired = false;
/** Set while a table is being found, so a double tap doesn't open two. */
let asking = 0;
const tables = new Map<string, Listing>();
const known = (fam: string | null) => !!me?.fam && fam === me.fam;

export async function enter(m: Me) {
  me = m;
  wire();
  render();
  if (room) return;
  try {
    const r = await authed().joinOrCreate('hub');
    room = r; trouble = '';
    tables.clear();
    r.onMessage('rooms', (list: Listing[]) => { tables.clear(); list.forEach(t => tables.set(t.roomId, t)); render(); });
    r.onMessage('+', ([id, t]: [string, Listing]) => { tables.set(id, t); render(); });
    r.onMessage('-', (id: string) => { tables.delete(id); render(); });
    r.onMessage('online', (list: Online[]) => { online = list; render(); });
    r.onMessage('me', () => {});
    r.onMessage('seat', (s: { roomId?: string; error?: string }) => { asking = 0; if (s.roomId) void goTable(s.roomId); else toast(s.error || 'Could not find a table', { error: true }); });
    r.onLeave(() => { if (room !== r) return; room = null; setTimeout(() => { if (document.body.dataset.view === 'hub' && !room) void enter(m); }, 3000); });
  } catch (e: any) {
    trouble = `Can't reach the game server right now (${e?.message || 'offline'}).`;
    render();
  }
}

export function leave() { const r = room; room = null; asking = 0; void r?.leave(); }

function ask(type: 'quick' | 'create', data: unknown) {
  if (!room) return toast('Still connecting…');
  if (Date.now() - asking < 5000) return;
  asking = Date.now();
  room.send(type, data);
}

function wire() {
  if (wired) return;
  wired = true;
  $('#hub').addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.id === 'quick') ask('quick', { friends: online.filter(p => p.id !== me?.id && known(p.fam)).map(p => p.id) });
    if (b.id === 'host') ask('create', { settings: { ...prefs.host, name: `${me!.name}'s bingo night`.slice(0, 28) } });
    if (b.id === 'hubAv') av.open();
    if (b.dataset.table) void goTable(b.dataset.table, !!b.dataset.watch);
  });
  bridge.onChange(() => { if (document.body.dataset.view === 'hub') render(); });
}

function render() {
  if (!me) return;
  const mine = (t: Listing) => t.metadata!.seats.some(s => !s.bot && s.id !== me!.id && known(s.fam));
  const list = [...tables.values()].filter(t => t.metadata && (t.metadata.open || mine(t) || t.metadata.seats.some(s => s.id === me!.id)))
    .sort((a, b) => Number(mine(b)) - Number(mine(a)) || b.metadata!.humans - a.metadata!.humans).slice(0, 20);
  const others = online.filter(p => p.id !== me!.id);
  $('#hub').innerHTML = `<div class="wide">
    <div class="head"><div><img src="${LOGO}" alt="Daub Club" class="logo"><h1>Grab a dauber, ${esc(me.name)}</h1><p class="soft">Bingo night for one player or twenty. Real balls, paper cards, and your family around the room.</p></div>
      <button type="button" class="sec" id="hubAv">Sound and video</button></div>
    <div class="btns"><button type="button" class="cta" id="host">Host a table</button><button type="button" class="sec big" id="quick">Join family or start fast</button></div>
    <div class="cols"><section class="p"><h2>Tables open now</h2>${trouble ? `<p class="soft">${esc(trouble)}</p>` : list.length ? list.map(t => tableCard(t, mine(t))).join('') : '<p class="soft">Nobody is playing right now. Host a table, then invite the family.</p>'}</section>
    <section class="p"><h2>Here now</h2>${others.length ? `<div class="who">${others.slice(0, 20).map(p => `<div class="whoRow">${bridge.avatarImg(p.id, p.name, 28)}<span>${esc(p.name)}</span></div>`).join('')}</div>` : '<p class="soft">Just you so far.</p>'}</section></div></div>`;
}

function tableCard(t: Listing, family: boolean) {
  const m = t.metadata!, sit = m.status === 'waiting' && m.humans < m.max;
  const faces = m.seats.filter(s => !s.bot).slice(0, 8).map(s => bridge.avatarImg(s.id, s.name, 32)).join('');
  return `<div class="room"><div><h3>${esc(m.name)}${family ? '<span class="tag">Family</span>' : ''}</h3>
    <p class="soft">${m.balls === 75 ? '75-ball' : '90-ball'}, ${m.games} ${m.games === 1 ? 'game' : 'games'}, ${m.cards} ${m.cards === 1 ? 'card' : 'cards'} each, ${PACES[m.pace].name.toLowerCase()} caller. ${esc(m.progress)}, ${m.humans} playing${m.audience ? `, ${m.audience} watching` : ''}.</p><div class="faces">${faces}</div></div>
    <button type="button" class="${sit ? 'cta' : 'sec'}" data-table="${esc(t.roomId)}"${sit ? '' : ' data-watch="1"'}>${sit ? 'Join' : 'Watch'}</button></div>`;
}
