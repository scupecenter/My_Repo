import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import { useUiFeatures } from './uiFeatures';

/** ENG-12: time tracking and weekly timesheets. Everything is off until a System Admin switches it on (Settings > Screens > Time tracking). */
export interface UiTimeTracking {
  enabled: boolean;
  allow_timer: boolean;
  billable_flag: boolean;
  require_note: boolean;
  max_hours_per_day: number;
  week_start: 'sat' | 'sun' | 'mon';
  lock_days: number;
  /** Whole days (0 to 365, 0 = no limit): a person changes their own entry only for today and this many days before. */
  edit_days: number;
}
export const TIME_TRACKING_SEED: UiTimeTracking = { enabled: false, allow_timer: false, billable_flag: false, require_note: false, max_hours_per_day: 12, week_start: 'sat', lock_days: 7, edit_days: 14 };
export const TIME_TRACKING_KEYS = Object.keys(TIME_TRACKING_SEED) as (keyof UiTimeTracking)[];

/** The setting, complete (the seed fills what the server did not send). */
export function useTimeTrackingSettings(): UiTimeTracking {
  const d = (useUiFeatures() as unknown as { time_tracking?: Partial<UiTimeTracking> }).time_tracking;
  return { ...TIME_TRACKING_SEED, ...d };
}

export type WeekState = 'open' | 'submitted' | 'approved' | 'returned';
export interface TimeTask { id: string; code: string; title: string }
export interface TimeEntry { task_id: string; day: string; minutes: number; note: string | null; billable: boolean }
export interface TimeWeek {
  week_start: string; state: WeekState; note: string | null; tasks: TimeTask[]; entries: TimeEntry[];
  timer: { task_id: string; started_at: string } | null;
}

/** Days of the week that starts on `start` (a YYYY-MM-DD date), as YYYY-MM-DD, computed in UTC so a time zone never shifts a day. */
export function weekDays(start: string): string[] {
  const [y, m, d] = start.split('-').map(Number) as [number, number, number];
  return Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10));
}
const DOW = { sun: 0, mon: 1, sat: 6 } as const;
/** The first day of the week that holds `day`, for the chosen week start. */
export function weekStartOf(day: string, ws: UiTimeTracking['week_start']): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d));
  const back = (dt.getUTCDay() - DOW[ws] + 7) % 7;
  return new Date(Date.UTC(y, m - 1, d - back)).toISOString().slice(0, 10);
}
/** True when `day` (YYYY-MM-DD) is inside the edit window that ends today (UTC, like the rest of the week maths); `editDays` 0 means no limit. */
export function inEditWindow(day: string, editDays: number, today: string): boolean {
  if (editDays <= 0) return true;
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  return day >= new Date(Date.UTC(y, m - 1, d - editDays)).toISOString().slice(0, 10);
}
export const shiftWeek = (start: string, weeks: number): string => new Date(Date.parse(`${start}T00:00:00Z`) + weeks * 7 * 86_400_000).toISOString().slice(0, 10);
export const fmtHours = (minutes: number): string => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;

export const useTimeWeek = (start: string, enabled = true) =>
  useQuery({ queryKey: ['time-week', start], enabled, retry: false, queryFn: () => api.get<TimeWeek>('/time/week', { query: { start } }) });

function useWeekMutation<V, R = unknown>(start: string, fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: ['time-week', start] }) });
}
export const useSaveTimeEntry = (start: string) =>
  useWeekMutation(start, (v: { task_id: string; day: string; minutes: number; note?: string; billable?: boolean }) => api.put<TimeEntry>('/time/entries', { body: v }));
/** Void the own entry of one task and day (is_active = false on the server; a running timer on it is stopped first, nothing is deleted). */
export const useVoidTimeEntry = (start: string) =>
  useWeekMutation(start, (v: { task_id: string; day: string }) => api.post<{ voided: boolean }>('/time/entries/void', { body: v }));
export const useSubmitTimeWeek = (start: string) => useWeekMutation(start, () => api.post<TimeWeek>('/time/week/submit', { body: { week_start: start } }));

/** The timer lives on the server (one running timer per person, migration 1452): the week payload carries it, start/stop are these mutations. */
export interface RunningTimer { task_id: string; started_at: string }
export const useStartTimer = (start: string) => useWeekMutation(start, (v: { task_id: string; note?: string }) => api.post('/time/timer/start', { body: v }));
export const useStopTimer = (start: string) => useWeekMutation(start, () => api.post('/time/timer/stop', { body: {} }));
/** Whole minutes since the timer started, at least 1. */
export const timerMinutes = (t: RunningTimer, now = Date.now()): number => Math.max(1, Math.round((now - Date.parse(t.started_at)) / 60_000));

export interface TeamWeek { person_id: string; display_name: string; week_start: string; state: 'submitted' | 'approved' | 'returned'; minutes: number }
export const useTimeTeam = (enabled = true) => useQuery({ queryKey: ['time-team'], enabled, retry: false, queryFn: () => api.get<{ items: TeamWeek[] }>('/time/team') });
export function useDecideTimeWeek() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { person_id: string; week_start: string; approve: boolean; note?: string }) => api.post('/time/week/decide', { body: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['time-team'] }),
  });
}
