# What the launcher and Daub Club send each other

The full contract is Game-Launcher's `docs/LAUNCHER_SYNC.md`. `packages/launcher-mock` answers every call below. This page
only lists what is particular to this game.

| Thing | Value |
| --- | --- |
| Game id, token audience | `daub-club` |
| Path | `/play/daub-club/`, prefix stripped before it reaches the container |
| Ladders | None. Every result has `ranked: false` and `ladder: null` |
| Shared secret | `LAUNCHER_RESULT_SECRET` here, `GAME_RESULT_SECRET_DAUB_CLUB` in the launcher's `.env` |
| Voice and video | The launcher's LiveKit server (`LIVEKIT_*`). Without it, tables work with no cameras |

## Results: `POST /v1/matches`

One result per night, signed, sent once every seat is final and retried from `/data` until the launcher has it.

- `seats[].place`: by points. Equal points share a place. When nobody scored, everyone is level and nobody has `won`.
- `seats[].finalCash`: the night's points. The launcher's shared score field has that name.
- `rules`: `balls`, `games`, `cards`, `pace`, `autoDaub`, `lastNumber`.
- `seats[].stats`:

| Key | Meaning |
| --- | --- |
| `points` | Points this night |
| `bingos` | Good claims |
| `won` | 1 for the night's winner or winners |
| `fastest` | Fewest balls to a bingo this night. Left out when the player had none, so it never counts as 0 |
| `blackouts` | Blackouts and full houses |
| `falseCalls` | Claims that were not a bingo |

## The frame

`launcher-bridge.ts` tells the launcher which table this is and how many seats are open, and shows avatars and invites.
`#join=<table>` opens a table, `#watch=<table>&tv=1` shows it on a TV without cards, and `#quiet=1` marks a phone that
scanned the TV's code, so it asks "Where are you playing from?".
