import { describe, expect, it } from 'vitest';
import { parseQuickAdd } from '../shared/parse.ts';
const T = '2026-12-21'; // a Monday
const p = (s: string) => parseQuickAdd(s, T);

describe('quick add', () => {
  it.each([
    ['edit client video Thursday 2pm', { title: 'Edit client video', area: 'client', date: '2026-12-24', start_min: 840, duration_min: 60 }],
    ['record reel tomorrow 10-11:30am', { title: 'Record reel', area: 'content', date: '2026-12-22', start_min: 600, duration_min: 90 }],
    ['call with Sam at 3 tomorrow for 30 mins', { title: 'Call with Sam', area: 'meeting', date: '2026-12-22', start_min: 900, duration_min: 30 }],
    ['gym 7am for 1h30m', { title: 'Gym', area: 'gym', date: T, start_min: 420, duration_min: 90 }],
    ['send invoices next monday', { title: 'Send invoices', area: 'admin', date: '2026-12-28', start_min: null }],
    ['shoot podcast 11-1pm friday', { start_min: 660, duration_min: 120, date: '2026-12-25' }],
    ['buy a tripod', { title: 'Buy a tripod', area: 'personal', date: null, start_min: null }],
    ['dentist 3 jan 09:15', { title: 'Dentist', date: '2027-01-03', start_min: 555 }],
    ['script video monday!', { date: T, priority: true }],
    ['edit meeting recap video 4pm', { area: 'content' }],
    ['lunch at noon', { title: 'Lunch', start_min: 720, date: T }],
  ])('%s', (text, want) => expect(p(text)).toMatchObject(want));

  it('reads repeats', () => {
    expect(p('gym every monday, wednesday and friday 7am')).toMatchObject({ title: 'Gym', repeat: [1, 3, 5], start_min: 420, date: null });
    expect(p('post a story every day')).toMatchObject({ title: 'Post a story', repeat: [1, 2, 3, 4, 5, 6, 7] });
  });
  it('leaves ordinary numbers and words alone', () => {
    expect(p('cut 2-4 clips from the podcast')).toMatchObject({ title: 'Cut 2-4 clips from the podcast', start_min: null });
    expect(p('watch the sunset edit')).toMatchObject({ title: 'Watch the sunset edit', date: null });
    expect(p('lunch at 5 guys')).toMatchObject({ title: 'Lunch at 5 guys', start_min: null });
    expect(p('fix 31 feb')).toMatchObject({ date: null });
  });
  it('never returns an empty title', () => expect(p('tomorrow 3pm').title).toBe('Tomorrow 3pm'));
});
