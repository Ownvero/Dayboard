import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { DateTime } from 'luxon';
import type { CalEvent, GoogleStatus } from '../shared/types.ts';
import { addDays } from '../shared/parse.ts';
import { UserError, type Planner } from './planner.ts';

const API = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
const TOKEN = 'https://oauth2.googleapis.com/token';
export interface GoogleConfig { clientId: string; clientSecret: string; appSecret: string; redirectUri: string }
interface GEvent {
  id: string; summary?: string; status?: string; htmlLink?: string;
  start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string };
  attendees?: { self?: boolean; responseStatus?: string }[];
}

export function seal(text: string, secret: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', createHash('sha256').update(secret).digest(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function unseal(data: string, secret: string) {
  const b = Buffer.from(data, 'base64'), d = createDecipheriv('aes-256-gcm', createHash('sha256').update(secret).digest(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/** Splits an event into one block per day so late meetings show on both days. */
export function toBlocks(e: GEvent, zone: string, from: string, to: string): CalEvent[] {
  if (e.status === 'cancelled' || e.attendees?.some((a) => a.self && a.responseStatus === 'declined')) return [];
  const base = { title: e.summary?.trim() || 'Busy', link: e.htmlLink?.startsWith('https://') ? e.htmlLink : null };
  const out: CalEvent[] = [];
  if (e.start?.date && e.end?.date) {
    for (let d = e.start.date; d < e.end.date; d = addDays(d, 1))
      if (d >= from && d <= to) out.push({ ...base, id: `${e.id}:${d}`, date: d, start_min: null, duration_min: 0 });
    return out;
  }
  if (!e.start?.dateTime || !e.end?.dateTime) return [];
  const s = DateTime.fromISO(e.start.dateTime).setZone(zone), end = DateTime.fromISO(e.end.dateTime).setZone(zone);
  for (let d = s.startOf('day'); d < end || +d === +s; d = d.plus({ days: 1 })) {
    const date = d.toISODate()!, a = s > d ? s : d, next = d.plus({ days: 1 }), b = end < next ? end : next;
    if (date >= from && date <= to) out.push({
      ...base, id: `${e.id}:${date}`, date, start_min: a.hour * 60 + a.minute, duration_min: Math.max(b.diff(a, 'minutes').minutes, 5),
    });
  }
  return out;
}

export class Google {
  p: Planner; cfg: GoogleConfig | null; http: typeof fetch;
  private access: { token: string; until: number } | null = null;
  constructor(p: Planner, cfg: GoogleConfig | null, http: typeof fetch = fetch) { this.p = p; this.cfg = cfg; this.http = http; }

  async status(): Promise<GoogleStatus> {
    if (!this.cfg) return 'unavailable';
    const v = await this.p.setting('google_refresh');
    return !v ? 'disconnected' : v === 'expired' ? 'expired' : 'connected';
  }
  authUrl(state: string) {
    if (!this.cfg) throw new UserError('Google Calendar is not set up on this server');
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: this.cfg.clientId, redirect_uri: this.cfg.redirectUri, response_type: 'code', state,
      scope: 'https://www.googleapis.com/auth/calendar.events', access_type: 'offline', prompt: 'consent',
    })}`;
  }
  private token(params: Record<string, string>) {
    return this.http(TOKEN, {
      method: 'POST', signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ client_id: this.cfg!.clientId, client_secret: this.cfg!.clientSecret, ...params }),
    });
  }
  async finish(code: string) {
    const r = await this.token({ code, grant_type: 'authorization_code', redirect_uri: this.cfg!.redirectUri });
    const j = await r.json() as { refresh_token?: string };
    if (!r.ok || !j.refresh_token) throw new UserError('Google did not complete the connection. Try again.', 502);
    this.access = null;
    await this.p.set('google_refresh', seal(j.refresh_token, this.cfg!.appSecret));
  }
  async disconnect() {
    const v = await this.p.setting('google_refresh');
    if (this.cfg && v && v !== 'expired') {
      await this.http(`https://oauth2.googleapis.com/revoke`, {
        method: 'POST', body: new URLSearchParams({ token: unseal(v, this.cfg.appSecret) }), signal: AbortSignal.timeout(10_000),
      }).catch(() => undefined); // the local copy is removed either way
    }
    this.access = null;
    await this.p.set('google_refresh', null);
  }
  private async bearer() {
    if (this.access && this.access.until > Date.now()) return this.access.token;
    const v = await this.p.setting('google_refresh');
    if (!this.cfg || !v || v === 'expired') throw new UserError('Connect Google Calendar in Settings first');
    const r = await this.token({ refresh_token: unseal(v, this.cfg.appSecret), grant_type: 'refresh_token' });
    const j = await r.json() as { access_token?: string; expires_in?: number; error?: string };
    if (j.error === 'invalid_grant') {
      await this.p.set('google_refresh', 'expired');
      throw new UserError('Google signed this app out. Reconnect it in Settings.');
    }
    if (!r.ok || !j.access_token) throw new UserError('Google Calendar is not responding', 502);
    this.access = { token: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 60) * 1000 };
    return this.access.token;
  }
  private async call(url: string, init: RequestInit = {}) {
    const r = await this.http(url, {
      ...init, signal: AbortSignal.timeout(10_000),
      headers: { authorization: `Bearer ${await this.bearer()}`, 'content-type': 'application/json' },
    });
    if (!r.ok) { if (r.status === 401) this.access = null; throw new UserError(`Google Calendar returned an error (${r.status})`, 502); }
    return r.json();
  }
  async events(from: string, to: string): Promise<CalEvent[]> {
    const zone = await this.p.zone(), out: CalEvent[] = [];
    let page: string | undefined;
    do {
      const j = await this.call(`${API}?${new URLSearchParams({
        timeMin: DateTime.fromISO(from, { zone }).toISO()!, timeMax: DateTime.fromISO(to, { zone }).plus({ days: 1 }).toISO()!,
        singleEvents: 'true', orderBy: 'startTime', maxResults: '250', ...(page ? { pageToken: page } : {}),
      })}`) as { items?: GEvent[]; nextPageToken?: string };
      for (const e of j.items ?? []) out.push(...toBlocks(e, zone, from, to));
      page = j.nextPageToken;
    } while (page);
    return out;
  }
  async addEvent(e: { title: string; date: string; start_min: number; duration_min: number; notes?: string }) {
    const zone = await this.p.zone();
    const start = DateTime.fromISO(e.date, { zone }).set({ hour: Math.floor(e.start_min / 60), minute: e.start_min % 60 });
    const at = (d: DateTime) => ({ dateTime: d.toISO({ suppressMilliseconds: true }), timeZone: zone });
    const made = await this.call(API, {
      method: 'POST',
      body: JSON.stringify({ summary: e.title, description: e.notes ?? '', start: at(start), end: at(start.plus({ minutes: e.duration_min })) }),
    }) as GEvent;
    return toBlocks(made, zone, e.date, e.date)[0]!;
  }
}
