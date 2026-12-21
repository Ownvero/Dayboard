export const AREAS = ['content', 'client', 'meeting', 'gym', 'admin', 'personal'] as const;
export type Area = (typeof AREAS)[number];
export const AREA_LABEL: Record<Area, string> = {
  content: 'My content', client: 'Client work', meeting: 'Meetings',
  gym: 'Gym', admin: 'Admin', personal: 'Personal',
};
export type Status = 'open' | 'done' | 'missed' | 'dropped';

export interface Item {
  id: string; title: string; notes: string; area: Area;
  /** null means it sits in the inbox with no day yet */
  date: string | null;
  /** minutes after midnight, null means any time that day */
  start_min: number | null;
  duration_min: number; priority: boolean; status: Status;
  rolled: number; routine_id: string | null; habit_id: string | null;
}
export interface CalEvent {
  id: string; title: string; date: string; start_min: number | null;
  duration_min: number; link: string | null;
}
export interface Habit { id: string; name: string; why: string; per_week: number; logs: string[] }
export interface Routine {
  id: string; title: string; area: Area; weekdays: number[];
  start_min: number | null; duration_min: number; habit_id: string | null;
}
export type GoogleStatus = 'unavailable' | 'disconnected' | 'connected' | 'expired';
export interface AppState {
  setup: boolean; authed: boolean; needsCode: boolean;
  timezone?: string; dailyLimit?: number; google?: GoogleStatus; ai?: boolean;
}
export interface Range { today: string; items: Item[]; events: CalEvent[]; calendarError: string | null }
export interface Review {
  days: { date: string; done: number; missed: number }[];
  areas: { area: Area; minutes: number }[];
  avoided: { id: string; title: string; rolled: number }[];
}
