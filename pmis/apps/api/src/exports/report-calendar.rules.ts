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
}).strict();

export const subscriptionSchema = z.object({
  id: z.string().uuid().optional(),
  target_kind: z.enum(['report', 'design', 'pack']),
  target_key: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(80),
  cadence: z.enum(['daily', 'weekly', 'monthly']),
  weekday: z.number().int().min(0).max(6).optional(),
  day_of_month: z.number().int().min(1).max(28).optional(),
  send_time: z.number().int().min(0).max(23).default(8),
  format: z.enum(['csv', 'pdf', 'xlsx']).default('pdf'),
  channel: z.enum(['in_app', 'mail', 'both']).default('in_app'),
  digest: z.boolean().default(false),
  layout_hash: z.string().regex(/^[a-f0-9]{8}$/).optional(),
  layout: z.record(z.string(), z.unknown()).optional(),
  paused: z.boolean().optional(),
}).strict();
export type SubscriptionInput = z.infer<typeof subscriptionSchema>;

export interface CalendarItem {
  id: string; name: string; kind: string;
  cadence: 'daily' | 'weekly' | 'monthly';
  weekday?: number; day_of_month?: number; send_time?: number;
  enabled?: boolean; deleted?: boolean; paused?: boolean;
}
export interface Occurrence {
  item_id: string; name: string; kind: string; date: string; send_time: number;
  weekend: boolean; conflict: boolean;
}

const dayMs = 86400000;
const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** Expand one cadence into occurrence dates inside [from, to] (UTC days, send hour kept separate). */
export function expandOccurrences(item: CalendarItem, from: string, to: string, weekendDays: number[]): Occurrence[] {
  if (item.deleted || item.enabled === false || item.paused) return [];
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return [];
  const out: Occurrence[] = [];
  for (let t = start.getTime(); t <= end.getTime(); t += dayMs) {
    const d = new Date(t);
    const hit = item.cadence === 'daily'
      || (item.cadence === 'weekly' && d.getUTCDay() === (item.weekday ?? 1))
      || (item.cadence === 'monthly' && d.getUTCDate() === (item.day_of_month ?? 1));
    if (!hit) continue;
    out.push({
      item_id: item.id, name: item.name, kind: item.kind, date: isoDay(d),
      send_time: item.send_time ?? 8, weekend: weekendDays.includes(d.getUTCDay()), conflict: false,
    });
  }
  return out;
}

/** The calendar: occurrences grouped by day, with load and same-hour conflicts flagged. */
export function buildCalendar(items: CalendarItem[], from: string, to: string, cfg: CalendarSettings): {
  from: string; to: string;
  days: { date: string; weekend: boolean; load: number; occurrences: Occurrence[] }[];
  conflicts: { date: string; send_time: number; count: number; names: string[] }[];
  total: number;
} {
  const all = items.flatMap((i) => expandOccurrences(i, from, to, cfg.weekend_days))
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
  const days: { date: string; weekend: boolean; load: number; occurrences: Occurrence[] }[] = [];
  const start = new Date(`${from}T00:00:00Z`).getTime();
  const end = new Date(`${to}T00:00:00Z`).getTime();
  for (let t = start; t <= end; t += dayMs) {
    const d = new Date(t);
    const date = isoDay(d);
    const occurrences = all.filter((o) => o.date === date);
    days.push({ date, weekend: cfg.weekend_days.includes(d.getUTCDay()), load: occurrences.length, occurrences });
  }
  return { from, to, days, conflicts: conflicts.sort((a, b) => a.date.localeCompare(b.date)), total: all.length };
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
