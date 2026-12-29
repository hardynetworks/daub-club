// Stand-in for the Game Launcher while developing Daub Club. Implements the launcher side of
// docs/launcher-sync.md: player tokens (with role "kid" for names containing "kid" and "tv" for names starting with "TV"), settings,
// match results and reports. Data lives in ./data/launcher.json. Never run this
// in production: the real launcher has real accounts.
import cors from 'cors';
import express from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SignJWT, jwtVerify } from 'jose';

const PORT = Number(process.env.PORT ?? 4000);
const JWT_SECRET = new TextEncoder().encode(process.env.LAUNCHER_JWT_SECRET ?? 'dev-launcher-secret');
const RESULT_SECRET = process.env.LAUNCHER_RESULT_SECRET ?? 'dev-result-secret';
const AUDIENCE = 'daub-club';
const ISSUER = 'daub-dev-launcher';
const FILE = path.resolve(process.env.DATA_FILE ?? './data/launcher.json');

interface PlayerRec { id: string; name: string; fam: string; role: 'adult' | 'kid' | 'tv'; shared: Record<string, unknown>; game: Record<string, unknown> }
interface Db { players: Record<string, PlayerRec>; reports: unknown[]; matches: Record<string, unknown> }
const db: Db = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : { players: {}, reports: [], matches: {} };
db.matches ??= {};
const save = () => { fs.mkdirSync(path.dirname(FILE), { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db, null, 1)); };

const player = (id: string, name = 'Player'): PlayerRec => {
  const p = (db.players[id] ??= { id, name, fam: 'dev', role: /^tv\b/i.test(name) ? 'tv' : /kid/i.test(name) ? 'kid' : 'adult', shared: { speakerVolume: 80, joinCamera: true }, game: {} });
  return p;
};

const app = express();
app.use(cors({ origin: true }));
app.use(express.json({ limit: '64kb', verify: (req: any, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));

async function auth(req: express.Request): Promise<PlayerRec> {
  const h = req.header('authorization');
  if (!h?.startsWith('Bearer ')) throw new Error('missing token');
  const { payload } = await jwtVerify(h.slice(7), JWT_SECRET, { audience: AUDIENCE, issuer: ISSUER });
  return player(payload.sub!, String(payload.name));
}
const guard = (fn: (req: express.Request, res: express.Response, p: PlayerRec) => unknown) =>
  async (req: express.Request, res: express.Response) => {
    let p: PlayerRec;
    try { p = await auth(req); } catch { return res.status(401).json({ error: 'Sign in again' }); }
    try { await fn(req, res, p); } catch (e: any) { res.status(400).json({ error: e.message }); }
  };

const issue = (p: PlayerRec) => new SignJWT({ name: p.name, fam: p.fam, role: p.role }).setProtectedHeader({ alg: 'HS256' }).setSubject(p.id).setIssuer(ISSUER).setAudience(AUDIENCE)
  .setIssuedAt().setExpirationTime('1h').sign(JWT_SECRET);

/* dev sign-in (the real launcher has its own accounts) */
app.post('/dev/login', async (req, res) => {
  const name = String(req.body?.name ?? '').trim().slice(0, 24);
  if (!name) return res.status(400).json({ error: 'name required' });
  const p = player('p_' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name);
  p.name = name; save();
  res.json({ token: await issue(p), player: { id: p.id, name: p.name } });
});

app.post('/v1/games/:game/token', guard(async (_req, res, p) => res.json({ token: await issue(p) })));
app.get('/v1/me', guard((_req, res, p) => res.json({ id: p.id, displayName: p.name, color: '#2DD4BF', role: p.role })));
app.get('/v1/me/settings', guard((_req, res, p) => res.json({ shared: p.shared, game: p.game })));
app.put('/v1/me/settings', guard((req, res, p) => {
  if (req.body?.shared) Object.assign(p.shared, req.body.shared);
  if (req.body?.game) Object.assign(p.game, req.body.game);
  save();
  res.json({ shared: p.shared, game: p.game });
}));
app.get('/v1/me/stats', guard((_req, res, p) => res.json({ ladders: {}, overall: null, casual: { wins: 0, losses: 0 }, recent: [] })));
/* signed calls from the game server */
function verifySignature(req: any): boolean {
  const m = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(String(req.header('x-game-signature') ?? ''));
  if (!m || Math.abs(Date.now() / 1000 - Number(m[1])) > 300) return false;
  const want = createHmac('sha256', RESULT_SECRET).update(`${m[1]}.${req.rawBody}`).digest();
  return timingSafeEqual(want, Buffer.from(m[2], 'hex'));
}
const signed = (fn: (req: express.Request, res: express.Response) => unknown) => (req: express.Request, res: express.Response) => {
  if (!verifySignature(req)) return res.status(401).json({ error: 'bad signature' });
  return fn(req, res);
};

/** Match results. Nights are always casual, so there is nothing to rate. Repeats get the first reply. */
app.post('/v1/matches', signed((req, res) => {
  const r = req.body;
  if (r.ranked !== false || r.ladder !== null) return res.status(400).json({ error: 'Daub Club has no ladder' });
  const seen = r.matchId in db.matches;
  db.matches[r.matchId] ??= r; save();
  res.status(seen ? 200 : 201).json({ matchId: r.matchId, ratings: [] });
}));
app.post('/v1/reports', signed((req, res) => { db.reports.push(req.body); save(); res.status(202).json({ ok: true }); }));

app.listen(PORT, () => console.log(`Dev launcher on :${PORT} (dev secrets unless set)`));
