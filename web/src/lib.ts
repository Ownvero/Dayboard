import { addDays, weekday } from '../../shared/parse.ts';

export class ApiError extends Error { status: number; constructor(m: string, s: number) { super(m); this.status = s; } }
export async function api<T = unknown>(path: string, method = 'GET', body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }) });
  } catch { throw new ApiError('You are offline. Nothing was saved.', 0); }
  const j = await r.json().catch(() => ({})) as { error?: string };
  if (!r.ok) {
    if (r.status === 401 && path !== '/login') window.dispatchEvent(new Event('signed-out'));
    throw new ApiError(j.error ?? 'Something went wrong', r.status);
  }
  return j as T;
}
export const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong');

export const clock = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const length = (m: number) => [Math.floor(m / 60) ? `${Math.floor(m / 60)}h` : '', m % 60 ? `${m % 60}m` : ''].filter(Boolean).join(' ') || '0m';
export const monday = (d: string) => addDays(d, 1 - weekday(d));
export const week = (start: string) => Array.from({ length: 7 }, (_, i) => addDays(start, i));
export const dayName = (d: string, o: Intl.DateTimeFormatOptions = { weekday: 'long', day: 'numeric', month: 'long' }) =>
  new Intl.DateTimeFormat('en-GB', { ...o, timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
export const relativeDay = (d: string, today: string) => (d === today ? 'today' : d === addDays(today, 1) ? 'tomorrow' : dayName(d, { weekday: 'short', day: 'numeric', month: 'short' }));
export function nowMinutes(zone: string) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  return toMinutes(p);
}
