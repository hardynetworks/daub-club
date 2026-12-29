// One table from this player's side: joining and coming back, voice and cameras, chat, the menu, and which screen is up.
import type { Room } from 'colyseus.js';
import { MAX_SEATS, type ChatLine, type Place, type SeatInfo, type TableView } from '@daub/rules';
import * as club from './club.js';
import { icon } from './icons.js';
import { av } from './launcher-av.js';
import { bridge } from './launcher-bridge.js';
import * as lobby from './lobby.js';
import { getMe, goHub } from './main.js';
import { authed, forget, rejoin, remember } from './net.js';
import { forget as forgetPeople, refresh } from './people.js';
import { isPhone, watchPhone } from './phone.js';
import { prefs, setPrefs } from './prefs.js';
import * as results from './results.js';
import { hush } from './sound.js';
import { $, $$, esc, modal, toast } from './ui.js';
import { voice } from './voice.js';

let room: Room | null = null;
let T: TableView | null = null;
let offset = 0;
let chat: ChatLine[] = [];
let voiceErr = '';
let voiceKey = '';
/** In the room with the TV, or somewhere else? Null until they answer. Kept for this table through a reload. */
let place: Place | null = null;
let placeAsked = false;
let placeSent = '';
let wired = false;
/** Tables bigger than this ask where everyone is. */
const BIG_TABLE = 8;

/* ------------------------------------------------------------------ joining and leaving */
export async function enter(roomId: string, watch: boolean) {
  adopt(await authed().joinById(roomId, { watch, ink: prefs.ink ?? undefined, stamp: prefs.stamp }), watch);
}

/** Phones sleep and Wi-Fi drops: keep trying for as long as the server holds the seat. */
const RETRY_MS = 5 * 60_000;
let lastPong = 0;
let retryNow: (() => void) | null = null;

async function reconnect(r: Room, watch: boolean) {
  $('#backing').hidden = false;
  const until = Date.now() + RETRY_MS;
  let token: string | null = r.reconnectionToken, gone = 0;
  while (room === r && Date.now() < until) {
    try {
      const back = await rejoin(token, r.roomId, watch);
      if (room !== r) return void back.leave(true); // they left while we were knocking
      return adopt(back, watch);
    } catch (e: any) {
      const m = String(e?.message ?? '');
      if (/removed you/.test(m)) break;
      if (/not found/i.test(m) && ++gone >= 3) break; // the table closed (or the server restarted)
    }
    await new Promise<void>(ok => { retryNow = ok; setTimeout(ok, 2000); });
  }
  if (room !== r) return;
  dropTable();
  toast('Lost the connection to the table.', { error: true });
  goHub();
}

/** Forget the table on this screen. */
function dropTable() {
  room = null; T = null; forget();
  $('#backing').hidden = true;
  void voice.leave(); voiceKey = '';
  bridge.setTable(null);
  club.stop(); lobby.reset(); results.reset(); forgetPeople();
  $('#chat').hidden = true;
}

/** A phone that slept can hold a connection that's already dead: ask, and hang up if nobody answers. */
function checkLine() {
  const r = room;
  if (!r || !$('#backing').hidden) return retryNow?.();
  const asked = Date.now();
  try { r.send('ping'); } catch { /* closed */ }
  setTimeout(() => { if (room === r && $('#backing').hidden && lastPong < asked) r.connection.close(); }, 4000);
}

let awake: { released: boolean } | null = null;
/** Keep the screen on at a table, so a phone doesn't lock while its owner waits. */
async function stayAwake() {
  if (!room || document.visibilityState !== 'visible' || (awake && !awake.released)) return;
  try { awake = await (navigator as any).wakeLock.request('screen'); } catch { awake = null; /* not on this browser */ }
}

export function adopt(r: Room, watch = false) {
  wire();
  $('#backing').hidden = true;
  lastPong = Date.now();
  room = r; chat = [];
  remember(r, watch);
  void stayAwake();
  const was = sessionStorage.getItem(placeKey(r.roomId));
  place = was === 'room' || was === 'remote' ? was : null; placeAsked = false; placeSent = '';
  r.onMessage('view', (v: TableView) => { if (room !== r) return; offset = v.now - Date.now(); T = v; render(); });
  r.onMessage('chatHistory', (lines: ChatLine[]) => { chat = lines; renderChat(); });
  r.onMessage('chat', (l: ChatLine) => { chat.push(l); if (chat.length > 150) chat.shift(); renderChat(); if (!l.sys && l.id !== getMe().id && $('#chat').hidden) $('#chatBtn').classList.add('fresh'); });
  r.onMessage('notice', (n: { text: string; error?: boolean }) => toast(n.text, { error: n.error }));
  r.onMessage('error', (t: string) => toast(String(t), { error: true }));
  r.onMessage('pong', () => { lastPong = Date.now(); });
  r.onLeave(code => {
    if (room !== r) return;
    if (![1000, 4000, 4001, 4002].includes(code)) return void reconnect(r, watch);
    dropTable();
    if (code === 4001) toast('The host removed you from the table.', { error: true });
    if (code === 4002) toast('You’re playing on another screen now.');
    goHub();
  });
}

function leaveTable() {
  const r = room;
  const go = () => { dropTable(); void r?.leave(true); goHub(); };
  if (T?.status !== 'playing' || T.you === null) return go();
  const m = modal('<h2>Leave the night?</h2><p>A computer looks after your cards until the night ends.</p><div class="btns"><button class="sec" id="lvNo">Stay</button><button class="cta" id="lvYes">Leave</button></div>');
  $('#lvNo', m.el).onclick = () => m.close();
  $('#lvYes', m.el).onclick = () => { m.close(); go(); };
}

function wire() {
  if (wired) return;
  wired = true;
  const send = (type: string, data?: unknown) => room?.send(type, data);
  const tapPerson = (id: string) => { const s = T?.seats.find(x => x.id === id); if (s) tapSeat(s); };
  lobby.wire({ send, tapPerson, me: () => getMe().id });
  club.wire({ send: a => send('act', a), skip: () => send('skip'), tapPerson, quiet: () => !!T?.tv && place === 'room' && !bridge.isTv });
  $('#results').addEventListener('click', e => { const go = (e.target as HTMLElement).closest<HTMLElement>('[data-go]')?.dataset.go; if (go) send(go); });
  $('#menuBtn').innerHTML = icon('menu'); $('#setBtn').innerHTML = icon('set'); $('#chatBtn').innerHTML = icon('chat');
  $('#backQuit').onclick = () => { dropTable(); goHub(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkLine(); void stayAwake(); } });
  addEventListener('online', checkLine);
  addEventListener('pointerdown', () => void stayAwake()); // some browsers only allow it after a tap
  setInterval(() => { if (room && document.visibilityState === 'visible') checkLine(); }, 15_000);
  $('#menuBtn').onclick = openMenu;
  $('#setBtn').onclick = openSettings;
  $('#placeBtn').onclick = askPlace;
  $('#soundBtn').onclick = () => { setPrefs({ sound: !prefs.sound }); if (!prefs.sound) hush(); renderAv(); toast(`Game sound is ${prefs.sound ? 'on' : 'off'}.`); };
  $('#micBtn').onclick = () => void toggle('mic');
  $('#camBtn').onclick = () => void toggle('cam');
  $('#chatBtn').onclick = () => { $('#chat').hidden = !$('#chat').hidden; $('#chatBtn').classList.remove('fresh'); renderChat(); };
  $('#chatForm').addEventListener('submit', e => {
    e.preventDefault();
    const i = $('#chatIn') as HTMLInputElement;
    if (!i.value.trim() || !room) return;
    room.send('chat', { text: i.value });
    i.value = '';
  });
  voice.onChange(() => { if (T) renderAv(); });
  watchPhone(() => { if (T) { renderAv(); club.layout(); } });
  bridge.onChange(() => { if (T?.status === 'waiting') lobby.render(T); });
  // Lobby and podium cameras.
  setInterval(() => { if (!T || document.hidden) return; refresh(); lobby.paint(); results.paint(); }, 80);
}

/* ------------------------------------------------------------------ main render */
function render() {
  if (!T) return;
  const t = T, playing = t.status === 'playing' && !!t.night, over = t.status === 'over' && !!t.night;
  $('#lobby').hidden = playing || over;
  $('#club').hidden = !playing;
  $('#results').hidden = !over;
  $('#recent').hidden = !playing;
  if (!playing) $('#now').innerHTML = `${esc(t.settings.name || 'Bingo night')}<small>${over ? 'Results' : 'Lobby'}</small>`;
  bridge.setTable(t.youAudience ? null : {
    id: t.roomId, name: t.settings.name, mode: t.settings.balls === 75 ? '75-ball bingo' : '90-ball bingo', status: t.status, host: t.host,
    openSeats: t.status === 'waiting' ? Math.max(0, MAX_SEATS - t.seats.filter(s => !s.bot).length) : 0,
  });
  syncPlace();
  void ensureVoice();
  renderAv();
  if (playing) { results.reset(); club.update(t, offset); return; }
  club.stop();
  if (over) results.render(t); else lobby.render(t);
}

/* ------------------------------------------------------------------ in the room, or somewhere else? */
const placeKey = (roomId: string) => `daub-place:${roomId}`;

/** Asked at big tables, tables on a TV, and on phones that scanned the TV's code. Small tables on camera work as always. */
const asksPlace = () => !!T && !bridge.isTv && (place !== null || bridge.quiet || T.tv || T.seats.length > BIG_TABLE);

function syncPlace() {
  if (!T || !room) return;
  // The server keeps it with the seat, so a new seat (next night, or back after a drop) needs it again.
  const seat = T.you == null ? null : T.seats[T.you];
  if (place && seat && seat.place !== place) {
    const sent = `${room.sessionId}:${T.you}:${place}`;
    if (placeSent !== sent) { placeSent = sent; room.send('place', { place }); }
  } else placeSent = '';
  // Never pop up over someone's answer: people already playing get asked when the night ends.
  if (!place && !placeAsked && asksPlace() && (T.status !== 'playing' || bridge.quiet || T.youAudience) && $('#M').hidden) askPlace();
}

function askPlace() {
  placeAsked = true;
  const m = modal(`<h2>Where are you playing from?</h2>
    <div class="col places">
      <button class="sec placebtn${place === 'room' ? ' on' : ''}" data-place="room"><b>In the room</b><span>I'm with the TV or the other players. No mic or camera.</span></button>
      <button class="sec placebtn${place === 'remote' ? ' on' : ''}" data-place="remote"><b>Somewhere else</b><span>I'm joining from another place. Use my mic and camera.</span></button>
    </div>`);
  $$('[data-place]', m.el).forEach(b => (b.onclick = () => { m.close(); void setPlace(b.dataset.place as Place); }));
}

async function setPlace(p: Place) {
  if (!room) return;
  place = p;
  sessionStorage.setItem(placeKey(room.roomId), p);
  voiceKey = ''; voiceErr = '';
  if (p === 'room') await voice.leave();
  render();
}

/* ------------------------------------------------------------------ voice and cameras */
async function ensureVoice() {
  if (!T || !room) return;
  // In the room: no voice call at all, or everyone would echo. Not answered yet: wait, unless they're already talking.
  if (!bridge.isTv && (place === 'room' || (!place && asksPlace() && !voice.room))) return;
  const seated = T.you != null;
  const key = `table:${T.roomId}`;
  if (voiceKey === key + seated) return;
  voiceKey = key + seated;
  try {
    voiceErr = '';
    if (voice.key === key) await voice.leave();
    await voice.join(key, { mic: seated, cam: seated });
  } catch (e: any) {
    voiceErr = e?.message || 'Voice is unavailable';
  }
  // They said "In the room" while the call was still connecting.
  if (place === 'room') await voice.leave();
  renderAv();
}

async function toggle(kind: 'mic' | 'cam') {
  if (!voice.room) {
    voiceKey = '';
    await ensureVoice();
    if (!voice.room) return toast(voiceErr || 'Voice is unavailable', { error: true });
  }
  if (kind === 'mic') await voice.setMic(!voice.micOn);
  else await voice.setCamera(!voice.camOn);
}

function renderAv() {
  const down = !voice.room;
  const off = asksPlace() && place !== 'remote' && down; // in the room, or not answered yet
  $('#micBtn').hidden = $('#camBtn').hidden = off;
  const pb = $('#placeBtn');
  pb.hidden = !asksPlace() || isPhone();
  pb.textContent = place === 'room' ? 'In the room' : place === 'remote' ? 'Remote' : 'Where are you?';
  for (const [id, k, on, label] of [['#micBtn', 'mic', voice.micOn, 'Microphone'], ['#camBtn', 'cam', voice.camOn, 'Camera'], ['#soundBtn', 'snd', prefs.sound, 'Game sound']] as const) {
    const b = $(id), lost = k !== 'snd' && down, state = on && !lost;
    b.innerHTML = icon(k, state);
    b.classList.toggle('off', !state);
    b.setAttribute('aria-pressed', String(state));
    b.title = lost ? `${label}: ${voiceErr || 'not connected'} (tap to try again)` : `${label} is ${on ? 'on' : 'off'}`;
  }
}

function tapSeat(s: SeatInfo) {
  if (!T || !room || s.id === getMe().id) return;
  if (s.bot) return toast(`${s.name} is a computer player.`);
  const muted = voice.mutedByMe.has(s.id);
  const m = modal(`<h2>${bridge.avatarImg(s.id, s.name, 32)}${esc(s.name)}</h2>
    <div class="menu">
      <button class="sec" id="sMute">${muted ? 'Unmute' : 'Mute'} their voice for me</button>
      <button class="sec" id="sReport">Report to the site admins</button>
      ${T.host ? '<button class="cta" id="sKick">Remove from this table</button>' : ''}
    </div>`);
  $('#sMute', m.el).onclick = () => { voice.setMuted(s.id, !muted); m.close(); };
  $('#sReport', m.el).onclick = () => { m.close(); report(s.id, s.name); };
  const k = $('#sKick', m.el); if (k) k.onclick = () => { removePlayer(s); m.close(); };
}

function removePlayer(s: SeatInfo) {
  room?.send('kick', { playerId: s.id });
  bridge.kicked(s.id);
}

function report(id: string, name: string) {
  const reasons = ['Mean or rude', 'Not okay for kids', 'Camera', 'Something else'];
  const m = modal(`<h2>Report ${esc(name)}</h2><p class="soft">The site admins see this with the table's recent chat.</p>
    <div class="seg wrap" id="rsn">${reasons.map((r, i) => `<button type="button" aria-pressed="${i === 0}">${r}</button>`).join('')}</div>
    <label class="f"><span>More detail (optional)</span><input id="rTxt" type="text" maxlength="300"></label>
    <button class="cta" id="rGo">Send report</button>`);
  let reason = reasons[0];
  $$('#rsn button', m.el).forEach(b => (b.onclick = () => { reason = b.textContent!; $$('#rsn button', m.el).forEach(x => x.setAttribute('aria-pressed', String(x === b))); }));
  $('#rGo', m.el).onclick = () => { room?.send('report', { about: id, reason, text: ($('#rTxt', m.el) as HTMLInputElement).value }); m.close(); };
}

/* ------------------------------------------------------------------ chat */
function renderChat() {
  const log = $('#chatLog');
  log.innerHTML = chat.slice(-60).map(l => (l.sys ? `<div class="sys">${esc(l.text)}</div>` : `<div><b>${esc(l.name)}</b> ${esc(l.text)}</div>`)).join('');
  log.scrollTop = log.scrollHeight;
}

/* ------------------------------------------------------------------ menu and settings */
function openMenu() {
  if (!T) return;
  const t = T, night = t.night;
  const rows = t.seats.map((s, i) => ({ s, i, pts: night?.players[i]?.points ?? 0 })).sort((a, b) => b.pts - a.pts);
  const m = modal(`<h2>${esc(t.settings.name || 'Bingo night')}</h2>
    <div class="who">${rows.map(({ s, i, pts }) => `<button class="whoRow" data-id="${esc(s.id)}">${s.bot ? '<i class="botdot"></i>' : bridge.avatarImg(s.id, s.name, 28)}<span>${esc(s.name)}${i === t.you ? ' (you)' : ''}</span>${night ? `<b>${pts}</b>` : ''}</button>`).join('')}</div>
    <div class="menu">
      ${t.status === 'waiting' && !t.youAudience ? bridge.inviteButtonHtml('Invite friends', 'sec') : ''}
      ${asksPlace() ? `<button class="sec" data-m="place">${place === 'room' ? 'You’re in the room' : place === 'remote' ? 'You’re somewhere else' : 'Where are you?'}</button>` : ''}
      <button class="sec" data-m="set">Sound and video</button>
      ${bridge.ownMenu ? '<button class="sec" data-m="friends">Friends</button><button class="sec" data-m="launcher">Launcher menu</button>' : ''}
      <button class="sec" data-m="leave">Leave table</button>
      <button class="cta" data-m="back">Back to the game</button>
    </div>`);
  const run: Record<string, () => void> = {
    place: askPlace, set: openSettings, friends: () => bridge.openLauncher('friends'), launcher: () => bridge.openLauncher('menu'), leave: leaveTable, back: () => {},
  };
  $$('[data-m]', m.el).forEach(b => (b.onclick = () => { m.close(); run[b.dataset.m!](); }));
  $$('[data-id]', m.el).forEach(b => (b.onclick = () => { const s = T?.seats.find(x => x.id === b.dataset.id); m.close(); if (s) tapSeat(s); }));
}

function openSettings() {
  const m = modal(`<h2>Sound and video</h2>
    <button class="sec wide" id="avGo">Microphone, camera, speakers and volume</button>
    <div class="togs">${lobby.toggle('caller', 'Caller voice', prefs.caller, 'Reads every number out loud.')}${lobby.toggle('nicknames', 'Bingo nicknames', prefs.nicknames, 'Such as "11, legs eleven" on 90-ball nights.')}${lobby.toggle('cameras', "Show everyone's cameras", prefs.cameras)}</div>
    <label class="f"><span>Camera size</span><input type="range" id="camSize" min="60" max="130" value="${prefs.size}"></label>`);
  $('#avGo', m.el).onclick = () => { m.close(); av.open(); };
  $$('[data-t]', m.el).forEach(b => (b.onclick = () => {
    const k = b.dataset.t as 'caller' | 'nicknames' | 'cameras', on = !prefs[k];
    setPrefs({ [k]: on });
    b.setAttribute('aria-pressed', String(on));
    if (k === 'caller' && !on) hush();
    if (k === 'cameras') club.layout();
  }));
  $('#camSize', m.el).oninput = e => { setPrefs({ size: Number((e.target as HTMLInputElement).value) }); club.layout(); };
}
