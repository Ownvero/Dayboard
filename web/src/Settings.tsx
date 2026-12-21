import { Button } from '@astryxdesign/core/Button';
import { Trash2 } from 'lucide-react';
import type { AppState, Routine } from '../../shared/types.ts';
import { api, clock, length } from './lib.ts';

const NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export function Settings({ state, routines, act }: { state: AppState; routines: Routine[]; act(fn: () => Promise<unknown>): Promise<boolean> }) {
  const zones = [...new Set([state.timezone!, ...Intl.supportedValuesOf('timeZone')])];
  return (
    <div className="page">
      <header className="page-head"><h1>Settings</h1></header>
      <section className="panel"><h2>Google Calendar</h2>
        {state.google === 'unavailable' && <p className="muted">Not set up on this server yet. The README lists the two Google values it needs.</p>}
        {state.google === 'disconnected' && <><p className="muted">Shows your meetings here, and puts new ones in your calendar.</p><Button label="Connect Google Calendar" variant="primary" onClick={() => { location.href = '/api/google/connect'; }} /></>}
        {state.google === 'expired' && <><p className="error">Google signed this app out, so meetings are missing.</p><Button label="Reconnect" variant="primary" onClick={() => { location.href = '/api/google/connect'; }} /></>}
        {state.google === 'connected' && <><p className="muted">Connected. Meetings with a day and time go straight to your main calendar.</p><Button label="Disconnect" onClick={() => void act(() => api('/google/disconnect', 'POST', {}))} /></>}
      </section>
      <section className="panel"><h2>Assistant</h2><p className="muted">{state.ai ? 'On. Choose Ask in the box at the top of Today. Your request, plan, habits and meeting titles are sent to Claude to answer.' : 'Off. It turns on when the server has an ANTHROPIC_API_KEY. Quick add works without it.'}</p></section>
      <section className="panel"><h2>Weekly routines</h2>
        {routines.length ? <ul className="plain">{routines.map((r) => (
          <li key={r.id}><strong>{r.title}</strong><span>{r.weekdays.length === 7 ? 'Every day' : r.weekdays.map((d) => NAMES[d - 1]).join(', ')}{r.start_min !== null && ` at ${clock(r.start_min)}`}, {length(r.duration_min)}</span>
            <button className="icon-btn" aria-label={`Delete routine ${r.title}`} onClick={() => { if (confirm(`Stop repeating ${r.title}? Upcoming blocks are removed.`)) void act(() => api(`/routines/${r.id}`, 'DELETE')); }}><Trash2 size={16} /></button></li>
        ))}</ul> : <p className="muted">Type something like “gym every Monday and Thursday 7am” into quick add.</p>}
      </section>
      <section className="panel"><h2>Your day</h2>
        <div className="pair">
          <label>Most work in a day<select value={state.dailyLimit} onChange={(e) => void act(() => api('/settings', 'PATCH', { dailyLimit: Number(e.target.value) }))}>{[240, 300, 360, 420, 480, 540, 600, 660, 720].map((m) => <option key={m} value={m}>{length(m)}</option>)}</select></label>
          <label>Time zone<select value={state.timezone} onChange={(e) => void act(() => api('/settings', 'PATCH', { timezone: e.target.value }))}>{zones.map((z) => <option key={z}>{z}</option>)}</select></label>
        </div>
      </section>
      <Button label="Sign out" onClick={() => void act(() => api('/logout', 'POST', {})).then(() => location.reload())} />
    </div>
  );
}
