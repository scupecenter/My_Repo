/**
 * Job hours (migration 2772, setting jobs.hours): the hour (0 to 23, organisation time zone) of the four nightly jobs. `jobHour(key)` is synchronous and reads a process cache that
 * SchedulesService refreshes from the database (on start, every 30 seconds, and right after a save). Until the first refresh, and when the database cannot be read, the default
 * applies, which is the hour the code used before. A change calls the listeners so each timer is set again at once. The same defaults are in job_hours_json() in SQL; a test compares them.
 */
export const JOB_HOUR_DEFAULTS = {
  daily: 2,
  storage_purge: 3,
  malware_rescan: 4,
  integrity: 3,
} as const;

export type JobHourKey = keyof typeof JOB_HOUR_DEFAULTS;
export const JOB_HOUR_KEYS = Object.keys(JOB_HOUR_DEFAULTS) as JobHourKey[];

/** The jobs an admin can run on demand (the keys of job_runs, plus the hourly policy step). */
export const RUN_NOW_CODES = ['daily', 'notification_policy', 'storage_purge', 'malware_rescan', 'integrity'] as const;
export type RunNowCode = (typeof RUN_NOW_CODES)[number];

/** The organisation time zone (setting calc.timezone, migration 4873). The default is the zone the code used before. */
export const ORG_TIME_ZONE_DEFAULT = 'Africa/Tripoli';
let orgTz: string = ORG_TIME_ZONE_DEFAULT;

/** The organisation time zone, synchronous like `jobHour`. SchedulesService refreshes it from `org_time_zone()`. */
export function orgTimeZone(): string {
  return orgTz;
}

/** True for a zone name Intl knows. */
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length === 0 || tz.length > 64) return false;
  try { new Intl.DateTimeFormat('en-CA', { timeZone: tz }); return true; } catch { return false; }
}

/** Replaces the cached zone. An unknown value keeps the default. A change calls the listeners so each timer is set again. */
export function applyOrgTimeZone(tz: unknown): void {
  const next = isTimeZone(tz) ? tz : ORG_TIME_ZONE_DEFAULT;
  const changed = next !== orgTz;
  orgTz = next;
  if (changed) for (const cb of listeners) cb();
}

let current: Partial<Record<JobHourKey, number>> = {};
const listeners = new Set<() => void>();

export function jobHour(key: JobHourKey): number {
  return current[key] ?? JOB_HOUR_DEFAULTS[key];
}

/** Calls `cb` when an hour changed; returns the function that stops it. */
export function onJobHoursChange(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** Replaces the cache with the values the database returned. A value that is not a whole hour 0 to 23 is ignored (the default applies). */
export function applyJobHours(values: Record<string, unknown>): void {
  const next: Partial<Record<JobHourKey, number>> = {};
  for (const k of JOB_HOUR_KEYS) {
    const v = values[k];
    if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 23) next[k] = v;
  }
  const changed = JOB_HOUR_KEYS.some((k) => (next[k] ?? JOB_HOUR_DEFAULTS[k]) !== jobHour(k));
  current = next;
  if (changed) for (const cb of listeners) cb();
}

export function resetJobHours(): void {
  current = {};
  orgTz = ORG_TIME_ZONE_DEFAULT;
}
