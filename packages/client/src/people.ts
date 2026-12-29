// Who is around the table: their name, ink, mic and camera. The 3D stands, the lobby and the podium all paint from here.
import { INKS, type SeatInfo } from '@daub/rules';
import { bridge } from './launcher-bridge.js';
import { FACE } from './paint.js';
import { voice } from './voice.js';

export interface Person {
  id: string; name: string; ink: string; muted: boolean; talking: boolean; away: boolean;
  /** One number from a bingo. */
  near: boolean;
  /** A short yellow tag, such as "Bingo!". */
  note: string;
}
/** Live video for this person, or their picture, or neither. */
export interface Face { video: HTMLVideoElement | null; picture: HTMLImageElement | null }
export const FACE_W = 320, FACE_H = 250;

const people = new Map<string, Person>();
const seats = new Map<string, { s: SeatInfo; me: boolean }>();

/** The same object for as long as someone is here, kept up to date with their seat and the voice call. */
export function person(s: SeatInfo, me: boolean): Person {
  let p = people.get(s.id);
  if (!p) people.set(s.id, (p = { id: s.id, name: '', ink: '', muted: false, talking: false, away: false, near: false, note: '' }));
  seats.set(s.id, { s, me });
  p.name = s.name; p.ink = INKS[s.ink]; p.away = !s.connected;
  refresh();
  return p;
}

/** Mics and speaking change much more often than the table does. */
export function refresh() {
  for (const [id, { s, me }] of seats) {
    const p = people.get(id)!;
    const here = !s.bot && s.place !== 'room' && !!voice.room;
    p.muted = here && me && !voice.micOn;
    p.talking = here && voice.isTalking(id, me);
  }
}

export function forget() { people.clear(); seats.clear(); }

/* ------------------------------------------------------------------ pictures */
const pictures = new Map<string, { raw: string; img: HTMLImageElement; ok: boolean }>();
function picture(s: SeatInfo): HTMLImageElement | null {
  if (s.bot) return null;
  const raw = bridge.avatar(s.id, s.name);
  const had = pictures.get(s.id);
  if (had?.raw === raw) return had.ok ? had.img : null;
  const img = new Image(), e = { raw, img, ok: false };
  pictures.set(s.id, e);
  // A picture from another site would lock the 3D canvas, so it has to allow this one.
  img.crossOrigin = 'anonymous';
  img.onload = () => { e.ok = true; };
  // The bridge escapes the address for use in HTML.
  const plain = document.createElement('textarea');
  plain.innerHTML = raw;
  img.src = plain.value;
  return null;
}

export function face(id: string): Face {
  const q = seats.get(id);
  if (!q) return { video: null, picture: null };
  const video = q.s.place === 'room' || q.s.bot ? null : (q.me ? voice.localVideo : voice.videos.get(id)) ?? null;
  if (video?.paused) void video.play().catch(() => {});
  return { video, picture: picture(q.s) };
}

/** Paint someone's camera, or their picture, with their name under it. */
export function paintFace(g: CanvasRenderingContext2D, p: Person, { video, picture }: Face) {
  g.textBaseline = 'middle';
  if (video && video.readyState >= 2 && video.videoWidth) {
    // Fill the frame, cropping whatever doesn't fit.
    const k = Math.max(FACE_W / video.videoWidth, FACE_H / video.videoHeight),
      w = video.videoWidth * k,
      h = video.videoHeight * k;
    g.drawImage(video, (FACE_W - w) / 2, (FACE_H - h) / 2, w, h);
  } else {
    g.fillStyle = '#13282d';
    g.fillRect(0, 0, FACE_W, FACE_H);
    g.save();
    g.beginPath();
    g.arc(FACE_W / 2, 102, 62, 0, 7);
    g.fillStyle = p.ink;
    g.fill();
    if (picture) {
      g.clip();
      g.drawImage(picture, FACE_W / 2 - 58, 44, 116, 116);
    } else {
      g.fillStyle = '#fff';
      g.font = '800 64px ' + FACE;
      g.textAlign = 'center';
      g.fillText([...p.name][0]?.toUpperCase() ?? '?', FACE_W / 2, 107);
    }
    g.restore();
  }
  if (p.away) {
    g.fillStyle = 'rgba(6,16,18,.72)';
    g.fillRect(0, 0, FACE_W, FACE_H);
  }
  g.fillStyle = 'rgba(6,16,18,.86)';
  g.fillRect(0, 202, FACE_W, 48);
  g.textAlign = 'left';
  g.fillStyle = '#fff';
  g.font = '700 29px ' + FACE;
  let name = p.name;
  while (name.length > 2 && g.measureText(name).width > (p.muted ? 252 : 292)) name = name.slice(0, -2) + '\u2026';
  g.fillText(name, 14, 227);
  if (p.muted) {
    g.strokeStyle = '#ff6d76';
    g.lineWidth = 4;
    g.lineCap = 'round';
    g.beginPath();
    g.roundRect(288, 211, 12, 19, 6);
    g.moveTo(280, 240);
    g.lineTo(308, 208);
    g.stroke();
  }
  const tag = p.away ? 'Away' : p.note || (p.near ? '1 away' : '');
  if (tag) {
    g.font = '800 26px ' + FACE;
    const w = g.measureText(tag).width + 30;
    g.fillStyle = p.away ? '#c9d6d8' : '#ffe06a';
    g.beginPath();
    g.roundRect(FACE_W - w - 10, 10, w, 42, 21);
    g.fill();
    g.fillStyle = '#14262b';
    g.textAlign = 'center';
    g.fillText(tag, FACE_W - w / 2 - 10, 32);
  }
}

/** Paint every canvas on the page that shows a person. */
export function paintPage(root: ParentNode) {
  for (const c of root.querySelectorAll<HTMLCanvasElement>('canvas[data-face]')) {
    const p = people.get(c.dataset.face!);
    if (p) paintFace(c.getContext('2d')!, p, face(p.id));
  }
}
