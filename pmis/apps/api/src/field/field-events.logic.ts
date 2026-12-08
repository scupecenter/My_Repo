/**
 * GAP2-11 (migration 3404, contract 0.15.3404): the server re-check of a queued field event.
 * The device builds the payload with the pure web logic (lib/fieldCheckin.ts); nothing the
 * device claims is trusted here: the geofence distance is recomputed from the registered
 * site point, and every enabled gate of the ui.features `field_checkin` section is applied
 * again. Pure functions, no database, so the gates are unit-tested without a server.
 */
export interface FieldCheckinSettings {
  checkin_enabled: boolean; geofence_radius_m: number; max_gps_accuracy_m: number;
  max_gps_age_seconds: number; max_event_age_days: number; require_inside_geofence: boolean;
  allow_outside_override_with_reason: boolean; signoff_required: boolean;
  require_customer_company: boolean; require_customer_role: boolean;
  require_typed_signature: boolean; require_consent: boolean;
  completion_requires_checkin: boolean; completion_requires_signoff: boolean;
}

/** The seed of the ui.features `field_checkin` section (migration 3404); mirrors FIELD_CHECKIN_SEED on the web. */
export const FIELD_CHECKIN_SEED: FieldCheckinSettings = {
  checkin_enabled: true, geofence_radius_m: 300, max_gps_accuracy_m: 100,
  max_gps_age_seconds: 300, max_event_age_days: 7, require_inside_geofence: true,
  allow_outside_override_with_reason: true, signoff_required: true,
  require_customer_company: true, require_customer_role: true,
  require_typed_signature: true, require_consent: true,
  completion_requires_checkin: true, completion_requires_signoff: true,
};

const clampInt = (v: unknown, lo: number, hi: number, dflt: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : dflt;
const bool = (v: unknown, dflt: boolean): boolean => (typeof v === 'boolean' ? v : dflt);

export function normalizeFieldCheckinSettings(raw: unknown): FieldCheckinSettings {
  const p = (raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const s = FIELD_CHECKIN_SEED;
  return {
    checkin_enabled: bool(p.checkin_enabled, s.checkin_enabled),
    geofence_radius_m: clampInt(p.geofence_radius_m, 50, 5000, s.geofence_radius_m),
    max_gps_accuracy_m: clampInt(p.max_gps_accuracy_m, 5, 1000, s.max_gps_accuracy_m),
    max_gps_age_seconds: clampInt(p.max_gps_age_seconds, 30, 3600, s.max_gps_age_seconds),
    max_event_age_days: clampInt(p.max_event_age_days, 1, 30, s.max_event_age_days),
    require_inside_geofence: bool(p.require_inside_geofence, s.require_inside_geofence),
    allow_outside_override_with_reason: bool(p.allow_outside_override_with_reason, s.allow_outside_override_with_reason),
    signoff_required: bool(p.signoff_required, s.signoff_required),
    require_customer_company: bool(p.require_customer_company, s.require_customer_company),
    require_customer_role: bool(p.require_customer_role, s.require_customer_role),
    require_typed_signature: bool(p.require_typed_signature, s.require_typed_signature),
    require_consent: bool(p.require_consent, s.require_consent),
    completion_requires_checkin: bool(p.completion_requires_checkin, s.completion_requires_checkin),
    completion_requires_signoff: bool(p.completion_requires_signoff, s.completion_requires_signoff),
  };
}

export type FieldEventKind = 'crew_checkin' | 'customer_signoff' | 'field_completion';
export const FIELD_EVENT_KINDS: FieldEventKind[] = ['crew_checkin', 'customer_signoff', 'field_completion'];

export interface FieldEventError { path: string; code: string; message: string }
export interface SitePoint { latitude: number | null; longitude: number | null }

/** A device clock can be wrong; a queued event's own time may lead the server clock by at most this much. */
const MAX_FUTURE_MS = 5 * 60 * 1000;

const obj = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const normName = (v: string): string => v.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

function distanceM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(bLat - aLat) / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(rad(bLon - aLon) / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}

/** The age of a queued event is measured against the moment the server receives it, never against a time the device sent alone. */
function eventTime(errors: FieldEventError[], path: string, value: unknown, now: Date, maxAgeDays: number): void {
  const t = typeof value === 'string' ? new Date(value).getTime() : NaN;
  if (!Number.isFinite(t)) errors.push({ path, code: 'invalid', message: 'A date and time (ISO 8601).' });
  else if (t - now.getTime() > MAX_FUTURE_MS) errors.push({ path, code: 'in_future', message: 'The event time is in the future.' });
  else if (now.getTime() - t > maxAgeDays * 24 * 60 * 60 * 1000) errors.push({ path, code: 'too_old', message: `The event is more than ${maxAgeDays} days old; record it again.` });
}

function checkSite(errors: FieldEventError[], base: string, payload: Record<string, unknown>, siteId: string): void {
  if (payload.site_id !== undefined && payload.site_id !== null && payload.site_id !== siteId) {
    errors.push({ path: `${base}/site_id`, code: 'site_mismatch', message: 'The payload belongs to another site.' });
  }
}

function checkCrewCheckin(errors: FieldEventError[], base: string, raw: unknown, siteId: string, site: SitePoint, s: FieldCheckinSettings, now: Date): void {
  const p = obj(raw);
  if (!p) { errors.push({ path: base, code: 'invalid', message: 'An object.' }); return; }
  if (p.kind !== undefined && p.kind !== 'crew_checkin') errors.push({ path: `${base}/kind`, code: 'invalid', message: 'kind is crew_checkin.' });
  checkSite(errors, base, p, siteId);
  const crew = Array.isArray(p.crew_member_ids) ? [...new Set(p.crew_member_ids.filter((x): x is string => typeof x === 'string' && x.trim() !== ''))] : [];
  if (crew.length === 0) errors.push({ path: `${base}/crew_member_ids`, code: 'crew_required', message: 'At least one crew member.' });
  if (crew.length > 100) errors.push({ path: `${base}/crew_member_ids`, code: 'too_many', message: 'At most 100 crew members.' });
  eventTime(errors, `${base}/checked_in_at`, p.checked_in_at, now, s.max_event_age_days);
  const lat = num(p.lat), lon = num(p.lon), acc = num(p.accuracy_m);
  const hasFix = lat !== null && lon !== null && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
  // The precision gate needs the accuracy the device reports: a fix without one (the key deleted or null) is refused, not waved through.
  if (hasFix && acc === null) {
    errors.push({ path: `${base}/accuracy_m`, code: 'geofence_inaccurate', message: `The GPS accuracy is required and must be within ${s.max_gps_accuracy_m} m.` });
  } else if (acc !== null && (acc < 0 || acc > s.max_gps_accuracy_m)) {
    errors.push({ path: `${base}/accuracy_m`, code: 'geofence_inaccurate', message: `GPS accuracy must be within ${s.max_gps_accuracy_m} m.` });
  }
  if (hasFix) {
    const cap = typeof p.gps_captured_at === 'string' ? new Date(p.gps_captured_at).getTime() : NaN;
    const at = typeof p.checked_in_at === 'string' ? new Date(p.checked_in_at).getTime() : NaN;
    const age = (at - cap) / 1000;
    // The age is the check-in time minus the fix time (a queued event syncs late), and the fix itself cannot come from the future of the server clock.
    if (!Number.isFinite(age) || age < -60 || age > s.max_gps_age_seconds || cap - now.getTime() > MAX_FUTURE_MS) {
      errors.push({ path: `${base}/gps_captured_at`, code: 'geofence_stale', message: `The GPS fix must be at most ${s.max_gps_age_seconds} s old.` });
    }
  }
  if (!hasFix || site.latitude === null || site.longitude === null) {
    errors.push({ path: `${base}/lat`, code: 'geofence_no_gps', message: 'No GPS point, or the site has no registered coordinates.' });
    return;
  }
  const d = distanceM(site.latitude, site.longitude, lat, lon);
  const inside = d <= s.geofence_radius_m;
  const override = str(p.override_reason);
  const overridden = !inside && s.allow_outside_override_with_reason && override.length >= 3;
  if (!inside && s.require_inside_geofence && !overridden) {
    errors.push({ path: `${base}/lat`, code: 'geofence_outside', message: `Outside the ${s.geofence_radius_m} m geofence (${d} m from the site).` });
  }
}

function checkSignoff(errors: FieldEventError[], base: string, raw: unknown, siteId: string, s: FieldCheckinSettings, now: Date): void {
  const p = obj(raw);
  if (!p) { errors.push({ path: base, code: 'invalid', message: 'An object.' }); return; }
  if (p.kind !== undefined && p.kind !== 'customer_signoff') errors.push({ path: `${base}/kind`, code: 'invalid', message: 'kind is customer_signoff.' });
  checkSite(errors, base, p, siteId);
  if (str(p.customer_name).length < 2) errors.push({ path: `${base}/customer_name`, code: 'customer_name_required', message: 'The customer name.' });
  if (s.require_customer_company && !str(p.customer_company)) errors.push({ path: `${base}/customer_company`, code: 'customer_company_required', message: 'The customer company.' });
  if (s.require_customer_role && !str(p.customer_role)) errors.push({ path: `${base}/customer_role`, code: 'customer_role_required', message: 'The customer role.' });
  if (s.require_typed_signature && normName(str(p.typed_signature)) !== normName(str(p.customer_name))) {
    errors.push({ path: `${base}/typed_signature`, code: 'typed_signature_mismatch', message: 'The typed signature must match the customer name.' });
  }
  if (s.require_consent && p.consent !== true) errors.push({ path: `${base}/consent`, code: 'consent_required', message: 'The customer consent.' });
  if (str(p.work_summary).length < 3) errors.push({ path: `${base}/work_summary`, code: 'work_summary_required', message: 'A summary of the work.' });
  eventTime(errors, `${base}/signed_at`, p.signed_at, now, s.max_event_age_days);
}

/**
 * Every gate of one queued event, as field errors (empty = accept). `site` is the registered
 * point of the site in the path; the payload's own distance/result claims are ignored.
 */
export function fieldEventErrors(kind: unknown, payload: unknown, siteId: string, site: SitePoint, settings: FieldCheckinSettings, now: Date = new Date()): FieldEventError[] {
  const errors: FieldEventError[] = [];
  if (!FIELD_EVENT_KINDS.includes(kind as FieldEventKind)) {
    return [{ path: '/kind', code: 'invalid', message: 'kind is crew_checkin, customer_signoff or field_completion.' }];
  }
  const p = obj(payload);
  if (!p) return [{ path: '/payload', code: 'invalid', message: 'An object.' }];
  if (kind === 'crew_checkin') {
    if (!settings.checkin_enabled) errors.push({ path: '/kind', code: 'checkin_disabled', message: 'Crew check-in is switched off in Settings.' });
    checkCrewCheckin(errors, '/payload', p, siteId, site, settings, now);
  } else if (kind === 'customer_signoff') {
    checkSignoff(errors, '/payload', p, siteId, settings, now);
  } else {
    if (p.kind !== undefined && p.kind !== 'field_completion') errors.push({ path: '/payload/kind', code: 'invalid', message: 'kind is field_completion.' });
    checkSite(errors, '/payload', p, siteId);
    if (settings.completion_requires_checkin && !obj(p.checkin)) {
      errors.push({ path: '/payload/checkin', code: 'crew_checkin_required', message: 'Completion needs a crew check-in.' });
    } else if (obj(p.checkin)) {
      if (!settings.checkin_enabled) errors.push({ path: '/payload/checkin', code: 'checkin_disabled', message: 'Crew check-in is switched off in Settings.' });
      checkCrewCheckin(errors, '/payload/checkin', p.checkin, siteId, site, settings, now);
    }
    if ((settings.signoff_required || settings.completion_requires_signoff) && !obj(p.signoff)) {
      errors.push({ path: '/payload/signoff', code: 'customer_signoff_required', message: 'Completion needs a customer sign-off.' });
    } else if (obj(p.signoff)) {
      checkSignoff(errors, '/payload/signoff', p.signoff, siteId, settings, now);
    }
  }
  return errors;
}

/** The snag a sign-off names (top level or inside a completion), when it names one. */
export function fieldEventSnagId(kind: unknown, payload: unknown): string | null {
  const p = obj(payload);
  if (!p) return null;
  const raw = kind === 'customer_signoff' ? p.snag_id : kind === 'field_completion' ? obj(p.signoff)?.snag_id : null;
  return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;
}

/** The crew ids a check-in names (top level or inside a completion). */
export function fieldEventCrewIds(kind: unknown, payload: unknown): string[] {
  const p = obj(payload);
  if (!p) return [];
  const src = kind === 'crew_checkin' ? p : kind === 'field_completion' ? obj(p.checkin) : null;
  const ids = src && Array.isArray(src.crew_member_ids) ? src.crew_member_ids : [];
  return [...new Set(ids.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim()))];
}

/** The event's own time (check-in, sign-off, or the later of the two inside a completion). */
export function fieldEventAt(kind: unknown, payload: unknown): string | null {
  const p = obj(payload);
  if (!p) return null;
  const times = [kind === 'crew_checkin' ? p.checked_in_at : null,
    kind === 'customer_signoff' ? p.signed_at : null,
    kind === 'field_completion' ? obj(p.checkin)?.checked_in_at : null,
    kind === 'field_completion' ? obj(p.signoff)?.signed_at : null]
    .filter((x): x is string => typeof x === 'string' && Number.isFinite(new Date(x).getTime()))
    .sort();
  return times.length ? times[times.length - 1]! : null;
}
