import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, downloadFile } from './client';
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
}
export const TIME_TRACKING_SEED: UiTimeTracking = { enabled: false, allow_timer: false, billable_flag: false, require_note: false, max_hours_per_day: 12, week_start: 'sat', lock_days: 7 };
export const TIME_TRACKING_KEYS = Object.keys(TIME_TRACKING_SEED) as (keyof UiTimeTracking)[];

/** The setting, complete (the seed fills what the server did not send). */
export function useTimeTrackingSettings(): UiTimeTracking {
  const d = (useUiFeatures() as unknown as { time_tracking?: Partial<UiTimeTracking> }).time_tracking;
  return { ...TIME_TRACKING_SEED, ...d };
}

export type WeekState = 'open' | 'submitted' | 'approved' | 'returned';
export interface TimeTask { id: string; code: string; title: string }
export interface TimeEntry { task_id: string; day: string; minutes: number; note: string | null; billable: boolean }
/** 0.15.1520 (item 7): the mark of one day — weekend of the default calendar, a confirmed holiday, or the person's own recorded leave; it counts as zero hours. */
export interface TimeDayMark { day: string; weekend: boolean; holiday: { name: string; name_ar: string | null } | null; leave: string | null }
export interface TimeWeek {
  week_start: string; state: WeekState; note: string | null; tasks: TimeTask[]; entries: TimeEntry[];
  days?: TimeDayMark[];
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
export const useSubmitTimeWeek = (start: string) => useWeekMutation(start, () => api.post<TimeWeek>('/time/week/submit', { body: { week_start: start } }));

/** The timer runs on this device only (no server state): start remembers the task and the time, stop turns the elapsed minutes into a normal entry for today. */
const TIMER_KEY = 'pmis.time.timer';
export interface RunningTimer { task_id: string; started_at: string }
export function readTimer(): RunningTimer | null {
  try { const v = JSON.parse(localStorage.getItem(TIMER_KEY) ?? 'null') as RunningTimer | null; return v && typeof v.task_id === 'string' && typeof v.started_at === 'string' ? v : null; } catch { return null; }
}
export function startTimer(task_id: string): void { try { localStorage.setItem(TIMER_KEY, JSON.stringify({ task_id, started_at: new Date().toISOString() })); } catch { /* storage unavailable */ } }
export function clearTimer(): void { try { localStorage.removeItem(TIMER_KEY); } catch { /* nothing to clear */ } }
/** Whole minutes since the timer started, at least 1. */
export const timerMinutes = (t: RunningTimer, now = Date.now()): number => Math.max(1, Math.round((now - Date.parse(t.started_at)) / 60_000));

/** 0.15.1520 (item 2): logged minutes per person in a period (row security decides the rows). */
export interface TimeLoadItem { person_id: string; display_name: string; minutes: number }
export const useTimeLoad = (from: string, to: string, regionId: string, enabled = true) =>
  useQuery({ queryKey: ['time-load', from, to, regionId], enabled: enabled && !!from && !!to, retry: false, queryFn: () => api.get<{ items: TimeLoadItem[] }>('/time/load', { query: { from, to, region_id: regionId || undefined } }) });

/** 0.15.1520 (item 3): the logged minutes of one task for the task drawer. */
export interface TimeTaskSummary { task_id: string; total_minutes: number; my_minutes: number; entries: TimeEntry[] }
export const useTimeTask = (taskId: string | null, enabled = true) =>
  useQuery({ queryKey: ['time-task', taskId], enabled: enabled && !!taskId, retry: false, queryFn: () => api.get<TimeTaskSummary>(`/time/task/${taskId}`) });

/** 0.15.1520 (item 4): the dashboard hours card; `enabled: false` while the setting is off. */
export interface TimeCard { enabled: boolean; week_start?: string; days?: { day: string; minutes: number }[]; total_minutes?: number }
export const useTimeCard = (enabled = true) =>
  useQuery({ queryKey: ['time-card'], enabled, retry: false, queryFn: () => api.get<TimeCard>('/time/card') });

/** 0.15.1520 (item 8): suggested rows for the week (touched tasks and planned work), never written. */
export interface TimeSuggestion { id: string; code: string; title: string; reasons: string[] }
export const useTimeSuggestions = (start: string, enabled = true) =>
  useQuery({ queryKey: ['time-suggestions', start], enabled, retry: false, queryFn: () => api.get<{ items: TimeSuggestion[] }>('/time/week/suggestions', { query: { start } }) });

/** 0.15.1520 (item 5): the caller's own week as a CSV download through the shared export path (the download lock applies). */
export const downloadTimeWeek = (start: string) => downloadFile('/time/week/export', { start });

export interface TeamWeek { person_id: string; display_name: string; week_start: string; state: 'submitted' | 'approved' | 'returned'; minutes: number }
export const useTimeTeam = (enabled = true) => useQuery({ queryKey: ['time-team'], enabled, retry: false, queryFn: () => api.get<{ items: TeamWeek[] }>('/time/team') });
export function useDecideTimeWeek() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { person_id: string; week_start: string; approve: boolean; note?: string }) => api.post('/time/week/decide', { body: v }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['time-team'] }),
  });
}
