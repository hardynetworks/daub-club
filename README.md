# Daub Club

A bingo night in a 3D hall for the family game launcher: live cameras around the room, a ball blower, a caller who reads
the numbers out, paper cards you daub yourself, and a big BINGO button. Runs in the browser on computers, phones and TVs.

## The game

- **1 to 20 seats**, 1 to 6 cards each, computer players for empty seats, and an audience.
- **75-ball**: cards run B 1-15 to O 61-75 with a free center. The host lines up to 10 games from 11 patterns.
- **90-ball**: tickets come from strips of six that hold every number once. Each game pays one line, two lines and a full
  house on the same tickets.
- **A claim stops the balls.** The caller reads the card back against the balls that were *called*, not against the ink.
  A good bingo asks "Any other bingos?" before the game closes, and winners split the points. A bad one costs nothing:
  play goes on with the ball that was waiting, and that player waits for the next ball before calling again.
- **Speed**: Easy 15 seconds a ball, Normal 12, Quick 9.
- **House rules**: mark cards by hand or for everyone, light up called numbers, the last number must be part of the
  bingo, show who is one away.
- The most points at the end of the night wins. Bingo is luck, so results are always casual: no ladders and no ranks.

| Here | You may know it as |
| --- | --- |
| Night | Session |
| Any line, Blackout | Straight-line bingo, Coverall |
| Crazy L, Postage stamp, Picture frame | The usual hall names |
| Full house | Housie, full card |

## Layout

| Package | What it is |
| --- | --- |
| `packages/rules` | Cards, patterns, claims and the whole night as a state machine; shared types; the word filter |
| `packages/server` | Colyseus server: `hub` room (open tables, quick start) and `table` rooms; voice tokens, results outbox, reports |
| `packages/client` | Vite, TypeScript and three.js: hub, table lobby, the hall, results |
| `packages/launcher-mock` | Dev stand-in for the launcher (sign-in, settings, signed results, reports) |

The server owns the balls, the cards and the clock. `viewFor` in `packages/rules/src/night.ts` decides what each screen may
see: never the balls still to come, never the seed, never another player's whole hand.

In the client, `scene.ts` draws the hall and knows nothing about the rules, `club.ts` follows the server and drives it, and
`people.ts` paints cameras and avatars. `launcher-av.ts`, `launcher-bridge.ts` and `voice.ts` are the same files in
every launcher game: change them there too.

## Develop

```sh
npm install
npm run build
npm run dev        # dev launcher :4000, game server :2567, client :5173
npm test
```

Open http://localhost:5173 in a few windows and sign in with different names. `TABLE_PACE=0.25 npm run dev` runs the
clocks four times faster.

## Deploy

The launcher builds and runs it from `games/daub-club/compose.yml` in Game-Launcher (profile `daub-club`, served at
`/play/daub-club/`). One container: the server also serves the built client. See `deploy/Dockerfile` and
`packages/server/.env.example` for settings. Keep one copy running: tables live in memory.

What the launcher sends and gets back: [docs/launcher-sync.md](docs/launcher-sync.md).
