import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import type Anthropic from '@anthropic-ai/sdk';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { hash, verify } from '@node-rs/argon2';
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify';
import { IANAZone } from 'luxon';
import { z, ZodError } from 'zod';
import type { AppState, CalEvent } from '../shared/types.ts';
import { parseQuickAdd } from '../shared/parse.ts';
import { ask } from './assistant.ts';
import type { Google } from './google.ts';
import { dateZ, newHabitZ, newItemZ, newRoutineZ, patchItemZ, UserError, type Planner } from './planner.ts';

export interface AppOptions { planner: Planner; google: Google; ai: Anthropic | null; setupCode: string | null; secure: boolean; webDir?: string }
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const same = (a: string, b: string) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const passwordZ = z.string().min(10, 'Use at least 10 characters').max(200);
const zoneZ = z.string().refine((s) => IANAZone.isValidZone(s), 'Unknown time zone');
const idZ = z.object({ id: z.uuid() });
const SESSION_DAYS = 60;

export async function buildApp(o: AppOptions) {
  const { planner: p, google: g } = o;
  const app = Fastify({ trustProxy: o.secure ? (_addr: string, hop: number) => hop < 1 : false, bodyLimit: 64 * 1024 });
  const name = o.secure ? '__Host-session' : 'session';
  const opts = { path: '/', httpOnly: true, sameSite: 'lax', secure: o.secure } as const;
  await app.register(cookie);
  await app.register(rateLimit, { global: false });

  app.setErrorHandler((e: Error & { statusCode?: number }, _req, reply) => {
    if (e instanceof ZodError) return reply.code(400).send({ error: e.issues[0]?.message ?? 'Check what you entered' });
    if (e instanceof UserError) return reply.code(e.status).send({ error: e.message });
    if (e.statusCode && e.statusCode < 500) return reply.code(e.statusCode).send({ error: e.statusCode === 429 ? 'Too many tries. Wait a minute.' : e.message });
    console.error(e);
    return reply.code(500).send({ error: 'Something went wrong on the server' });
  });
  app.addHook('onRequest', async (req, reply) => {
    reply.headers({
      'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      ...(o.secure ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    });
    if (req.url.startsWith('/api/')) reply.header('cache-control', 'no-store');
    const origin = req.headers.origin;
    if (req.method !== 'GET' && origin && URL.parse(origin)?.host !== req.headers.host) return reply.code(403).send({ error: 'Blocked a request from another site' });
  });

  const authed = async (req: FastifyRequest) => {
    const t = req.cookies[name];
    return !!t && !!(await p.db.query('select 1 from sessions where token_hash=$1 and expires_at > now()', [sha(t)]))[0];
  };
  const signIn = async (reply: FastifyReply) => {
    const t = randomBytes(32).toString('base64url');
    await p.db.query('delete from sessions where expires_at < now()');
    await p.db.query(`insert into sessions values ($1, now() + make_interval(days => $2))`, [sha(t), SESSION_DAYS]);
    reply.setCookie(name, t, { ...opts, maxAge: SESSION_DAYS * 86400 });
  };
  const strict = { config: { rateLimit: { max: 8, timeWindow: '1 minute' } } };

  app.get('/health', async () => { await p.db.query('select 1'); return { ok: true }; });
  app.get('/api/state', async (req): Promise<AppState> => {
    const setup = !!(await p.setting('password')), ok = setup && await authed(req);
    const base = { setup, authed: ok, needsCode: !setup && !!o.setupCode };
    return ok ? { ...base, timezone: await p.zone(), dailyLimit: Number((await p.setting('daily_limit')) ?? 480), google: await g.status(), ai: !!o.ai } : base;
  });
  app.post('/api/setup', strict, async (req, reply) => {
    const b = z.object({ password: passwordZ, timezone: zoneZ, code: z.string().default('') }).parse(req.body);
    if (o.setupCode && !same(b.code, o.setupCode)) throw new UserError('That setup code is not right', 403);
    const h = await hash(b.password);
    const won = await p.db.query(`insert into settings values ('password',$1) on conflict do nothing returning key`, [h]);
    if (!won[0]) throw new UserError('This planner already has an owner. Sign in instead.', 409);
    await p.set('timezone', b.timezone);
    await signIn(reply);
    return { ok: true };
  });
  app.post('/api/login', strict, async (req, reply) => {
    const b = z.object({ password: z.string().max(200) }).parse(req.body);
    const h = await p.setting('password');
    if (!h || !(await verify(h, b.password))) throw new UserError('That password is not right', 401);
    await signIn(reply);
    return { ok: true };
  });

  await app.register(async (api) => {
    api.addHook('preHandler', async (req, reply) => { if (!(await authed(req))) return reply.code(401).send({ error: 'Sign in again' }); });

    api.post('/api/logout', async (req, reply) => {
      await p.db.query('delete from sessions where token_hash=$1', [sha(req.cookies[name]!)]);
      reply.clearCookie(name, opts); return { ok: true };
    });
    api.patch('/api/settings', async (req) => {
      const b = z.object({ timezone: zoneZ, dailyLimit: z.number().int().min(60).max(960) }).partial().parse(req.body);
      if (b.timezone) await p.set('timezone', b.timezone);
      if (b.dailyLimit) await p.set('daily_limit', String(b.dailyLimit));
      return { ok: true };
    });

    api.get('/api/range', async (req) => {
      const q = z.object({ from: dateZ.optional(), to: dateZ.optional() }).parse(req.query);
      const from = q.from ?? await p.today(), to = q.to ?? from;
      const plan = await p.range(from, to);
      let events: CalEvent[] = [], calendarError: string | null = null;
      const status = await g.status();
      if (status === 'expired') calendarError = 'Google signed this app out. Reconnect it in Settings.';
      if (status === 'connected') {
        try { events = await g.events(from, to); } catch (e) {
          calendarError = e instanceof UserError ? e.message : 'Google Calendar did not respond, so meetings may be missing';
        }
      }
      return { ...plan, events, calendarError };
    });
    api.post('/api/quick-add', async (req) => {
      const { text } = z.object({ text: z.string().trim().min(1).max(300) }).parse(req.body);
      const q = parseQuickAdd(text, await p.today());
      const { repeat } = q, item = { ...q, habit_id: await p.habitFor(q.title) };
      if (repeat) { await p.addRoutine({ ...item, weekdays: repeat }); return { kind: 'routine', title: q.title, date: null, start_min: q.start_min }; }
      if (q.area === 'meeting' && q.date && q.start_min !== null && (await g.status()) === 'connected') {
        await g.addEvent({ title: q.title, date: q.date, start_min: q.start_min, duration_min: q.duration_min });
        return { kind: 'event', title: q.title, date: q.date, start_min: q.start_min };
      }
      const made = await p.addItem(item);
      return { kind: 'item', title: made.title, date: made.date, start_min: made.start_min };
    });
    api.post('/api/items', async (req) => p.addItem(newItemZ.parse(req.body)));
    api.patch('/api/items/:id', async (req) => p.patchItem(idZ.parse(req.params).id, patchItemZ.parse(req.body)));

    api.get('/api/habits', async () => ({ today: await p.today(), habits: await p.habits() }));
    api.post('/api/habits', async (req) => p.addHabit(newHabitZ.parse(req.body)));
    api.delete('/api/habits/:id', async (req) => { await p.deleteHabit(idZ.parse(req.params).id); return { ok: true }; });
    api.put('/api/habits/:id/logs/:date', async (req) => {
      const { id, date } = idZ.extend({ date: dateZ }).parse(req.params);
      await p.logHabit(id, date, z.object({ done: z.boolean() }).parse(req.body).done); return { ok: true };
    });
    api.get('/api/routines', async () => p.routines());
    api.post('/api/routines', async (req) => p.addRoutine(newRoutineZ.parse(req.body)));
    api.delete('/api/routines/:id', async (req) => { await p.deleteRoutine(idZ.parse(req.params).id); return { ok: true }; });
    api.get('/api/review', async () => p.review());

    api.post('/api/assistant', { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } }, async (req) => {
      if (!o.ai) throw new UserError('The assistant needs an ANTHROPIC_API_KEY on the server', 503);
      const { turns } = z.object({ turns: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().trim().min(1).max(4000) })).min(1).max(20) })
        .refine((b) => b.turns[0]!.role === 'user' && b.turns.at(-1)!.role === 'user', 'Say something first').parse(req.body);
      return ask(o.ai, p, g, turns);
    });

    api.get('/api/google/connect', async (_req, reply) => {
      const state = randomBytes(24).toString('base64url');
      reply.setCookie('gstate', state, { ...opts, maxAge: 600 });
      return reply.redirect(g.authUrl(state));
    });
    api.get('/api/google/callback', async (req, reply) => {
      const q = z.object({ code: z.string().optional(), state: z.string().default('') }).parse(req.query);
      const want = req.cookies['gstate'];
      reply.clearCookie('gstate', opts);
      if (!want || !same(q.state, want) || !q.code) return reply.redirect('/?google=failed#settings');
      try { await g.finish(q.code); } catch { return reply.redirect('/?google=failed#settings'); }
      return reply.redirect('/?google=connected#settings');
    });
    api.post('/api/google/disconnect', async () => { await g.disconnect(); return { ok: true }; });
  });

  if (o.webDir && existsSync(o.webDir)) await app.register(fastifyStatic, {
    root: o.webDir,
    setHeaders: (res, path) => { res.header('cache-control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'); },
  });
  return app;
}
