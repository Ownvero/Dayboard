import { DateTime } from 'luxon';
import { z } from 'zod';
import type { Db, Q } from './db.ts';
import { AREAS, type Habit, type Item, type Review, type Routine } from '../shared/types.ts';
import { addDays, isDate, weekday } from '../shared/parse.ts';

export const dateZ = z.string().refine(isDate, 'Use a real date as YYYY-MM-DD');
const startZ = z.number().int().min(0).max(1439);
const durationZ = z.number().int().min(5).max(720);
const titleZ = z.string().trim().min(1).max(200);

export const newItemZ = z.object({
  title: titleZ, notes: z.string().max(4000).default(''), area: z.enum(AREAS),
  date: dateZ.nullable().default(null), start_min: startZ.nullable().default(null),
  duration_min: durationZ.default(60), priority: z.boolean().default(false), habit_id: z.uuid().nullable().default(null),
}).refine((i) => i.date !== null || i.start_min === null, 'A time needs a day');
export const patchItemZ = z.object({
  title: titleZ, notes: z.string().max(4000), area: z.enum(AREAS), date: dateZ.nullable(),
  start_min: startZ.nullable(), duration_min: durationZ, priority: z.boolean(),
  status: z.enum(['open', 'done', 'dropped']), habit_id: z.uuid().nullable(),
}).partial();
export const newHabitZ = z.object({ name: titleZ, why: z.string().max(300).default(''), per_week: z.number().int().min(1).max(7) });
export const newRoutineZ = z.object({
  title: titleZ, area: z.enum(AREAS), weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  start_min: startZ.nullable().default(null), duration_min: durationZ.default(60), habit_id: z.uuid().nullable().default(null),
});

export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
const COLS = 'id, title, notes, area, date, start_min, duration_min, priority, status, rolled, routine_id, habit_id';

export class Planner {
  db: Db; now: () => Date;
  constructor(db: Db, now: () => Date = () => new Date()) { this.db = db; this.now = now; }

  async setting(key: string) {
    return (await this.db.query<{ value: string }>('select value from settings where key=$1', [key]))[0]?.value;
  }
  async set(key: string, value: string | null) {
    if (value === null) await this.db.query('delete from settings where key=$1', [key]);
    else await this.db.query('insert into settings values ($1,$2) on conflict (key) do update set value=excluded.value', [key, value]);
  }
  async zone() { return (await this.setting('timezone')) ?? 'Europe/London'; }
  async today() { return DateTime.fromJSDate(this.now()).setZone(await this.zone()).toISODate()!; }

  /** Moves unfinished work to today and records the miss. Missed routine blocks stay in the past. */
  private async rollover(q: Q, today: string) {
    await q.query(`insert into misses select id, date from items where status='open' and date < $1 on conflict do nothing`, [today]);
    await q.query(`update items set status='missed' where status='open' and date < $1 and routine_id is not null`, [today]);
    await q.query(`update items set date=$1, start_min=null, rolled=rolled+1 where status='open' and date < $1`, [today]);
  }
  private async materialise(q: Q, from: string, to: string) {
    const routines = await q.query<Routine>('select * from routines');
    for (let d = from; d <= to; d = addDays(d, 1)) for (const r of routines) {
      if (!r.weekdays.includes(weekday(d))) continue;
      await q.query(
        `insert into items (title, area, date, start_min, duration_min, routine_id, routine_date, habit_id)
         values ($1,$2,$3,$4,$5,$6,$3,$7) on conflict (routine_id, routine_date) do nothing`,
        [r.title, r.area, d, r.start_min, r.duration_min, r.id, r.habit_id]);
    }
  }
  async range(from: string, to: string, includeDropped = false) {
    if (to < from || addDays(from, 45) < to) throw new UserError('Pick a range of up to 45 days');
    const today = await this.today();
    const items = await this.db.tx(async (q) => {
      await this.rollover(q, today);
      if (to >= today) await this.materialise(q, from > today ? from : today, to);
      return q.query<Item>(
        `select ${COLS} from items where (date between $1 and $2 or (date is null and status='open'))
         ${includeDropped ? '' : "and status <> 'dropped'"} order by date nulls last, start_min nulls last, created_at`, [from, to]);
    });
    return { today, items };
  }
  async addItem(input: z.input<typeof newItemZ>): Promise<Item> {
    const i = newItemZ.parse(input);
    if (i.priority) await this.checkTopThree(i.date);
    return (await this.db.query<Item>(
      `insert into items (title, notes, area, date, start_min, duration_min, priority, habit_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8) returning ${COLS}`,
      [i.title, i.notes, i.area, i.date, i.start_min, i.duration_min, i.priority, i.habit_id]))[0]!;
  }
  private async checkTopThree(date: string | null, except: string | null = null) {
    if (!date) throw new UserError('Give it a day before making it a top 3');
    const n = (await this.db.query<{ n: number }>(
      `select count(*)::int as n from items where date=$1 and priority and status in ('open','done') and id is distinct from $2::uuid`, [date, except]))[0]!.n;
    if (n >= 3) throw new UserError('You already have three priorities that day. Take one off first.', 409);
  }
  async patchItem(id: string, input: z.input<typeof patchItemZ>): Promise<Item> {
    const p = patchItemZ.parse(input);
    const today = await this.today();
    const old = (await this.db.query<Item>(`select ${COLS} from items where id=$1`, [id]))[0];
    if (!old) throw new UserError('That item no longer exists', 404);
    const n = { ...old, ...p };
    if (n.date === null) { n.start_min = null; n.priority = false; }
    if (p.date && p.date < today && n.status === 'open') throw new UserError('That day has already passed');
    if (n.priority && (!old.priority || n.date !== old.date)) {
      // Moving a priority onto a full day keeps the move and gives up the star.
      if (p.priority) await this.checkTopThree(n.date, id);
      else await this.checkTopThree(n.date, id).catch(() => { n.priority = false; });
    }
    return this.db.tx(async (q) => {
      const row = (await q.query<Item>(
        `update items set title=$2, notes=$3, area=$4, date=$5, start_min=$6, duration_min=$7, priority=$8, status=$9, habit_id=$10,
           done_on = case when $9 <> 'done' then null when status='done' then done_on else $11::date end
         where id=$1 returning ${COLS}`,
        [id, n.title, n.notes, n.area, n.date, n.start_min, n.duration_min, n.priority, n.status, n.habit_id, today]))[0]!;
      if (n.habit_id && old.status !== n.status) {
        const day = n.date && n.date < today ? n.date : today;
        if (n.status === 'done') await q.query('insert into habit_logs values ($1,$2) on conflict do nothing', [n.habit_id, day]);
        else if (old.status === 'done') await q.query('delete from habit_logs where habit_id=$1 and date=$2', [n.habit_id, day]);
      }
      return row;
    });
  }

  async habits(): Promise<Habit[]> {
    const from = addDays(await this.today(), -90);
    return this.db.query<Habit>(
      `select h.id, h.name, h.why, h.per_week,
         coalesce(array_agg(l.date::text order by l.date) filter (where l.date is not null), '{}') as logs
       from habits h left join habit_logs l on l.habit_id=h.id and l.date >= $1 group by h.id order by h.created_at`, [from]);
  }
  async addHabit(input: z.input<typeof newHabitZ>) {
    const h = newHabitZ.parse(input);
    return this.db.tx(async (q) => {
      const made = (await q.query<{ id: string }>('insert into habits (name, why, per_week) values ($1,$2,$3) returning id', [h.name, h.why, h.per_week]))[0]!;
      // Blocks that already name the habit start counting towards it.
      for (const t of ['routines', 'items']) await q.query(
        `update ${t} set habit_id=$1 where habit_id is null and position(' '||lower($2)||' ' in ' '||lower(title)||' ') > 0 ${t === 'items' ? "and status='open'" : ''}`, [made.id, h.name]);
      return made;
    });
  }
  /** Finds the habit a title mentions, so "gym 7am" counts towards Gym. */
  async habitFor(title: string) {
    return (await this.db.query<{ id: string }>(
      `select id from habits where position(' '||lower(name)||' ' in ' '||lower($1)||' ') > 0 order by length(name) desc limit 1`, [title]))[0]?.id ?? null;
  }
  async deleteHabit(id: string) { await this.db.query('delete from habits where id=$1', [id]); }
  async logHabit(id: string, date: string, done: boolean) {
    if (dateZ.parse(date) > await this.today()) throw new UserError('That day has not happened yet');
    if (!(await this.db.query('select 1 from habits where id=$1', [id]))[0]) throw new UserError('That habit no longer exists', 404);
    await this.db.query(done ? 'insert into habit_logs values ($1,$2) on conflict do nothing' : 'delete from habit_logs where habit_id=$1 and date=$2', [id, date]);
  }

  routines() { return this.db.query<Routine>('select * from routines order by start_min nulls last, title'); }
  async addRoutine(input: z.input<typeof newRoutineZ>) {
    const r = newRoutineZ.parse(input);
    return (await this.db.query<Routine>(
      'insert into routines (title, area, weekdays, start_min, duration_min, habit_id) values ($1,$2,$3,$4,$5,$6) returning *',
      [r.title, r.area, r.weekdays, r.start_min, r.duration_min, r.habit_id]))[0]!;
  }
  async deleteRoutine(id: string) {
    const today = await this.today();
    await this.db.tx(async (q) => {
      await q.query(`delete from items where routine_id=$1 and status='open' and date >= $2`, [id, today]);
      await q.query('delete from routines where id=$1', [id]);
    });
  }

  async review(): Promise<Review> {
    const today = await this.today(), from = addDays(today, -13);
    await this.db.tx((q) => this.rollover(q, today));
    const done = await this.db.query<{ date: string; n: number }>(
      `select done_on as date, count(*)::int as n from items where status='done' and done_on >= $1 group by 1`, [from]);
    const missed = await this.db.query<{ date: string; n: number }>(
      'select date, count(*)::int as n from misses where date >= $1 group by 1', [from]);
    return {
      days: Array.from({ length: 14 }, (_, i) => addDays(from, i)).map((date) => ({
        date, done: done.find((d) => d.date === date)?.n ?? 0, missed: missed.find((d) => d.date === date)?.n ?? 0,
      })),
      areas: await this.db.query(
        `select area, sum(duration_min)::int as minutes from items where status='done' and done_on >= $1 group by 1 order by 2 desc`, [from]),
      avoided: await this.db.query(`select id, title, rolled from items where status='open' and rolled >= 2 order by rolled desc limit 5`),
    };
  }
}
