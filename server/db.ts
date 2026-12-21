import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

export interface Q { query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]> }
export interface Db extends Q { tx<T>(fn: (q: Q) => Promise<T>): Promise<T>; close(): Promise<void> }

const SCHEMA = `
create table if not exists settings (key text primary key, value text not null);
create table if not exists sessions (token_hash text primary key, expires_at timestamptz not null);
create table if not exists habits (
  id uuid primary key default gen_random_uuid(), name text not null, why text not null default '',
  per_week int not null check (per_week between 1 and 7), created_at timestamptz not null default now());
create table if not exists habit_logs (
  habit_id uuid not null references habits on delete cascade, date date not null, primary key (habit_id, date));
create table if not exists routines (
  id uuid primary key default gen_random_uuid(), title text not null, area text not null, weekdays int[] not null,
  start_min int, duration_min int not null, habit_id uuid references habits on delete set null);
create table if not exists items (
  id uuid primary key default gen_random_uuid(), title text not null, notes text not null default '',
  area text not null, date date, start_min int check (start_min between 0 and 1439),
  duration_min int not null default 60 check (duration_min between 5 and 720),
  priority boolean not null default false,
  status text not null default 'open' check (status in ('open','done','missed','dropped')),
  rolled int not null default 0, done_on date,
  routine_id uuid references routines on delete set null, routine_date date,
  habit_id uuid references habits on delete set null,
  created_at timestamptz not null default now(), unique (routine_id, routine_date));
create index if not exists items_date on items (date);
create table if not exists misses (
  item_id uuid not null references items on delete cascade, date date not null, primary key (item_id, date));
`;
const DATE_OID = 1082;

export async function openDb(url: string | undefined, dir?: string): Promise<Db> {
  if (url) {
    pg.types.setTypeParser(DATE_OID, (v) => v);
    const pool = new pg.Pool({ connectionString: url, max: 5 });
    pool.on('error', (e) => console.error('database connection lost:', e.message));
    await pool.query(SCHEMA);
    return {
      query: async (s, p) => (await pool.query(s, p)).rows as never,
      async tx(fn) {
        const c = await pool.connect();
        try {
          await c.query('begin');
          const r = await fn({ query: async (s, p) => (await c.query(s, p)).rows as never });
          await c.query('commit');
          return r;
        } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
      },
      close: () => pool.end(),
    };
  }
  const lite = await PGlite.create({ ...(dir ? { dataDir: dir } : {}), parsers: { [DATE_OID]: (v: string) => v } });
  await lite.exec(SCHEMA);
  return {
    query: async (s, p) => (await lite.query(s, p)).rows as never,
    tx: (fn) => lite.transaction((t) => fn({ query: async (s, p) => (await t.query(s, p)).rows as never })) as never,
    close: () => lite.close(),
  };
}
