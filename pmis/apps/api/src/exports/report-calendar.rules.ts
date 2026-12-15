import { z } from 'zod';

/**
 * Scheduling calendar and delivery subscriptions (migration 11712).
 * Scheduling, retries, alerts and scheduled packs already exist (0896/0900)
 * and self-subscribe to an existing schedule exists in its own carrier
 * (10303); neither is rebuilt. New here: a calendar over the caller's
 * schedules and subscriptions (occurrences, load, conflicts, weekend flags),
 * and subscriptions that define their own cadence, format, channel, digest
 * grouping and saved-layout descriptor for a report, a saved design or a
 * pack. Delivery still runs through the existing schedule/export engine and
 * re-checks grants at send time; a subscription never widens access.
 */
export interface CalendarSettings {
  calendar_enabled: boolean;
  subscriptions_enabled: boolean;
  max_subscriptions_per_user: number;
  conflict_threshold: number;
  weekend_days: number[];
  digest_enabled: boolean;
  default_send_time: number;
  allowed_formats: string[];
  allowed_channels: string[];
  holidays: string[];
  holiday_policy: 'flag' | 'skip' | 'next_working_day';
  missed_alert_hours: number;
  schedule_version_mode: 'follow' | 'pin';
}
export const CALENDAR_DEFAULTS: CalendarSettings = {
  calendar_enabled: true,
  subscriptions_enabled: false,
  max_subscriptions_per_user: 20,
  conflict_threshold: 3,
  weekend_days: [5, 6],
  digest_enabled: true,
  default_send_time: 8,
  allowed_formats: ['csv', 'pdf', 'xlsx'],
  allowed_channels: ['in_app', 'mail', 'both'],
  holidays: [],
  holiday_policy: 'flag',
  missed_alert_hours: 24,
  schedule_version_mode: 'follow',
};
export const calendarSettingsSchema = z.object({
  calendar_enabled: z.boolean(),
  subscriptions_enabled: z.boolean(),
  max_subscriptions_per_user: z.number().int().min(1).max(200),
  conflict_threshold: z.number().int().min(2).max(50),
  weekend_days: z.array(z.number().int().min(0).max(6)).max(7),
  digest_enabled: z.boolean(),
  default_send_time: z.number().int().min(0).max(23),
  allowed_formats: z.array(z.enum(['csv', 'pdf', 'xlsx'])).min(1).max(3),
  allowed_channels: z.array(z.enum(['in_app', 'mail', 'both'])).min(1).max(3),
  holidays: z.array(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).max(366),
  holiday_policy: z.enum(['flag', 'skip', 'next_working_day']),
  missed_alert_hours: z.number().int().min(1).max(720),
  schedule_version_mode: z.enum(['follow', 'pin']),
}).strict();

export const scheduleItemHead = {
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1).max(80),
  cadence: z.enum(['daily', 'weekly', 'monthly']),
  weekday: z.number().int().min(0).max(6).optional(),
  day_of_month: z.number().int().min(1).max(28).optional(),
};

export const subscriptionSchema = z.object({
  id: z.string().uuid().optional(),
  target_kind: z.enum(['report', 'design', 'pack']),
  target_key: z.string().trim().min(1).max(120),
  name: scheduleItemHead.name,
  cadence: scheduleItemHead.cadence,
  weekday: scheduleItemHead.weekday,
  day_of_month: scheduleItemHead.day_of_month,
  send_time: z.number().int().min(0).max(23).default(8),
  format: z.enum(['csv', 'pdf', 'xlsx']).default('pdf'),
  channel: z.enum(['in_app', 'mail', 'both']).default('in_app'),
  digest: z.boolean().default(false),
  layout_hash: z.string().regex(/^[a-f0-9]{8}$/).optional(),
  layout: z.record(z.string(), z.unknown()).optional(),
  paused: z.boolean().optional(),
  // 8422: pin this subscription to a definition version, or follow the
  // published version (the calendar setting is the default).
  definition_version: z.number().int().min(1).max(100000).optional(),
  version_mode: z.enum(['follow', 'pin']).optional(),
}).strict();

export interface CalendarItem {
  id: string; name: string; kind: string;
  cadence: 'daily' | 'weekly' | 'monthly';
  weekday?: number; day_of_month?: number; send_time?: number;
  enabled?: boolean; deleted?: boolean; paused?: boolean;
  recipients?: string[]; next_due_at?: string | null; last_error?: string | null;
  definition_version?: number | null; version_mode?: 'follow' | 'pin';
}
export interface Occurrence {
  item_id: string; name: string; kind: string; date: string; send_time: number;
  weekend: boolean; conflict: boolean; holiday: boolean; missed: boolean;
  recipients: number; definition_version: number | null; version_mode: string;
}

const dayMs = 86400000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Expand one cadence into occurrence dates inside [from, to] (UTC days, send hour kept separate). */
export function expandOccurrences(
  item: CalendarItem, from: string, to: string, weekendDays: number[],
  cfg?: Pick<CalendarSettings, 'holidays' | 'holiday_policy' | 'missed_alert_hours' | 'schedule_version_mode'>,
  now = Date.now(),
): Occurrence[] {
  if (item.deleted || item.enabled === false || item.paused) return [];
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return [];
  const holidays = new Set(cfg?.holidays ?? []);
  const policy = cfg?.holiday_policy ?? 'flag';
  const out: Occurrence[] = [];
  for (let t = start.getTime(); t <= end.getTime(); t += dayMs) {
    const d = new Date(t);
    const hit = item.cadence === 'daily'
      || (item.cadence === 'weekly' && d.getUTCDay() === (item.weekday ?? 1))
      || (item.cadence === 'monthly' && d.getUTCDate() === (item.day_of_month ?? 1));
    if (!hit) continue;
    let when = d;
    const isHoliday = holidays.has(isoDay(d));
    if (isHoliday && policy === 'skip') continue;
    if (isHoliday && policy === 'next_working_day') {
      let shifted = new Date(t + dayMs);
      for (let i = 0; i < 14 && (holidays.has(isoDay(shifted)) || weekendDays.includes(shifted.getUTCDay())); i++) {
        shifted = new Date(shifted.getTime() + dayMs);
      }
      if (shifted > end) continue;
      when = shifted;
    }
    const date = isoDay(when);
    const dueMs = Date.parse(`${date}T${String(item.send_time ?? 8).padStart(2, '0')}:00:00Z`);
    out.push({
      item_id: item.id, name: item.name, kind: item.kind, date,
      send_time: item.send_time ?? 8, weekend: weekendDays.includes(when.getUTCDay()),
      conflict: false, holiday: holidays.has(date),
      // 8424 missed-run alert surface: the occurrence is past its alert
      // window, or the schedule itself is overdue / last errored.
      missed: now - dueMs > (cfg?.missed_alert_hours ?? 24) * 3600000
        || (!!item.next_due_at && Date.parse(item.next_due_at) < now - (cfg?.missed_alert_hours ?? 24) * 3600000 && date <= isoDay(new Date(now))),
      recipients: item.recipients?.length ?? 0,
      definition_version: item.definition_version ?? null,
      version_mode: item.version_mode ?? cfg?.schedule_version_mode ?? 'follow',
    });
  }
  return out;
}

/** The calendar: occurrences grouped by day, with load and same-hour conflicts flagged. */
export function buildCalendar(items: CalendarItem[], from: string, to: string, cfg: CalendarSettings, now = Date.now()): {
  from: string; to: string;
  days: { date: string; weekend: boolean; holiday: boolean; load: number; occurrences: Occurrence[] }[];
  conflicts: { date: string; send_time: number; count: number; names: string[] }[];
  recipient_conflicts: { date: string; send_time: number; recipient: string; count: number; names: string[] }[];
  missed: { item_id: string; name: string; date: string; send_time: number }[];
  total: number;
} {
  const all = items.flatMap((i) => expandOccurrences(i, from, to, cfg.weekend_days, cfg, now))
    .sort((a, b) => a.date.localeCompare(b.date) || a.send_time - b.send_time || a.name.localeCompare(b.name));
  const bySlot = new Map<string, Occurrence[]>();
  for (const o of all) {
    const k = `${o.date}T${o.send_time}`;
    bySlot.set(k, [...(bySlot.get(k) ?? []), o]);
  }
  const conflicts: { date: string; send_time: number; count: number; names: string[] }[] = [];
  for (const [k, slot] of bySlot) {
    if (slot.length >= cfg.conflict_threshold) {
      for (const o of slot) o.conflict = true;
      conflicts.push({ date: k.slice(0, 10), send_time: slot[0]!.send_time, count: slot.length, names: slot.map((o) => o.name) });
    }
  }
  // Recipient/load conflicts: the same recipient in too many sends at once.
  const byRecipient = new Map<string, { date: string; send_time: number; recipient: string; names: string[] }>();
  const itemById = new Map(items.map((i) => [i.id, i]));
  for (const o of all) {
    for (const r of itemById.get(o.item_id)?.recipients ?? []) {
      const k = `${o.date}T${o.send_time}:${r}`;
      const slot = byRecipient.get(k) ?? { date: o.date, send_time: o.send_time, recipient: r, names: [] };
      slot.names.push(o.name);
      byRecipient.set(k, slot);
    }
  }
  const recipient_conflicts = [...byRecipient.values()]
    .filter((s) => s.names.length >= cfg.conflict_threshold)
    .map((s) => ({ ...s, count: s.names.length }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.send_time - b.send_time);
  const missed = all.filter((o) => o.missed)
    .map((o) => ({ item_id: o.item_id, name: o.name, date: o.date, send_time: o.send_time }));
  const days: { date: string; weekend: boolean; holiday: boolean; load: number; occurrences: Occurrence[] }[] = [];
  const start = new Date(`${from}T00:00:00Z`).getTime();
  const end = new Date(`${to}T00:00:00Z`).getTime();
  for (let t = start; t <= end; t += dayMs) {
    const d = new Date(t);
    const date = isoDay(d);
    const occurrences = all.filter((o) => o.date === date);
    days.push({ date, weekend: cfg.weekend_days.includes(d.getUTCDay()), holiday: (cfg.holidays ?? []).includes(date), load: occurrences.length, occurrences });
  }
  return { from, to, days, conflicts: conflicts.sort((a, b) => a.date.localeCompare(b.date)), recipient_conflicts, missed, total: all.length };
}

/** Next due day for a subscription cadence, strictly after `after` (UTC day). */
export function nextDue(item: Pick<CalendarItem, 'cadence' | 'weekday' | 'day_of_month'>, after = new Date()): string {
  for (let i = 1; i <= 62; i++) {
    const d = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate()) + i * dayMs);
    const hit = item.cadence === 'daily'
      || (item.cadence === 'weekly' && d.getUTCDay() === (item.weekday ?? 1))
      || (item.cadence === 'monthly' && d.getUTCDate() === (item.day_of_month ?? 1));
    if (hit) return isoDay(d);
  }
  return isoDay(new Date(after.getTime() + dayMs));
}
