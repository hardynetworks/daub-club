import { PATTERNS, standings, type Night } from '@daub/rules';

/** One finished night, as sent to the launcher's POST /v1/matches (schema 1, see Game-Launcher docs/LAUNCHER_SYNC.md). Always casual. */
export interface MatchResult {
  schema: 1;
  matchId: string;
  game: string;
  ranked: false;
  ladder: null;
  tableName: string;
  rules: Record<string, unknown>;
  startedAt: string;
  endedAt: string;
  endReason: string;
  rounds: number;
  seed: number;
  seats: {
    seat: number; playerId: string | null; displayName: string; bot: boolean; botLevel: number | null; place: number;
    /** The night's points. Named finalCash because that is the launcher's shared score field. */
    finalCash: number; timedOutTurns: number; leftEarly: boolean;
    stats: Record<string, number>;
  }[];
}

export function buildResult(o: { matchId: string; game: string; tableName: string; night: Night; left: boolean[] }): MatchResult {
  const n = o.night, s = n.settings, rows = standings(n);
  return {
    schema: 1, matchId: o.matchId, game: o.game, ranked: false, ladder: null, tableName: o.tableName,
    rules: { balls: s.balls, games: n.rounds.map(r => r.key), cards: s.cards, pace: s.pace, autoDaub: s.autoDaub, lastNumber: s.lastNumber },
    startedAt: new Date(n.startedAt).toISOString(), endedAt: new Date(n.endedAt || Date.now()).toISOString(),
    endReason: s.balls === 75 ? s.games.map(k => PATTERNS[k].name).join(', ') : `90-ball tickets, ${s.tickets} ${s.tickets === 1 ? 'game' : 'games'}`,
    rounds: n.rounds.length, seed: n.seed,
    seats: rows.sort((a, b) => a.seat - b.seat).map(r => {
      const p = n.players[r.seat], st = n.stats[r.seat];
      // A night nobody scored in has no winner.
      const won = r.place === 1 && r.points > 0;
      return {
        seat: r.seat, playerId: p.bot ? null : p.id, displayName: p.name, bot: p.bot, botLevel: p.bot ? 1 : null, place: r.place,
        finalCash: r.points, timedOutTurns: 0, leftEarly: o.left[r.seat] ?? false,
        stats: {
          points: r.points, bingos: st.bingos, blackouts: st.blackouts, falseCalls: st.falseCalls, won: won ? 1 : 0,
          // Left out without a bingo, so it never counts as a record of 0 balls.
          ...(st.fastest ? { fastest: st.fastest } : {}),
        },
      };
    }),
  };
}
