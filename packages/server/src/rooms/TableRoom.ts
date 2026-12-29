// One bingo table: up to 20 seats with cameras, an audience, and the caller. Everyone sits down before the night
// starts; anyone who comes in while it's on watches, then gets a seat for the next one. The server owns the balls, the
// cards and the clock; each person gets their own view.
import { Room, type AuthContext, type Client } from '@colyseus/core';
import {
  INKS, INK_KEYS, MAX_SEATS, STAMPS, act, blocked, createNight, hold, sanitizeSettings, skip, tick, tidy, viewFor,
  type Action, type ChatLine, type Ink, type Night, type Place, type SeatInfo, type Stamp, type TableMeta, type TableSettings, type TableView,
} from '@daub/rules';
import { randomInt, randomUUID } from 'node:crypto';
import { verifyPlayerToken, type Player } from '../auth.js';
import { config } from '../config.js';
import { outbox } from '../outbox.js';
import { seatRegistry } from '../registry.js';
import { report } from '../report.js';
import { buildResult } from '../results.js';

const MAX_AUDIENCE = 30;
const MAX_TVS = 4;
// A dropped player's seat waits 5 minutes (Game-Launcher docs/COUCH.md).
const RECONNECT_SECONDS = 300;
// A host who drops has this long to come back before someone else becomes the host.
// Someone who has been gone this long when the host starts the next night isn't dealt in.
const AWAY_AT_START_MS = 90_000;
const HOST_GRACE_MS = 60_000;
const BOT_NAMES = ['Pixel', 'Biscuit', 'Noodle', 'Waffles', 'Sprocket', 'Juniper', 'Pickles', 'Comet',
  'Marble', 'Tofu', 'Rocket', 'Pretzel', 'Clover', 'Bubbles', 'Domino', 'Peanut', 'Ziggy', 'Mango', 'Turbo', 'Sundae'];

interface Seat { id: string; name: string; fam: string | null; kid: boolean; guest: boolean; bot: boolean; ink: Ink; stamp: Stamp; sessionId: string | null; connected: boolean; left: boolean; place: Place | null; /** When they dropped. */ away?: number }
/** wants: came to play, so they get a seat when one is free. late: came in mid-night, so they only watch this one. */
type Watcher = Player & { wants: boolean; late: boolean };
type Look = { ink?: string; stamp?: string };

export class TableRoom extends Room {
  settings!: TableSettings;
  seats: Seat[] = [];
  audience = new Map<string, Watcher>();
  hostId = '';
  status: TableMeta['status'] = 'waiting';
  night: Night | null = null;
  matchId = '';
  private hostTimer: { clear(): void } | null = null;
  chat: ChatLine[] = [];
  kicked = new Set<string>();
  /** Everyone here when the night started: they can drop and come back without counting as late. */
  private present = new Set<string>();
  private lastChat = new Map<string, number>();
  private loop: { clear(): void } | null = null;
  private lastMeta = '';
  private lastStep = 0;

  onCreate(options: { settings?: Partial<TableSettings> }) {
    this.settings = sanitizeSettings(options?.settings);
    this.maxClients = MAX_SEATS + MAX_AUDIENCE + MAX_TVS;
    this.autoDispose = true;

    this.onMessage('settings', (c, m: Partial<TableSettings>) => this.hostOnly(c, () => {
      if (this.status !== 'waiting') return;
      this.settings = sanitizeSettings({ ...this.settings, ...m, name: m?.name ?? this.settings.name });
      this.changed();
    }));
    this.onMessage('start', c => this.hostOnly(c, () => this.start()));
    this.onMessage('addBot', c => this.hostOnly(c, () => this.addBot()));
    this.onMessage('removeSeat', (c, m: { seat: number }) => this.hostOnly(c, () => this.removeSeat(Number(m?.seat))));
    this.onMessage('kick', (c, m: { playerId: string }) => this.hostOnly(c, () => this.kick(String(m?.playerId ?? ''))));
    this.onMessage('skip', c => this.hostOnly(c, () => { if (this.status === 'playing' && this.night && skip(this.night, Date.now())) this.moved(); }));
    // After a night the host plays the same games again, or takes everyone back to the lobby.
    this.onMessage('again', c => this.hostOnly(c, () => { if (this.lobby()) this.start(); }));
    this.onMessage('lobby', c => this.hostOnly(c, () => this.lobby()));
    this.onMessage('look', (c, m: Look) => this.setLook(c, m));
    this.onMessage('sit', c => this.sit(c));
    this.onMessage('stand', c => this.stand(c));
    this.onMessage('place', (c, m: { place?: string }) => this.setPlace(c, m?.place));
    this.onMessage('act', (c, a: Action) => this.act(c, a));
    this.onMessage('chat', (c, m: { text: string }) => this.say(c, m?.text));
    this.onMessage('report', (c, m: { about?: string; reason?: string; text?: string }) => void this.report(c, m));
    this.onMessage('ping', c => c.send('pong', Date.now()));
    this.changed();
  }

  async onAuth(_c: Client, _o: unknown, ctx: AuthContext): Promise<Player> {
    const p = await verifyPlayerToken(ctx.token);
    if (this.kicked.has(p.id)) throw new Error('The host removed you from this table');
    return p;
  }

  onJoin(client: Client, options: { watch?: boolean } & Look, player: Player) {
    const mine = this.seats.find(s => !s.bot && s.id === player.id);
    if (mine) {
      // The same player on another phone or tab: this one takes the seat over.
      const old = mine.sessionId !== client.sessionId && this.clients.find(c => c.sessionId === mine.sessionId);
      mine.sessionId = client.sessionId; mine.connected = true; mine.left = false;
      if (old) old.leave(4002);
      this.system(`${mine.name} is back.`);
    } else if (player.tv) {
      if (this.audience.size - this.watchers().length >= MAX_TVS) throw new Error('This table is already on a few TVs');
      this.audience.set(client.sessionId, { ...player, wants: false, late: false });
    } else if (options?.watch || this.status !== 'waiting' || this.humanSeats() >= MAX_SEATS) {
      if (this.watchers().length >= MAX_AUDIENCE) throw new Error('The audience is full');
      const late = this.status === 'playing' && !this.present.has(player.id);
      this.audience.set(client.sessionId, { ...player, wants: !options?.watch, late });
      this.system(late && !options?.watch ? `${player.name} is here for the next night.` : `${player.name} joined the audience.`);
    } else {
      this.takeSeat(client, player);
      this.setLook(client, options);
    }
    this.fixHost();
    client.send('chatHistory', this.chat.slice(-80));
    this.changed();
  }

  async onLeave(client: Client, consented: boolean) {
    if (this.audience.delete(client.sessionId)) return this.changed();
    const seat = this.seats.find(s => s.sessionId === client.sessionId);
    if (!seat) return;
    seat.connected = false; seat.away = Date.now();
    // They dropped (locked phone, bad Wi-Fi): the seat waits, in the lobby too.
    if (!consented) {
      this.watchHost();
      this.system(`${seat.name} lost connection. Saving the seat for ${RECONNECT_SECONDS / 60} minutes.`);
      this.changed();
      try {
        const back = await this.allowReconnection(client, RECONNECT_SECONDS);
        if (seat.sessionId !== client.sessionId || !this.seats.includes(seat)) return void back.leave(4002);
        seat.sessionId = back.sessionId; seat.connected = true;
        this.system(`${seat.name} is back.`);
        this.fixHost();
        return this.changed();
      } catch { /* gone */ }
      // Back on another phone meanwhile, or removed: this old connection has nothing to say about the seat.
      if (seat.sessionId !== client.sessionId || seat.connected || !this.seats.includes(seat)) return;
    }
    if (this.status === 'playing') { seat.left = true; this.system(`${seat.name} left. A computer looks after their cards.`); }
    else if (this.status === 'over') seat.left = true; // the final scores still list them
    else { this.seats.splice(this.seats.indexOf(seat), 1); this.system(`${seat.name} left.`); }
    this.fixHost();
    this.changed();
  }

  onDispose() {
    seatRegistry.remove(this.roomId);
    this.loop?.clear();
  }

  /* ------------------------------------------------------------ seats */
  /** The audience without the TVs. */
  private watchers() { return [...this.audience.values()].filter(p => !p.tv); }
  private humanSeats() { return this.seats.filter(s => !s.bot).length; }
  /** The ink the fewest people have. */
  private freeInk() { const used = (k: Ink) => this.seats.filter(s => s.ink === k).length; return [...INK_KEYS].sort((a, b) => used(a) - used(b))[0]; }
  private uniqueName(n: string) { let name = n, k = 2; while (this.seats.some(s => s.name === name)) name = `${n} ${k++}`; return name; }

  private takeSeat(client: Client, p: Player) {
    if (this.seats.length >= MAX_SEATS) { const b = this.seats.findIndex(s => s.bot); if (b < 0) throw new Error('This table is full'); this.seats.splice(b, 1); }
    this.seats.push({ id: p.id, name: this.uniqueName(p.name), fam: p.fam, kid: p.kid, guest: p.guest, bot: false, ink: this.freeInk(), stamp: 'dot', sessionId: client.sessionId, connected: true, left: false, place: null });
    if (!this.hostId) this.hostId = p.id;
    this.system(`${p.name} sat down.`);
  }

  private sit(c: Client) {
    const p = this.audience.get(c.sessionId);
    if (!p || p.tv || this.status !== 'waiting') return;
    if (this.humanSeats() >= MAX_SEATS) return c.send('error', 'Every seat is taken');
    this.audience.delete(c.sessionId);
    this.takeSeat(c, p);
    this.changed();
  }

  /** In the room, or somewhere else? Can change at any time, also during a game. */
  private setPlace(c: Client, place?: string) {
    const seat = this.seats.find(s => s.sessionId === c.sessionId);
    if (!seat || (place !== 'room' && place !== 'remote') || seat.place === place) return;
    seat.place = place;
    this.changed();
  }

  /** The player's dauber: ink colour and stamp shape. Picked in the lobby. */
  private setLook(c: Client, m?: Look) {
    const seat = this.seats.find(s => s.sessionId === c.sessionId);
    if (!seat || this.status !== 'waiting' || !m || typeof m !== 'object') return;
    const was = seat.ink + seat.stamp;
    if (typeof m.ink === 'string' && Object.hasOwn(INKS, m.ink)) seat.ink = m.ink as Ink;
    if (typeof m.stamp === 'string' && Object.hasOwn(STAMPS, m.stamp)) seat.stamp = m.stamp as Stamp;
    if (was !== seat.ink + seat.stamp) this.changed();
  }

  private stand(c: Client) {
    const seat = this.seats.find(s => s.sessionId === c.sessionId);
    if (!seat || this.status !== 'waiting') return;
    this.seats.splice(this.seats.indexOf(seat), 1);
    this.audience.set(c.sessionId, { id: seat.id, name: seat.name, fam: seat.fam, kid: seat.kid, guest: seat.guest, tv: false, wants: false, late: false });
    this.fixHost();
    this.changed();
  }

  private fixHost() {
    const here = this.seats.filter(s => !s.bot && s.connected && !s.left);
    const host = this.seats.find(s => s.id === this.hostId && !s.bot && !s.left);
    // A host who dropped keeps the job for a minute (watchHost).
    if (host?.connected) { this.hostTimer?.clear(); this.hostTimer = null; return; }
    if (host && this.hostTimer) return;
    // Otherwise a grown-up with an account, then anyone.
    this.hostId = (here.find(s => !s.kid && !s.guest) ?? here[0])?.id ?? host?.id ?? '';
  }

  /** The host's connection dropped: pass the job on if they aren't back in a minute. */
  private watchHost() {
    const id = this.hostId;
    if (this.hostTimer || this.seats.find(s => s.id === id)?.connected !== false) return;
    this.hostTimer = this.clock.setTimeout(() => {
      this.hostTimer = null;
      this.fixHost();
      if (this.hostId !== id) this.system(`${this.seats.find(s => s.id === this.hostId)?.name} is the host now.`);
      this.changed();
    }, config.pace === 1 ? HOST_GRACE_MS : 1500);
  }

  private hostOnly(c: Client, fn: () => void) {
    const seat = this.seats.find(s => s.sessionId === c.sessionId);
    if (!seat || seat.id !== this.hostId) return c.send('error', 'Only the host can do that');
    fn();
  }

  private addBot() {
    if (this.status !== 'waiting' || this.seats.length >= MAX_SEATS) return;
    const name = BOT_NAMES.find(n => !this.seats.some(s => s.name === n)) ?? 'Bot';
    this.seats.push({ id: `bot-${randomUUID().slice(0, 8)}`, name, fam: null, kid: false, guest: false, bot: true, ink: this.freeInk(), stamp: 'dot', sessionId: null, connected: true, left: false, place: null });
    this.changed();
  }

  private removeSeat(i: number) {
    const s = this.seats[i];
    if (this.status !== 'waiting' || !s?.bot) return;
    this.seats.splice(i, 1);
    this.changed();
  }

  private kick(playerId: string) {
    if (playerId === this.hostId) return;
    const seat = this.seats.find(s => !s.bot && s.id === playerId);
    const aud = [...this.audience.entries()].find(([, p]) => p.id === playerId);
    if (!seat && !aud) return;
    this.kicked.add(playerId);
    const sid = seat?.sessionId ?? aud?.[0];
    if (seat) {
      if (this.status === 'playing') { seat.left = true; seat.connected = false; seat.sessionId = null; }
      else this.seats.splice(this.seats.indexOf(seat), 1);
    }
    if (aud) this.audience.delete(aud[0]);
    this.system(`The host removed ${seat?.name ?? aud?.[1].name}.`);
    this.clients.find(c => c.sessionId === sid)?.leave(4001);
    this.changed();
  }

  /* ------------------------------------------------------------ the night */
  private start() {
    if (this.status === 'playing') return;
    this.seats = this.seats.filter(s => s.bot || s.connected || Date.now() - (s.away ?? 0) < AWAY_AT_START_MS);
    const players = this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, ink: s.ink, stamp: s.stamp }));
    this.night = createNight(this.settings, players, randomInt(2 ** 32), Date.now(), config.pace);
    this.matchId = `${this.roomId}-${randomUUID().slice(0, 8)}`;
    this.status = 'playing';
    this.present = new Set([...this.seats, ...this.audience.values()].map(p => p.id));
    this.system('Eyes down. The night has started.');
    this.loop?.clear();
    this.lastStep = Date.now();
    this.loop = this.clock.setInterval(() => this.step(), config.pace === 1 ? 100 : 10);
    this.changed();
  }

  /** A computer plays this seat: a bot, or someone who left or whose seat ran out of time. */
  private auto = (seat: number) => { const s = this.seats[seat]; return !s || s.bot || s.left; };

  private step() {
    const n = this.night, now = Date.now(), gap = now - this.lastStep;
    this.lastStep = now;
    if (!n || this.status !== 'playing') return;
    // Everyone's phone is asleep: the caller waits, for as long as somebody's seat is being saved.
    if (this.seats.some(s => !s.bot && !s.left) && !this.seats.some(s => !s.bot && s.connected)) return hold(n, gap);
    if (tick(n, now, this.auto)) this.moved();
  }

  private moved() {
    if (this.night!.phase === 'over') this.finish();
    else this.changed();
  }

  private finish() {
    this.loop?.clear(); this.loop = null;
    this.status = 'over';
    if (this.seats.some(s => !s.bot)) {
      const result = buildResult({ matchId: this.matchId, game: config.gameId, tableName: this.tableName(), night: this.night!, left: this.seats.map(s => s.left) });
      void outbox.enqueue(result).catch(e => console.error('[table] result not saved', e));
    }
    this.system('That was the last game of the night.');
    this.changed();
  }

  /** Back to the lobby after a night. */
  private lobby() {
    if (this.status !== 'over') return false;
    // Someone who only just dropped keeps their seat.
    this.seats = this.seats.filter(s => s.bot || !s.left);
    this.night = null; this.status = 'waiting'; this.matchId = '';
    // Whoever turned up during the night and wants to play sits down now, first come first seated.
    for (const [sessionId, p] of [...this.audience]) {
      p.late = false;
      const client = this.clients.find(c => c.sessionId === sessionId);
      if (!p.wants || !client || this.humanSeats() >= MAX_SEATS) continue;
      this.audience.delete(sessionId);
      this.takeSeat(client, p);
    }
    this.fixHost();
    this.changed();
    return true;
  }

  private act(c: Client, a: Action) {
    const n = this.night, seat = this.seats.findIndex(s => s.sessionId === c.sessionId);
    if (!n || this.status !== 'playing' || seat < 0) return;
    const r = act(n, seat, a, Date.now());
    if (r.error) c.send('notice', { text: r.error, error: true });
    if (r.news) this.changed();
  }

  /* ------------------------------------------------------------ chat and reports */
  private say(c: Client, raw: string) {
    const p = this.who(c);
    const text = tidy(raw, 200);
    if (!p || !text || Date.now() - (this.lastChat.get(c.sessionId) ?? 0) < 700) return;
    this.lastChat.set(c.sessionId, Date.now());
    if (blocked(text)) return c.send('notice', { text: 'The family filter stopped that message.', error: true });
    this.push({ at: Date.now(), id: p.id, name: p.name, text });
  }
  private system(text: string) { this.push({ at: Date.now(), id: '', name: '', text, sys: true }); }
  private push(l: ChatLine) { this.chat.push(l); if (this.chat.length > 150) this.chat.shift(); this.broadcast('chat', l); }

  private async report(c: Client, m: { about?: string; reason?: string; text?: string }) {
    const p = this.who(c); if (!p) return;
    await report({ id: p.id, name: p.name, fam: p.fam, kid: p.kid } as Player, { about: m?.about, reason: [m?.reason, m?.text ? `Answer: "${tidy(m.text, 120)}"` : ''].filter(Boolean).join(' · '), room: this.roomId, recentChat: this.chat.slice(-20) }).catch(() => {});
    c.send('notice', { text: 'Thanks. The report went to the site admins.' });
  }

  private who(c: Client): { id: string; name: string; fam: string | null; kid: boolean } | null {
    const s = this.seats.find(x => x.sessionId === c.sessionId);
    if (s) return s;
    return this.audience.get(c.sessionId) ?? null;
  }

  /* ------------------------------------------------------------ views and listing */
  private tableName() { return this.settings.name || `${this.seats.find(s => s.id === this.hostId)?.name ?? 'A'}’s table`; }

  private changed() {
    const seats: SeatInfo[] = this.seats.map(s => ({ id: s.id, name: s.name, bot: s.bot, kid: s.kid, guest: s.guest, ink: s.ink, stamp: s.stamp, connected: s.bot || s.connected, host: s.id === this.hostId, fam: s.fam, place: s.place }));
    const audience = this.watchers().map(p => ({ id: p.id, name: p.name }));
    const base = { roomId: this.roomId, settings: this.settings, status: this.status, seats, audience, tv: this.audience.size > audience.length, now: Date.now() };
    for (const c of this.clients) {
      const seat = this.seats.findIndex(s => s.sessionId === c.sessionId), aud = this.audience.get(c.sessionId);
      const v: TableView = {
        ...base, you: seat >= 0 ? seat : null, youAudience: !!aud, late: !!aud?.late, host: seat >= 0 && this.seats[seat].id === this.hostId,
        night: this.night && viewFor(this.night, seat >= 0 ? seat : null),
      };
      c.send('view', v);
    }
    seatRegistry.set(this.roomId, [...this.seats.filter(s => !s.bot).map(s => s.id), ...[...this.audience.values()].map(a => a.id)]);
    void this.publishMeta();
  }

  private async publishMeta() {
    const n = this.night, s = this.settings;
    const meta: TableMeta = {
      name: this.tableName(), host: this.seats.find(x => x.id === this.hostId)?.name ?? '', balls: s.balls, games: s.balls === 75 ? s.games.length : s.tickets, cards: s.cards, pace: s.pace,
      status: this.status, open: s.open,
      seats: this.seats.map(x => ({ id: x.id, name: x.name, fam: x.fam, bot: x.bot })), humans: this.humanSeats(), audience: this.watchers().length, max: MAX_SEATS,
      progress: !n ? 'In the lobby' : this.status === 'over' ? 'Results' : `Game ${n.rounds[n.r].game} of ${n.rounds[n.r].of}`,
    };
    const key = JSON.stringify(meta);
    if (key === this.lastMeta) return;
    this.lastMeta = key;
    await this.setMetadata(meta);
  }
}
