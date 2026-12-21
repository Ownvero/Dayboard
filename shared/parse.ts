import type { Area } from './types.ts';

export interface Parsed {
  title: string; area: Area; date: string | null; start_min: number | null;
  duration_min: number; priority: boolean; repeat: number[] | null;
}

const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY = '(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)';
const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
export const addDays = (d: string, n: number) => {
  const x = utc(d); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10);
};
/** 1 = Monday to 7 = Sunday */
export const weekday = (d: string) => utc(d).getUTCDay() || 7;
export const isDate = (d: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(utc(d).getTime()) && utc(d).toISOString().slice(0, 10) === d;

const dayIndex = (s: string) => DAYS.findIndex((d) => d.startsWith(s.toLowerCase().slice(0, 3))) + 1;

function minutes(h: string, m: string | undefined, ap: string | undefined): number | null {
  let hour = Number(h); const min = Number(m ?? 0);
  if (min > 59 || hour > 23 || (ap && (hour > 12 || hour === 0))) return null;
  if (ap) hour = (hour % 12) + (ap.toLowerCase().startsWith('p') ? 12 : 0);
  else if (m === undefined && hour >= 1 && hour <= 6) hour += 12; // "at 3" means the afternoon
  return hour * 60 + min;
}

export function guessArea(t: string): Area {
  if (/\b(gym|workout|work out|training session|leg day|cardio)\b/i.test(t)) return 'gym';
  const making = /^\s*(edit|record|film|shoot|script|post|upload)\b/i.test(t);
  if (!making && /\b(meeting|meet|call|zoom|catch[- ]?up|interview)\b/i.test(t)) return 'meeting';
  if (/\bclients?\b/i.test(t)) return 'client';
  if (/\b(edit|record|film|shoot|script|thumbnail|reel|video|podcast|upload|post)\b/i.test(t)) return 'content';
  if (/\b(invoices?|emails?|tax|accounts|admin|bills?)\b/i.test(t)) return 'admin';
  return 'personal';
}

/** Reads one typed or spoken line, for example "edit client video Thursday 2pm for 90m". */
export function parseQuickAdd(input: string, today: string): Parsed {
  let t = ` ${input.trim()} `;
  let date: string | null = null, start: number | null = null, duration: number | null = null;
  let repeat: number[] | null = null, area: Area | null = null, priority = false;
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => boolean | void) => {
    const m = t.match(re);
    if (m && fn(m) !== false) { t = t.replace(m[0], ' '); return true; }
    return false;
  };

  take(/\s#(content|client|meeting|gym|admin|personal)\b/i, (m) => { area = m[1]!.toLowerCase() as Area; });
  take(/!+\s*$/, () => { priority = true; });

  take(/\s(?:every ?day|daily)\b/i, () => { repeat = [1, 2, 3, 4, 5, 6, 7]; })
    || take(/\severy weekday\b/i, () => { repeat = [1, 2, 3, 4, 5]; })
    || take(new RegExp(`\\severy ${DAY}s?((?:\\s*(?:,|and|&)\\s*${DAY}s?)*)\\b`, 'i'), (m) => {
      const all = m[0].match(new RegExp(`\\b${DAY}`, 'gi')) ?? [];
      repeat = [...new Set(all.map(dayIndex))].sort();
    });

  take(/\s(?:for )?(\d+)\s*h(?:ours?|rs?)?\s*(\d+)\s*m?(?:in(?:ute)?s?)?\b/i, (m) => { duration = +m[1]! * 60 + +m[2]!; })
    || take(/\s(?:for )?(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)\b/i, (m) => {
      duration = Math.round(+m[1]! * (m[2]!.toLowerCase().startsWith('h') ? 60 : 1));
    })
    || take(/\sfor (?:an?|one) hour\b/i, () => { duration = 60; })
    || take(/\sfor half an hour\b/i, () => { duration = 30; });

  take(/\s(?:from |at )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|to|until)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i, (m) => {
    if (!m[3] && !m[6] && !(m[2] && m[5]) && !/^\s(from|at) /i.test(m[0])) return false; // "2-4 clips" is not a time
    const e = minutes(m[4]!, m[5], m[6]);
    let s = minutes(m[1]!, m[2], m[3] ?? m[6]);
    if (s !== null && e !== null && s >= e && !m[3] && m[6]) s = minutes(m[1]!, m[2], 'am'); // "11-1pm"
    if (s === null || e === null || e <= s) return false;
    start = s; duration = e - s; return true;
  })
    || take(/\s(?:at )?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i, (m) => (start = minutes(m[1]!, m[2], m[3])) !== null)
    || take(/\s(?:at )?(\d{1,2}):(\d{2})\b/, (m) => (start = minutes(m[1]!, m[2], undefined)) !== null)
    || take(/\sat (\d{1,2})\b(?!\s*(?:%|\w))/i, (m) => (start = minutes(m[1]!, undefined, undefined)) !== null)
    || take(/\sat (\d{1,2})(?=\s+(?:on|today|tomorrow|next|mon|tue|wed|thu|fri|sat|sun)\b)/i, (m) => (start = minutes(m[1]!, undefined, undefined)) !== null)
    || take(/\s(?:at )?(noon|midday)\b/i, () => { start = 720; });

  const onDate = (d: number, mon: string) => {
    const mm = String(MONTHS.indexOf(mon.toLowerCase().slice(0, 3)) + 1).padStart(2, '0');
    const make = (y: number) => `${y}-${mm}-${String(d).padStart(2, '0')}`;
    let r = make(+today.slice(0, 4));
    if (isDate(r) && r < today) r = make(+today.slice(0, 4) + 1);
    if (!isDate(r)) return false;
    date = r; return true;
  };
  if (!repeat) {
    take(/\s(?:on )?(\d{4}-\d{2}-\d{2})\b/, (m) => { if (!isDate(m[1]!)) return false; date = m[1]!; })
      || take(new RegExp(`\\s(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}\\b`, 'i'), (m) => onDate(+m[1]!, m[2]!))
      || take(new RegExp(`\\s(?:on )?${MONTH} (\\d{1,2})(?:st|nd|rd|th)?\\b`, 'i'), (m) => onDate(+m[2]!, m[1]!))
      || take(/\s(today|tonight)\b/i, () => { date = today; })
      || take(/\s(tomorrow|tmrw|tmr)\b/i, () => { date = addDays(today, 1); })
      || take(new RegExp(`\\snext ${DAY}\\b`, 'i'), (m) => { date = addDays(today, 7 - weekday(today) + dayIndex(m[1]!)); })
      || take(new RegExp(`\\s(?:on |this )?${DAY}\\b`, 'i'), (m) => { date = addDays(today, (dayIndex(m[1]!) - weekday(today) + 7) % 7); });
    if (start !== null && !date) date = today;
  }

  const title = t.replace(/\s+/g, ' ').replace(/\s+(on|at|from)\s*$/i, '').replace(/^[\s,.-]+|[\s,.-]+$/g, '') || input.trim();
  return {
    title: title[0]!.toUpperCase() + title.slice(1), area: area ?? guessArea(title), date, start_min: start,
    duration_min: Math.min(Math.max(duration ?? 60, 5), 720), priority, repeat,
  };
}
