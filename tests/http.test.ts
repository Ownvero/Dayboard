import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../server/app.ts';
import { makeTools } from '../server/assistant.ts';
import { openDb, type Db } from '../server/db.ts';
import { Google, seal } from '../server/google.ts';
import { Planner } from '../server/planner.ts';

let db: Db, now: Date, p: Planner;
beforeAll(async () => { db = await openDb(process.env.TEST_DATABASE_URL); });
afterAll(() => db.close());
beforeEach(async () => {
  await db.query('truncate settings, sessions, habits, habit_logs, routines, items, misses');
  now = new Date('2026-12-21T09:00:00Z'); p = new Planner(db, () => now);
});
const cfg = { clientId: 'id', clientSecret: 'secret', appSecret: 'x'.repeat(32), redirectUri: 'http://localhost/cb' };

describe('http', () => {
  const make = (setupCode: string | null = 'letmein-code') => buildApp({ planner: p, google: new Google(p, null), ai: null, setupCode, secure: false });
  const setup = { password: 'correct horse battery', timezone: 'Europe/London', code: 'letmein-code' };

  it('needs the setup code, allows one owner, and guards every private route', async () => {
    const app = await make();
    expect((await app.inject({ method: 'POST', url: '/api/setup', payload: { ...setup, code: 'nope' } })).statusCode).toBe(403);
    const ok = await app.inject({ method: 'POST', url: '/api/setup', payload: setup });
    expect(ok.statusCode).toBe(200);
    expect(ok.cookies[0]).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
    expect((await app.inject({ method: 'POST', url: '/api/setup', payload: setup })).statusCode).toBe(409);
    for (const url of ['/api/range', '/api/habits', '/api/routines', '/api/review', '/api/google/connect'])
      expect((await app.inject({ url })).statusCode, url).toBe(401);
    expect((await app.inject({ method: 'POST', url: '/api/login', payload: { password: 'wrong password' } })).statusCode).toBe(401);
    const cookies = { session: ok.cookies[0]!.value };
    expect((await app.inject({ url: '/api/range', cookies })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/quick-add', cookies, payload: { text: 'x' }, headers: { origin: 'https://evil.example' } })).statusCode).toBe(403);
    expect((await app.inject({ url: '/api/google/callback?code=c&state=forged', cookies })).headers.location).toContain('google=failed');
    await app.inject({ method: 'POST', url: '/api/logout', cookies });
    expect((await app.inject({ url: '/api/range', cookies })).statusCode).toBe(401);
    await app.close();
  });
  it('limits password guesses', async () => {
    const app = await make();
    await app.inject({ method: 'POST', url: '/api/setup', payload: setup });
    let last = 0;
    for (let i = 0; i < 10; i++) last = (await app.inject({ method: 'POST', url: '/api/login', payload: { password: 'guess' } })).statusCode;
    expect(last).toBe(429);
    await app.close();
  });
  it('still shows the plan when Google is down', async () => {
    const g = new Google(p, cfg, (async () => { throw new Error('offline'); }) as typeof fetch);
    const app = await buildApp({ planner: p, google: g, ai: null, setupCode: null, secure: false });
    const s = await app.inject({ method: 'POST', url: '/api/setup', payload: { ...setup, code: '' } });
    await p.set('google_refresh', seal('r', cfg.appSecret));
    await p.addItem({ title: 'Edit', area: 'client', date: '2026-12-21' });
    const r = await app.inject({ url: '/api/range', cookies: { session: s.cookies[0]!.value } });
    expect(r.json()).toMatchObject({ items: [{ title: 'Edit' }], calendarError: expect.stringContaining('did not respond') });
    await app.close();
  });
});

describe('assistant tools', () => {
  const run = (log: string[], name: string, input: unknown) =>
    (makeTools(p, new Google(p, null), log).find((t) => t.name === name)!.run as (i: unknown) => Promise<string>)(input);
  it('adds, moves and completes through the same rules as the app', async () => {
    const log: string[] = [];
    const id = (await run(log, 'add_item', { title: 'Record', area: 'content', date: '2026-12-21', start: '10:00' })).split(' ').at(-1)!;
    expect(await run(log, 'update_item', { id, date: '2026-12-22', start: '14:30' })).toBe('Now open, 2026-12-22 14:30');
    await expect(run(log, 'update_item', { id, date: '2026-12-01' })).rejects.toThrow('already passed');
    await run(log, 'update_item', { id, status: 'done' });
    expect(log).toEqual(['Added Record', 'Updated Record', 'Completed Record']);
    expect(await run(log, 'add_meeting', { title: 'Call', date: '2026-12-22', start: '09:00' })).toContain('not connected');
    expect(JSON.parse(await run(log, 'view_schedule', { from: '2026-12-22', to: '2026-12-22' })).items).toHaveLength(2);
  });
});
