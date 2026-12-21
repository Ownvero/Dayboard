import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Check, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { addDays } from '../../shared/parse.ts';
import { AREA_LABEL, type Habit, type Review } from '../../shared/types.ts';
import { api, dayName, length, monday, week } from './lib.ts';

/** Weeks in a row that met the target. The current week only counts once it is met. */
export function streak(h: Habit, today: string) {
  const met = (start: string) => h.logs.filter((d) => d >= start && d < addDays(start, 7)).length >= h.per_week;
  let start = monday(today), n = 0;
  if (met(start)) n++;
  for (start = addDays(start, -7); met(start); start = addDays(start, -7)) n++;
  return n;
}
type Act = (fn: () => Promise<unknown>) => Promise<boolean>;

export function HabitRows({ habits, today, act, full }: { habits: Habit[]; today: string; act: Act; full?: boolean }) {
  const days = week(monday(today));
  return (
    <ul className="habits">
      {habits.map((h) => {
        const n = h.logs.filter((d) => d >= days[0]!).length, s = streak(h, today);
        return (
          <li key={h.id}>
            <div className="habit-name"><strong>{h.name}</strong><span>{n} of {h.per_week} this week{s > 0 && `, ${s} ${s === 1 ? 'week' : 'weeks'} on target`}</span>{full && h.why && <span>{h.why}</span>}</div>
            <div className="habit-days">
              {days.map((d) => {
                const on = h.logs.includes(d);
                return <button key={d} aria-pressed={on} disabled={d > today} data-today={d === today || undefined} aria-label={`${h.name}, ${dayName(d)}`}
                  onClick={() => void act(() => api(`/habits/${h.id}/logs/${d}`, 'PUT', { done: !on }))}>{on ? <Check size={14} strokeWidth={2.5} /> : dayName(d, { weekday: 'narrow' })}</button>;
              })}
            </div>
            {full && <button className="icon-btn" aria-label={`Delete ${h.name}`} onClick={() => { if (confirm(`Delete ${h.name} and its history?`)) void act(() => api(`/habits/${h.id}`, 'DELETE')); }}><Trash2 size={16} /></button>}
          </li>
        );
      })}
    </ul>
  );
}

export function Track({ habits, review, today, act }: { habits: Habit[]; review: Review | null; today: string; act: Act }) {
  const [name, setName] = useState(''), [why, setWhy] = useState(''), [per, setPer] = useState(3);
  const done = review?.days.reduce((a, d) => a + d.done, 0) ?? 0, missed = review?.days.reduce((a, d) => a + d.missed, 0) ?? 0;
  const top = Math.max(1, ...(review?.days.map((d) => Math.max(d.done, d.missed)) ?? []));
  const most = Math.max(1, ...(review?.areas.map((a) => a.minutes) ?? []));
  return (
    <div className="page">
      <header className="page-head"><h1>Accountability</h1></header>
      <section className="panel">
        <h2>Habits</h2>
        {habits.length ? <HabitRows habits={habits} today={today} act={act} full /> : <p className="muted">Start with one or two that matter most, like gym or posting. You can add up to five.</p>}
        {habits.length < 5 && (
          <form className="inline-form" onSubmit={(e) => { e.preventDefault(); void act(() => api('/habits', 'POST', { name, why, per_week: per })).then((ok) => { if (ok) { setName(''); setWhy(''); } }); }}>
            <TextInput label="Habit" value={name} onChange={setName} placeholder="Gym" />
            <TextInput label="Goal it serves" value={why} onChange={setWhy} placeholder="Get to 80kg" />
            <label>Days a week<select value={per} onChange={(e) => setPer(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6, 7].map((n) => <option key={n}>{n}</option>)}</select></label>
            <Button label="Add habit" type="submit" isDisabled={!name.trim()} />
          </form>
        )}
      </section>
      <section className="panel">
        <h2>Finished and missed, last 14 days</h2>
        {done + missed === 0 ? <p className="muted">Finish a few things and this shows how much of your plan you really do.</p> : (
          <>
            <p className="figure">{Math.round((done / (done + missed)) * 100)}%<span>{done} finished, {missed} missed on the day planned</span></p>
            <div className="chart" role="img" aria-label={`${done} finished and ${missed} missed over 14 days`}>
              {review!.days.map((d) => (
                <div key={d.date} title={`${dayName(d.date)}: ${d.done} finished, ${d.missed} missed`}>
                  <i className="up"><b style={{ height: `${(d.done / top) * 100}%` }} /></i><i className="down"><b style={{ height: `${(d.missed / top) * 100}%` }} /></i><span>{dayName(d.date, { weekday: 'narrow' })}</span>
                </div>
              ))}
            </div>
            <p className="key"><span data-k="done">Finished</span><span data-k="missed">Missed</span></p>
          </>
        )}
      </section>
      {!!review?.areas.length && (
        <section className="panel"><h2>Where finished time went</h2>
          <ul className="bars">{review.areas.map((a) => <li key={a.area} data-area={a.area}><span>{AREA_LABEL[a.area]}</span><i><b style={{ width: `${(a.minutes / most) * 100}%` }} /></i><span>{length(a.minutes)}</span></li>)}</ul>
        </section>
      )}
      {!!review?.avoided.length && (
        <section className="panel"><h2>What you keep putting off</h2><p className="muted">Do it, make it smaller, or drop it.</p>
          <ul className="plain">{review.avoided.map((a) => <li key={a.id}><strong>{a.title}</strong><span>Rolled over {a.rolled} times</span></li>)}</ul>
        </section>
      )}
    </div>
  );
}
