import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';


import { openDb, type Db } from '../server/db.ts';
import { Google, seal, toBlocks, unseal } from '../server/google.ts';
import { Planner } from '../server/planner.ts';

let db: Db, now: Date, p: Planner;
beforeAll(async () => { db = await openDb(process.env.TEST_DATABASE_URL); });
afterAll(() => db.close());
beforeEach(async () => {
  await db.query('truncate settings, sessions, habits, habit_logs, routines, items, misses');
  now = new Date('2026-12-21T09:00:00Z'); p = new Planner(db, () => now);
});
const day = (d: string) => { now = new Date(`${d}T09:00:00Z`); };
const cfg = { clientId: 'id', clientSecret: 'secret', appSecret: 'x'.repeat(32), redirectUri: 'http://localhost/cb' };

describe('planner', () => {
  it('rolls unfinished work to today once and records the miss', async () => {
    await p.addItem({ title: 'Edit', area: 'client', date: '2026-12-21', start_min: 600 });
    day('2026-12-23');
    await p.range('2026-12-23', '2026-12-23');
    const { items } = await p.range('2026-12-23', '2026-12-23');
    expect(items[0]).toMatchObject({ date: '2026-12-23', start_min: null, rolled: 1, status: 'open' });
    expect((await p.review()).days.find((d) => d.date === '2026-12-21')).toMatchObject({ missed: 1, done: 0 });
  });
  it('uses the owner time zone for today', async () => {
    await p.set('timezone', 'Asia/Tokyo'); now = new Date('2026-12-21T16:00:00Z');
    expect(await p.today()).toBe('2026-12-22');
  });
  it('makes routine blocks once, keeps drops dropped, and does not pile up misses', async () => {
    const h = await p.addHabit({ name: 'Gym', per_week: 3 });
    await p.addRoutine({ title: 'Gym', area: 'gym', weekdays: [1, 3], start_min: 420, habit_id: h.id });
    const a = await p.range('2026-12-21', '2026-12-27');
    expect(a.items.map((i) => i.date)).toEqual(['2026-12-21', '2026-12-23']);
    await p.patchItem(a.items[1]!.id, { status: 'dropped' });
    expect((await p.range('2026-12-21', '2026-12-27')).items).toHaveLength(1);
    day('2026-12-22');
    expect((await p.range('2026-12-22', '2026-12-22')).items).toHaveLength(0);
    expect((await p.range('2026-12-21', '2026-12-21')).items[0]!.status).toBe('missed');
  });
  it('ticks and unticks the linked habit', async () => {
    const h = await p.addHabit({ name: 'Gym', per_week: 3 });
    const i = await p.addItem({ title: 'Gym', area: 'gym', date: '2026-12-21', habit_id: h.id });
    await p.patchItem(i.id, { status: 'done' });
    expect((await p.habits())[0]!.logs).toEqual(['2026-12-21']);
    await p.patchItem(i.id, { status: 'open' });
    expect((await p.habits())[0]!.logs).toEqual([]);
  });
  it('links blocks that name a habit, by whole words', async () => {
    const gym = await p.addItem({ title: 'Gym', area: 'gym', date: '2026-12-21' });
    const other = await p.addItem({ title: 'Buy gymnastic rings', area: 'personal', date: '2026-12-21' });
    const h = await p.addHabit({ name: 'gym', per_week: 3 });
    const { items } = await p.range('2026-12-21', '2026-12-21');
    expect(items.find((i) => i.id === gym.id)!.habit_id).toBe(h.id);
    expect(items.find((i) => i.id === other.id)!.habit_id).toBeNull();
    expect(await p.habitFor('Gym with Sam')).toBe(h.id);
  });
  it('allows three priorities a day', async () => {
    for (const t of ['a', 'b', 'c']) await p.addItem({ title: t, area: 'admin', date: '2026-12-21', priority: true });
    await expect(p.addItem({ title: 'd', area: 'admin', date: '2026-12-21', priority: true })).rejects.toThrow('three priorities');
    const tomorrow = await p.addItem({ title: 'e', area: 'admin', date: '2026-12-22', priority: true });
    expect(await p.patchItem(tomorrow.id, { date: '2026-12-21' })).toMatchObject({ date: '2026-12-21', priority: false });
  });
  it('removes future blocks with their routine and keeps finished ones', async () => {
    const r = await p.addRoutine({ title: 'Post', area: 'content', weekdays: [1, 2] });
    const { items } = await p.range('2026-12-21', '2026-12-22');
    await p.patchItem(items[0]!.id, { status: 'done' });
    await p.deleteRoutine(r.id);
    expect((await p.range('2026-12-21', '2026-12-28')).items.map((i) => i.status)).toEqual(['done']);
  });
});

describe('google calendar', () => {
  it('encrypts the refresh token', () => {
    const s = seal('token', cfg.appSecret);
    expect(s).not.toContain('token'); expect(unseal(s, cfg.appSecret)).toBe('token');
    expect(() => unseal(s, 'y'.repeat(32))).toThrow();
  });
  it('splits meetings over midnight and hides declined ones', () => {
    const e = { id: '1', summary: 'Late', start: { dateTime: '2026-12-21T23:00:00Z' }, end: { dateTime: '2026-12-22T01:00:00Z' } };
    expect(toBlocks(e, 'Europe/London', '2026-12-21', '2026-12-22').map((b) => [b.date, b.start_min, b.duration_min])).toEqual([['2026-12-21', 1380, 60], ['2026-12-22', 0, 60]]);
    expect(toBlocks({ ...e, attendees: [{ self: true, responseStatus: 'declined' }] }, 'UTC', '2026-12-21', '2026-12-22')).toEqual([]);
  });
  it('creates events at the right local time across a clock change', async () => {
    const http = vi.fn(async (url: string | URL | Request, init?: RequestInit) => String(url).includes('/token')
      ? Response.json({ access_token: 'a', expires_in: 3600 }) : Response.json({ id: 'n', ...JSON.parse(String(init!.body)) }));
    const g = new Google(p, cfg, http as typeof fetch);
    await p.set('google_refresh', seal('r', cfg.appSecret));
    await g.addEvent({ title: 'Call', date: '2027-03-28', start_min: 840, duration_min: 30 });
    expect(JSON.parse(String(http.mock.calls[1]![1]!.body)).start).toEqual({ dateTime: '2027-03-28T14:00:00+01:00', timeZone: 'Europe/London' });
  });
  it('asks to reconnect when Google ends the sign-in', async () => {
    const g = new Google(p, cfg, (async () => Response.json({ error: 'invalid_grant' }, { status: 400 })) as typeof fetch);
    await p.set('google_refresh', seal('r', cfg.appSecret));
    await expect(g.events('2026-12-21', '2026-12-21')).rejects.toThrow('Reconnect');
    expect(await g.status()).toBe('expired');
  });
});

