// The end of the night: the podium and everyone's points.
import { PATTERNS, type TableView } from '@daub/rules';
import { faceCanvas } from './lobby.js';
import { paintPage, person } from './people.js';
import { $, esc } from './ui.js';

let key = '';
export function render(t: TableView) {
  const g = t.night!, rows = g.standings ?? [], first = rows[0], you = t.you;
  t.seats.forEach((s, i) => { const p = person(s, i === you); p.near = false; p.note = ''; });
  const k = JSON.stringify([g.id, t.host, t.youAudience, t.seats.length]);
  if (k === key) return paint();
  key = k;
  const winners = rows.filter(r => r.place === 1 && r.points > 0), names = winners.map(r => (r.seat === you ? 'You' : g.players[r.seat].name));
  const title = !winners.length ? 'Nobody won tonight' : names.length === 1 ? (names[0] === 'You' ? 'You win the night' : `${names[0]} wins the night`) : `${names.slice(0, -1).join(', ')} and ${names.at(-1)} share the night`;
  const top = rows.filter(r => r.points > 0).slice(0, 3), podium = [top[1], top[0], top[2]].filter(Boolean);
  const host = t.seats.find(s => s.host);
  $('#results').innerHTML = `<div class="wide"><h1 class="mid">${esc(title)}</h1>
    <div class="pod3 n${podium.length}">${podium.map(r => `<div class="${r === first ? 'g' : ''}">${faceCanvas(g.players[r.seat].id)}<b>${esc(g.players[r.seat].name)}</b>${r.points} points</div>`).join('')}</div>
    <section class="p narrow"><table class="board"><tr><th></th><th>Player</th><th>Games won</th><th>Points</th></tr>${rows.map(r => `<tr${r.seat === you ? ' class="me"' : ''}><td>${r.points ? r.place : ''}</td><td>${esc(g.players[r.seat].name)}</td><td>${r.won.map(x => PATTERNS[x].name).join(', ') || 'None'}</td><td>${r.points}</td></tr>`).join('')}</table>
    <div class="btns mid">${t.host ? '<button type="button" class="cta" data-go="again">Play another night</button><button type="button" class="sec" data-go="lobby">Change the games</button>' : `<p class="soft">${esc(host?.name ?? 'The host')} picks what happens next.</p>`}</div></section></div>`;
  paint();
}
export const paint = () => { if (!$('#results').hidden) paintPage($('#results')); };
export const reset = () => { key = ''; };
