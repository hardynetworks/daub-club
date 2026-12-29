import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, type Room } from 'colyseus.js';
import { createHmac } from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { verify, type TableView } from '@daub/rules';
import { config } from '../src/config.js';

const SECRET = 'test-secret';
let port = 0;
let shutdown: () => Promise<void>;
/** A pretend launcher: keeps every result whose signature is right. */
const results: any[] = [];
const launcher = http.createServer((req, res) => {
  let body = '';
  req.on('data', d => (body += d));
  req.on('end', () => {
    const m = /^t=(\d+),v1=([0-9a-f]+)$/.exec(String(req.headers['x-game-signature']));
    const ok = !!m && createHmac('sha256', SECRET).update(`${m[1]}.${body}`).digest('hex') === m[2];
    if (ok && req.url === '/v1/matches') results.push(JSON.parse(body));
    res.writeHead(ok ? 201 : 401, { 'content-type': 'application/json' }).end('{}');
  });
});

beforeAll(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'daub-'));
  await new Promise<void>(ok => launcher.listen(0, '127.0.0.1', ok));
  const apiUrl = `http://127.0.0.1:${(launcher.address() as AddressInfo).port}`;
  Object.assign(config, { devAuth: true, dataDir: dir, pace: 0.008 });
  Object.assign(config.launcher, { apiUrl, resultSecret: SECRET });
  const { outbox } = await import('../src/outbox.js');
  Object.assign((outbox as any).opts, { dataDir: dir, apiUrl, secret: SECRET });
  (outbox as any).dir = path.join(dir, 'outbox');
  await outbox.start(100);
  const { createApp } = await import('../src/app.js');
  const { gameServer } = createApp();
  port = 30000 + Math.floor(Math.random() * 20000);
  await gameServer.listen(port);
  shutdown = async () => { outbox.stop(); await gameServer.gracefullyShutdown(false); launcher.close(); };
});
afterAll(async () => { await shutdown?.(); });

function client(name: string) {
  const c = new Client(`ws://127.0.0.1:${port}`);
  c.auth.token = `dev:${name}`;
  return c;
}
const ignore = (room: Room, ...types: string[]) => types.forEach(t => room.onMessage(t, () => {}));

/** Someone at the table. Keeps the newest view and waits for the one you want. */
class Guest {
  view: TableView | null = null;
  notices: string[] = [];
  private waits: { want: (v: TableView) => boolean; ok: (v: TableView) => void }[] = [];
  constructor(public room: Room, play = false) {
    ignore(room, 'chat', 'chatHistory', 'pong', 'error');
    room.onMessage('notice', (n: { text: string }) => this.notices.push(n.text));
    room.onMessage('view', (v: TableView) => {
      this.view = v;
      if (play && v.night?.mine?.canClaim && v.night.mine.cards.some(c => verify(c, v.night!.round.key, v.night!.order).ok)) room.send('act', { t: 'claim' });
      this.waits = this.waits.filter(w => !w.want(v) || (w.ok(v), false));
    });
  }
  until(want: (v: TableView) => boolean, ms = 20_000) {
    if (this.view && want(this.view)) return Promise.resolve(this.view);
    return new Promise<TableView>((ok, no) => {
      const t = setTimeout(() => no(new Error(`timed out; last status ${this.view?.status}, phase ${this.view?.night?.phase}`)), ms);
      this.waits.push({ want, ok: v => { clearTimeout(t); ok(v); } });
    });
  }
}
const host = async (name: string, settings = {}, play = false) => new Guest(await client(name).create('table', { settings }), play);
const join = async (name: string, at: Guest, opts = {}, play = false) => new Guest(await client(name).joinById(at.room.roomId, opts), play);
const leave = (...g: Guest[]) => Promise.all(g.map(x => x.room.leave()));
const result = async (at: Guest) => { for (let i = 0; i < 100; i++) { const r = results.find(x => x.matchId.startsWith(at.room.roomId)); if (r) return r; await new Promise(ok => setTimeout(ok, 50)); } throw new Error('no result arrived'); };

describe('Daub Club server', () => {
  it('the hub makes a table, and lists it for family', async () => {
    const hub = await client('Ana').joinOrCreate('hub');
    ignore(hub, 'me', 'online', 'rooms', '+', '-');
    const seat = await new Promise<any>(ok => { hub.onMessage('seat', ok); hub.send('quick', {}); });
    const ana = new Guest(await client('Ana').joinById(seat.roomId));
    await ana.until(v => v.host);
    const again = await client('Ben').joinOrCreate('hub');
    ignore(again, 'me', 'online', 'rooms', '+', '-');
    const same = await new Promise<any>(ok => { again.onMessage('seat', ok); again.send('quick', {}); });
    expect(same.roomId).toBe(seat.roomId);
    await hub.leave(); await again.leave(); await leave(ana);
  });

  it('four people play a whole 75-ball night, and the launcher gets a signed casual result', async () => {
    const names = ['Dad', 'Mom', 'Ava', 'Leo'];
    const dad = await host('Dad', { games: ['line', 'stamp', 'blackout'], name: 'Bingo night' }, true);
    const all = [dad];
    for (const n of names.slice(1)) all.push(await join(n, dad, { ink: 'gold', stamp: 'paw' }, true));
    const tv = await join('TV den', dad, { watch: true });
    await dad.until(v => v.seats.length === 4 && v.tv);
    expect(all[1].view!.seats[1]).toMatchObject({ ink: 'gold', stamp: 'paw' });
    expect((await tv.until(() => true)).audience).toEqual([]);
    all[2].room.send('start');
    dad.room.send('start');
    const claim = await tv.until(v => v.night?.phase === 'claim');
    expect(claim.night!.claim!.ok).toBe(true);
    expect(claim.night!.mine).toBeNull();
    const over = await dad.until(v => v.status === 'over', 55_000);
    expect(over.night!.standings!.length).toBe(4);
    const r = await result(dad);
    expect(r).toMatchObject({ schema: 1, ranked: false, ladder: null, game: 'daub-club', tableName: 'Bingo night', rounds: 3 });
    expect(r.seats.map((s: any) => s.displayName)).toEqual(names);
    expect(r.seats.reduce((a: number, s: any) => a + s.stats.bingos, 0)).toBeGreaterThanOrEqual(3);
    for (const s of r.seats) { expect(s.stats.won === 1).toBe(s.place === 1); expect('fastest' in s.stats).toBe(s.stats.bingos > 0); }
    await leave(...all, tv);
  }, 90_000);

  it('a full table of computers plays 90-ball with one person', async () => {
    const me = await host('Solo', { balls: 90, tickets: 1, cards: 6 }, true);
    for (let i = 0; i < 25; i++) me.room.send('addBot');
    await me.until(v => v.seats.length === 20);
    // A person still gets in: a computer makes room.
    const late = await join('Pal', me, {}, true);
    const v = await me.until(x => x.seats.some(s => s.name === 'Pal'));
    expect(v.seats.length).toBe(20);
    me.room.send('start');
    await me.until(x => x.status === 'over', 55_000);
    const r = await result(me);
    expect(r.seats.filter((s: any) => s.bot && s.playerId === null).length).toBe(18);
    await leave(me, late);
  }, 90_000);

  it('only the host starts, and rude chat is stopped', async () => {
    const a = await host('Hosty'), b = await join('Guesty', a);
    b.room.send('start'); b.room.send('settings', { cards: 6 });
    b.room.send('chat', { text: 'what the sh1t' });
    for (let i = 0; i < 100 && !b.notices.length; i++) await new Promise(ok => setTimeout(ok, 20));
    expect(b.notices[0]).toContain('filter');
    expect(b.view).toMatchObject({ status: 'waiting', settings: { cards: 3 } });
    await leave(a, b);
  });

  it('a wrong call is turned down and nobody else is sent your cards', async () => {
    const a = await host('Al', { games: ['blackout'] }), b = await join('Bo', a);
    await a.until(v => v.seats.length === 2);
    a.room.send('start');
    const v = await a.until(x => (x.night?.order.length ?? 0) >= 2);
    const theirs = v.night!.mine!.cards.map(c => c.no);
    expect(b.view!.night!.mine!.cards.map(c => c.no).some(no => theirs.includes(no))).toBe(false);
    a.room.send('act', { t: 'claim' });
    const c = await b.until(x => x.night?.phase === 'claim');
    expect(c.night!.claim).toMatchObject({ seat: 0, ok: false });
    await b.until(x => x.night?.phase === 'calling');
    expect(b.view!.night!.players[0].points).toBe(0);
    await leave(a, b);
  });

  it('a dropped player gets the same seat, cards and ink marks back; the caller waits while everyone is gone', async () => {
    const a = await host('Reed', { games: ['blackout'] });
    await a.until(v => v.seats.length === 1);
    a.room.send('start');
    const v = await a.until(x => x.night!?.mine?.cards.some(c => c.n.some(n => n && x.night!.order.includes(n))) ?? false);
    const n = v.night!, card = n.mine!.cards.findIndex(c => c.n.some(q => q && n.order.includes(q))), i = n.mine!.cards[card].n.findIndex(q => q && n.order.includes(q));
    a.room.send('act', { t: 'daub', card, i });
    await new Promise(ok => setTimeout(ok, 100));
    const token = a.room.reconnectionToken, balls = a.view!.night!.order.length;
    a.room.connection.close();
    await new Promise(ok => setTimeout(ok, 600)); // about six balls' worth
    const back = new Guest(await client('Reed').reconnect(token));
    const w = await back.until(() => true);
    expect(w.you).toBe(0);
    expect(w.night!.order.length).toBeLessThanOrEqual(balls + 2);
    expect(w.night!.mine!.cards[card].no).toBe(n.mine!.cards[card].no);
    expect(w.night!.mine!.daubs[card]).toContain(i);
    await leave(back);
  });

  it('someone who arrives mid-night watches, then sits down for the next one', async () => {
    const a = await host('Hal', { games: ['line'] }, true);
    await a.until(v => v.seats.length === 1);
    a.room.send('start');
    await a.until(v => v.status === 'playing');
    const lou = await join('Lou', a);
    expect(await lou.until(v => v.youAudience)).toMatchObject({ late: true, you: null });
    await a.until(v => v.status === 'over', 55_000);
    a.room.send('lobby');
    expect((await lou.until(v => v.you !== null)).seats.length).toBe(2);
    await leave(a, lou);
  }, 90_000);

  it('a removed player cannot come back', async () => {
    const a = await host('Kay'), b = await join('Nix', a);
    await a.until(v => v.seats.length === 2);
    const gone = new Promise<number>(ok => b.room.onLeave(ok));
    a.room.send('kick', { playerId: 'dev-nix' });
    expect(await gone).toBe(4001);
    await expect(join('Nix', a)).rejects.toThrow(/removed you/);
    await leave(a);
  });
});
