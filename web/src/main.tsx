import '@astryxdesign/theme-neutral/fonts.css';
import '@astryxdesign/core/reset.css';
import '@astryxdesign/core/astryx.css';
import './ownvero-planner.css';
import './styles.css';
import { Button } from '@astryxdesign/core/Button';
import { TextInput } from '@astryxdesign/core/TextInput';
import { Theme } from '@astryxdesign/core/theme';
import { CalendarDays, Check, ChevronLeft, ChevronRight, ListChecks, Plus, Settings2, Star, Sun } from 'lucide-react';
import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { addDays } from '../../shared/parse.ts';
import { AREA_LABEL, type AppState, type Habit, type Item, type Range, type Review, type Routine } from '../../shared/types.ts';
import { CommandBar } from './CommandBar.tsx';
import { ItemDialog, type Draft } from './ItemDialog.tsx';
import { api, clock, dayName, length, message, monday, nowMinutes, week } from './lib.ts';
import { Settings } from './Settings.tsx';
import { ownveroPlannerTheme } from './ownvero-planner.js';
import { Timeline } from './Timeline.tsx';
import { HabitRows, Track } from './Track.tsx';

const VIEWS = [['today', 'Today', Sun], ['week', 'Week', CalendarDays], ['track', 'Accountability', ListChecks], ['settings', 'Settings', Settings2]] as const;
type View = (typeof VIEWS)[number][0];
const fromHash = (): View => VIEWS.find(([v]) => v === location.hash.slice(1))?.[0] ?? 'today';

function Gate({ state, onDone }: { state: AppState; onDone(): void }) {
  const [password, setPassword] = useState(''), [code, setCode] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError('');
    try {
      await (state.setup ? api('/login', 'POST', { password }) : api('/setup', 'POST', { password, code, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone }));
      onDone();
    } catch (e) { setError(message(e)); setBusy(false); }
  };
  return (
    <main className="gate"><form className="form" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      <img src="/icon.svg" width={44} height={44} alt="" />
      <h1>{state.setup ? 'Ownvero Planner' : 'Set up your planner'}</h1>
      {!state.setup && <p className="muted">Choose a password only you use. There is one owner and no reset by email.</p>}
      {state.needsCode && <TextInput label="Setup code" description="The SETUP_CODE value from your server" value={code} onChange={setCode} autoComplete="off" />}
      <TextInput label="Password" type="password" value={password} onChange={setPassword} autoComplete={state.setup ? 'current-password' : 'new-password'} description={state.setup ? undefined : 'At least 10 characters'} />
      {error && <p className="error" role="alert">{error}</p>}
      <Button label={state.setup ? 'Sign in' : 'Create planner'} type="submit" variant="primary" isLoading={busy} isDisabled={!password} />
    </form></main>
  );
}

function Row({ i, onToggle, onOpen, action }: { i: Item; onToggle(i: Item): void; onOpen(i: Item): void; action?: { label: string; run(): void } }) {
  return (
    <li className="row" data-area={i.area} data-status={i.status}>
      {i.status === 'missed' ? <span className="tick" /> : <button className="tick" aria-pressed={i.status === 'done'} aria-label={`Done: ${i.title}`} onClick={() => onToggle(i)}><Check size={12} strokeWidth={2.5} /></button>}
      <button className="row-text" onClick={() => onOpen(i)}><strong>{i.title}</strong><span>{[i.start_min === null ? '' : clock(i.start_min), AREA_LABEL[i.area], length(i.duration_min), i.rolled ? `rolled over ${i.rolled === 1 ? 'once' : `${i.rolled} times`}` : ''].filter(Boolean).join(', ')}</span></button>
      {action && <Button label={action.label} size="sm" onClick={action.run} />}
    </li>
  );
}

function App() {
  const [state, setState] = useState<AppState | null>(null), [view, setView] = useState<View>(fromHash());
  const [range, setRange] = useState<Range | null>(null), [habits, setHabits] = useState<Habit[]>([]), [review, setReview] = useState<Review | null>(null), [routines, setRoutines] = useState<Routine[]>([]);
  const [weekStart, setWeekStart] = useState<string | null>(null), [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null), [error, setError] = useState(''), [now, setNow] = useState(0);
  const [toast, setToast] = useState<{ text: string; undo?: () => Promise<unknown> } | null>(null);
  const [narrow, setNarrow] = useState(matchMedia('(max-width: 760px)').matches);
  const request = useRef(0);

  const loadState = useCallback(() => api<AppState>('/state').then(setState, (e) => setError(message(e))), []);
  const load = useCallback(async () => {
    const n = ++request.current;
    try {
      const [r, h] = await Promise.all([
        api<Range>(view === 'week' && weekStart ? `/range?from=${weekStart}&to=${addDays(weekStart, 6)}` : '/range'), api<{ habits: Habit[] }>('/habits'),
      ]);
      const extra = view === 'track' ? await api<Review>('/review') : null, rs = view === 'settings' ? await api<Routine[]>('/routines') : null;
      if (n !== request.current) return; // a newer load is already on its way
      setRange(r); setHabits(h.habits); if (extra) setReview(extra); if (rs) setRoutines(rs); setError('');
    } catch (e) { if (n === request.current) setError(message(e)); }
  }, [view, weekStart]);

  useEffect(() => { void loadState(); }, [loadState]);
  const authed = !!state?.authed, zone = state?.timezone;
  useEffect(() => {
    if (!authed || !zone) return;
    void load();
    const tick = () => setNow(nowMinutes(zone));
    tick();
    const a = setInterval(tick, 20_000), b = setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    const wake = () => { if (!document.hidden) { tick(); void load(); } };
    document.addEventListener('visibilitychange', wake);
    return () => { clearInterval(a); clearInterval(b); document.removeEventListener('visibilitychange', wake); };
  }, [authed, zone, load]);
  useEffect(() => {
    const hash = () => setView(fromHash()), out = () => void loadState(), mq = matchMedia('(max-width: 760px)'), size = () => setNarrow(mq.matches);
    window.addEventListener('hashchange', hash); window.addEventListener('signed-out', out); mq.addEventListener('change', size);
    const g = new URLSearchParams(location.search).get('google');
    if (g) { setToast({ text: g === 'connected' ? 'Google Calendar connected' : 'Google Calendar did not connect. Try again.' }); history.replaceState(null, '', `/${location.hash}`); }
    return () => { window.removeEventListener('hashchange', hash); window.removeEventListener('signed-out', out); mq.removeEventListener('change', size); };
  }, [loadState]);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 7000); return () => clearTimeout(t); }, [toast]);

  if (!state) return <main className="gate">{error ? <p className="error">{error}</p> : <p className="muted">Opening your day</p>}</main>;
  if (!state.authed) return <Gate state={state} onDone={() => void loadState()} />;
  if (!range) return <main className="gate">{error ? <p className="error" role="alert">{error}</p> : <p className="muted">Opening your day</p>}</main>;

  const today = range.today;
  const act = async (fn: () => Promise<unknown>) => {
    try { await fn(); await Promise.all([load(), view === 'settings' ? loadState() : null]); return true; } catch (e) { setToast({ text: message(e) }); await load(); return false; }
  };
  const patch = (i: Item, body: object) => act(() => api(`/items/${i.id}`, 'PATCH', body));
  const toggle = (i: Item) => {
    const status = i.status === 'done' ? 'open' : 'done';
    setRange({ ...range, items: range.items.map((x) => (x.id === i.id ? { ...x, status } : x)) });
    void patch(i, { status });
  };
  const move = (i: Item, date: string, start_min: number) => {
    setRange({ ...range, items: range.items.map((x) => (x.id === i.id ? { ...x, date, start_min } : x)) });
    void patch(i, { date, start_min });
  };
  const start = weekStart ?? monday(today), days = week(start), day = picked && days.includes(picked) ? picked : days.includes(today) ? today : days[0]!;
  const tl = { today, now, items: range.items, events: range.events, onOpen: setDraft, onToggle: toggle, onMove: move, onCreate: (date: string, s: number) => { if (date < today) setToast({ text: 'That day has already passed' }); else setDraft({ title: '', date, start_min: s }); } };
  const mine = range.items.filter((i) => i.date === today), top = mine.filter((i) => i.priority), loose = mine.filter((i) => i.start_min === null && !i.priority), inbox = range.items.filter((i) => !i.date);
  const planned = mine.filter((i) => i.status !== 'missed').reduce((a, i) => a + i.duration_min, 0) + range.events.filter((e) => e.date === today).reduce((a, e) => a + e.duration_min, 0);
  const left = mine.filter((i) => i.status === 'open').length, over = planned - state.dailyLimit!;
  const goWeek = (n: number) => { setWeekStart(addDays(start, n)); setPicked(null); };

  return (
    <div className="shell">
      <nav aria-label="Main"><span className="brand"><img src="/icon.svg" width={24} height={24} alt="" />Ownvero Planner</span>
        {VIEWS.map(([v, label, Icon]) => <a key={v} href={`#${v}`} aria-current={view === v ? 'page' : undefined} onClick={() => { if (v === 'week' && !weekStart) setWeekStart(monday(today)); }}><Icon size={18} strokeWidth={1.5} /><span>{label}</span></a>)}
      </nav>
      <main>
        {(error || range.calendarError) && <p className="banner" role="alert">{error || range.calendarError}</p>}
        {view === 'today' && (
          <div className="today">
            <header className="page-head"><div><h1>{dayName(today)}</h1><p className={over > 0 ? 'over' : 'muted'}>{mine.length ? `${left} left, ${length(planned)} planned${over > 0 ? `, ${length(over)} over your limit` : ''}` : 'Nothing planned yet'}</p></div>
              <Button label="New" icon={<Plus size={16} />} onClick={() => setDraft({ title: '', date: today })} /></header>
            <CommandBar ai={!!state.ai} today={today} onChange={() => void load()} notify={(text) => setToast({ text })} />
            <div className="lists">
              <section><h2><Star size={16} strokeWidth={1.5} />Top 3</h2>{top.length ? <ul className="rows">{top.map((i) => <Row key={i.id} i={i} onToggle={toggle} onOpen={setDraft} />)}</ul> : <p className="muted">Pick up to three things that make today count. Open one and tick “top 3”.</p>}</section>
              {loose.length > 0 && <section><h2>Any time today</h2><ul className="rows">{loose.map((i) => <Row key={i.id} i={i} onToggle={toggle} onOpen={setDraft} />)}</ul></section>}
              {habits.length > 0 && <section><h2>Habits</h2><HabitRows habits={habits} today={today} act={act} /></section>}
              {inbox.length > 0 && <section><h2>Inbox</h2><ul className="rows">{inbox.map((i) => <Row key={i.id} i={i} onToggle={toggle} onOpen={setDraft} action={{ label: 'Do today', run: () => void patch(i, { date: today }) }} />)}</ul></section>}
            </div>
            <Timeline {...tl} dates={[today]} />
          </div>
        )}
        {view === 'week' && (
          <div className="week">
            <header className="page-head"><h1>{dayName(start, start.slice(0, 7) === days[6]!.slice(0, 7) ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} to {dayName(days[6]!, { day: 'numeric', month: 'short' })}</h1>
              <div className="head-actions"><button className="icon-btn" aria-label="Previous week" onClick={() => goWeek(-7)}><ChevronLeft size={18} /></button><Button label="This week" size="sm" onClick={() => { setWeekStart(monday(today)); setPicked(null); }} /><button className="icon-btn" aria-label="Next week" onClick={() => goWeek(7)}><ChevronRight size={18} /></button></div></header>
            {narrow && <div className="day-strip">{days.map((d) => <button key={d} aria-pressed={d === day} data-today={d === today || undefined} aria-label={`${dayName(d, { weekday: 'short' })} ${dayName(d, { day: 'numeric', month: 'long' })}`} onClick={() => setPicked(d)}><span>{dayName(d, { weekday: 'short' })}</span> <b>{Number(d.slice(8))}</b></button>)}</div>}
            <p className="key">{Object.entries(AREA_LABEL).map(([a, l]) => <span key={a} data-area={a}>{l}</span>)}</p>
            {(() => { const l = range.items.filter((i) => i.date && i.start_min === null && (narrow ? i.date === day : days.includes(i.date)) && i.status === 'open'); return l.length > 0 && <details className="loose"><summary>{l.length} without a time</summary><ul className="rows">{l.map((i) => <Row key={i.id} i={i} onToggle={toggle} onOpen={setDraft} />)}</ul></details>; })()}
            <Timeline {...tl} dates={narrow ? [day] : days} />
          </div>
        )}
        {view === 'track' && <Track habits={habits} review={review} today={today} act={act} />}
        {view === 'settings' && <Settings state={state} routines={routines} act={act} />}
      </main>
      {draft && <ItemDialog key={draft.id ?? 'new'} draft={draft} today={today} habits={habits} onClose={() => setDraft(null)} onSaved={(text, undo) => { setDraft(null); if (text) setToast({ text, ...(undo ? { undo } : {}) }); void load(); }} />}
      <div className="toast-area" role="status">{toast && <div className="toast"><span>{toast.text}</span>{toast.undo && <button onClick={() => { const u = toast.undo!; setToast(null); void act(u); }}>Undo</button>}</div>}</div>
    </div>
  );
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) void navigator.serviceWorker.register('/sw.js');
createRoot(document.getElementById('root')!).render(<StrictMode><Theme theme={ownveroPlannerTheme}><App /></Theme></StrictMode>);
