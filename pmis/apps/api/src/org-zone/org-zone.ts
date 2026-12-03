/**
 * The organisation time zone (migration 2773, setting calc.timezone, default Africa/Tripoli). `orgZone()` is synchronous and reads a process cache that OrgZoneService refreshes from
 * the database (on start, every 30 seconds, and right after a save). Until the first refresh, when the database cannot be read, and when the stored name is not a zone this runtime
 * knows, the default applies. The SQL rules (cal_today, cal_local_date and the rest) read the setting themselves; this holder is for the code that works on dates outside SQL.
 */
export const ORG_ZONE_DEFAULT = 'Africa/Tripoli';

let current: string | undefined;

export function orgZone(): string {
  return current ?? ORG_ZONE_DEFAULT;
}

export function isKnownZone(name: unknown): name is string {
  if (typeof name !== 'string' || name.trim() === '') return false;
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** Replaces the cache with the zone the database returned; an unknown name is ignored (the default applies). */
export function applyOrgZone(name: unknown): void {
  current = isKnownZone(name) ? name : undefined;
}

export function resetOrgZone(): void {
  current = undefined;
}
