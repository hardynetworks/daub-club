// What the hub and table rooms send each other (shared by server and client).
import type { Balls } from './bingo.js';
import type { Ink, NightView, Pace, Stamp, TableSettings } from './night.js';

export type Status = 'waiting' | 'playing' | 'over';

/** Colyseus room metadata for a table, shown in the hub's Live now list. */
export interface TableMeta {
  name: string;
  host: string;
  balls: Balls;
  games: number;
  cards: number;
  pace: Pace;
  status: Status;
  open: boolean;
  seats: { id: string; name: string; fam: string | null; bot: boolean }[];
  humans: number;
  audience: number;
  max: number;
  progress: string;
}

/** In the room with the TV and the others (no mic or camera), or joining from somewhere else. */
export type Place = 'room' | 'remote';

export interface SeatInfo {
  id: string; name: string; bot: boolean; kid: boolean; guest: boolean; ink: Ink; stamp: Stamp; connected: boolean; host: boolean; fam: string | null;
  /** Null until they've been asked. Only big groups and tables on a TV ask. */
  place: Place | null;
}

/** Everything a client needs for the table screen. `night` is null in the lobby. */
export interface TableView {
  roomId: string;
  settings: TableSettings;
  status: Status;
  seats: SeatInfo[];
  you: number | null;
  audience: { id: string; name: string }[];
  /** A TV is showing this table. */
  tv: boolean;
  youAudience: boolean;
  /** You came in while a night was on: you watch, and sit down when it ends. */
  late: boolean;
  host: boolean;
  night: NightView | null;
  now: number;
}

export interface ChatLine { at: number; id: string; name: string; text: string; sys?: boolean }
