// Every sound is made in code. The volume is the launcher's game volume; the speaker button here mutes the game.
import { av } from './launcher-av.js';
import { prefs } from './prefs.js';

let ac: AudioContext | null = null;
/** Browsers only allow sound after a tap (a TV gets its tap on the launcher's TV page). */
export function wakeSound() {
  try { ac ??= new AudioContext(); void ac.resume(); } catch { /* no sound here */ }
}
addEventListener('pointerdown', wakeSound);
addEventListener('keydown', wakeSound);

const volume = () => (prefs.sound ? av.get().gameVolume / 100 : 0);

function tone(from: number, secs: number, type: OscillatorType = 'sine', loud = 0.2, to = from, at = 0) {
  if (!ac || !volume()) return;
  const t = ac.currentTime + at, o = ac.createOscillator(), g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(from, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + secs);
  g.gain.setValueAtTime(loud * volume(), t);
  g.gain.exponentialRampToValueAtTime(0.0008, t + secs);
  o.connect(g).connect(ac.destination);
  o.start(t); o.stop(t + secs);
}
function hiss(secs: number, freq: number, loud: number) {
  if (!ac || !volume()) return;
  const n = Math.floor(ac.sampleRate * secs), buf = ac.createBuffer(1, n, ac.sampleRate), a = buf.getChannelData(0);
  for (let i = 0; i < n; i++) a[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = ac.createBufferSource(), q = ac.createBiquadFilter(), g = ac.createGain();
  s.buffer = buf; q.type = 'bandpass'; q.frequency.value = freq; g.gain.value = loud * volume();
  s.connect(q).connect(g).connect(ac.destination);
  s.start();
}

const SOUNDS = {
  suck: () => hiss(0.8, 700, 0.14),
  whoosh: () => hiss(0.4, 1500, 0.12),
  click: () => tone(900, 0.06, 'triangle', 0.22, 500),
  dab: () => { tone(170, 0.1, 'sine', 0.5, 70); hiss(0.05, 900, 0.2); },
  bell: () => [0, 0.16, 0.32].forEach(t => tone(1180, 0.5, 'triangle', 0.22, 1170, t)),
  win: () => [523, 659, 784, 1047, 1319].forEach((f, i) => tone(f, 0.5, 'triangle', 0.2, f, i * 0.11)),
  no: () => [330, 247].forEach((f, i) => tone(f, 0.35, 'sawtooth', 0.09, f * 0.96, i * 0.2)),
  tick: () => tone(1500, 0.04, 'square', 0.05),
  read: () => tone(990, 0.09, 'triangle', 0.13),
};
export const sound = (k: keyof typeof SOUNDS) => SOUNDS[k]();

/** The caller's voice, read out by the device. */
export function say(text: string) {
  if (!prefs.caller || !volume() || !window.speechSynthesis) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US'; u.rate = 1.02; u.volume = volume();
    speechSynthesis.speak(u);
  } catch { /* no voices on this device */ }
}
export function hush() { try { speechSynthesis.cancel(); } catch { /* no voices */ } }
