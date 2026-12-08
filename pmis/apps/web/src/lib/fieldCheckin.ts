import { distanceKm, type LatLon } from './geoDistance';

/** GAP2-11 completion: geofenced crew check-in + customer sign-off verification.
 * Pure/offline domain door for Field mode. Radius default/range mirror the
 * server QC geofence setting (qc.geofence_radius_m: 300 m, 50..5000).
 * Payloads are plain JSON for the existing field outbox (groupId = site/snag);
 * no payload is marked complete unless every enabled gate passes. */
export interface FieldCheckinSettings {
  checkin_enabled: boolean; geofence_radius_m: number; max_gps_accuracy_m: number;
  max_gps_age_seconds: number; max_event_age_days: number; require_inside_geofence: boolean;
  allow_outside_override_with_reason: boolean; signoff_required: boolean;
  require_customer_company: boolean; require_customer_role: boolean;
  require_typed_signature: boolean; require_consent: boolean;
  completion_requires_checkin: boolean; completion_requires_signoff: boolean;
}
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
export function normalizeFieldCheckinSettings(p: Partial<FieldCheckinSettings> = {}): FieldCheckinSettings {
  const s = { ...FIELD_CHECKIN_SEED, ...p };
  return { ...s,
    geofence_radius_m: clampInt(s.geofence_radius_m, 50, 5000, 300),
    max_gps_accuracy_m: clampInt(s.max_gps_accuracy_m, 5, 1000, 100),
    max_gps_age_seconds: clampInt(s.max_gps_age_seconds, 30, 3600, 300),
    max_event_age_days: clampInt(s.max_event_age_days, 1, 30, 7) };
}
export interface GpsFix extends LatLon { accuracy_m?: number | null; captured_at: string }
export type GeofenceResult = 'inside' | 'outside' | 'no_gps' | 'inaccurate' | 'stale';
export interface GeofenceVerdict { result: GeofenceResult; distance_m: number | null; radius_m: number; ok: boolean }
const validPoint = (p: LatLon | null | undefined): p is LatLon =>
  !!p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;
export function evaluateGeofence(site: LatLon | null | undefined, fix: GpsFix | null | undefined,
  settings: Partial<FieldCheckinSettings> = {}, now: Date = new Date()): GeofenceVerdict {
  const s = normalizeFieldCheckinSettings(settings), radius_m = s.geofence_radius_m;
  if (!validPoint(site) || !validPoint(fix)) return { result: 'no_gps', distance_m: null, radius_m, ok: false };
  const distance_m = Math.round(distanceKm(site, fix) * 1000 * 10) / 10;
  const age = (now.getTime() - new Date(fix.captured_at).getTime()) / 1000;
  if (!Number.isFinite(age) || age < -60 || age > s.max_gps_age_seconds)
    return { result: 'stale', distance_m, radius_m, ok: false };
  if (fix.accuracy_m != null && (!Number.isFinite(fix.accuracy_m) || fix.accuracy_m > s.max_gps_accuracy_m))
    return { result: 'inaccurate', distance_m, radius_m, ok: false };
  const inside = distance_m <= radius_m;
  return { result: inside ? 'inside' : 'outside', distance_m, radius_m, ok: inside || !s.require_inside_geofence };
}
export interface CrewCheckinInput { site_id: string; crew_member_ids: string[]; site: LatLon | null;
  fix: GpsFix | null; override_reason?: string; note?: string }
export type Gate<T> = { ok: true; payload: T; errors: [] } | { ok: false; payload: null; errors: string[] };
export function buildCrewCheckin(i: CrewCheckinInput, settings: Partial<FieldCheckinSettings> = {},
  now: Date = new Date()): Gate<Record<string, unknown>> {
  const s = normalizeFieldCheckinSettings(settings), errors: string[] = [];
  if (!s.checkin_enabled) errors.push('checkin_disabled');
  if (!i.site_id.trim()) errors.push('site_required');
  const crew = [...new Set(i.crew_member_ids.map((x) => x.trim()).filter(Boolean))];
  if (!crew.length) errors.push('crew_required');
  const geo = evaluateGeofence(i.site, i.fix, s, now);
  const override = (i.override_reason ?? '').trim();
  const overridden = !geo.ok && geo.result === 'outside' && s.allow_outside_override_with_reason && override.length >= 3;
  if (!geo.ok && !overridden) errors.push(`geofence_${geo.result}`);
  if (errors.length) return { ok: false, payload: null, errors };
  return { ok: true, errors: [], payload: { kind: 'crew_checkin', site_id: i.site_id, crew_member_ids: crew,
    checked_in_at: now.toISOString(), gps_captured_at: i.fix?.captured_at ?? null, lat: i.fix?.lat ?? null, lon: i.fix?.lon ?? null,
    accuracy_m: i.fix?.accuracy_m ?? null, distance_m: geo.distance_m, geofence_result: geo.result,
    geofence_radius_m: geo.radius_m, override_reason: overridden ? override : null, note: (i.note ?? '').trim() || null } };
}
export interface CustomerSignoffInput { site_id: string; snag_id?: string; customer_name: string;
  customer_company?: string; customer_role?: string; typed_signature?: string;
  consent: boolean; work_summary: string; note?: string }
const normName = (v: string): string => v.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
export function verifyCustomerSignoff(i: CustomerSignoffInput, settings: Partial<FieldCheckinSettings> = {},
  now: Date = new Date()): Gate<Record<string, unknown>> {
  const s = normalizeFieldCheckinSettings(settings), errors: string[] = [];
  if (!i.site_id.trim()) errors.push('site_required');
  if (i.customer_name.trim().length < 2) errors.push('customer_name_required');
  if (s.require_customer_company && !(i.customer_company ?? '').trim()) errors.push('customer_company_required');
  if (s.require_customer_role && !(i.customer_role ?? '').trim()) errors.push('customer_role_required');
  if (s.require_typed_signature && normName(i.typed_signature ?? '') !== normName(i.customer_name))
    errors.push('typed_signature_mismatch');
  if (s.require_consent && !i.consent) errors.push('consent_required');
  if (i.work_summary.trim().length < 3) errors.push('work_summary_required');
  if (errors.length) return { ok: false, payload: null, errors };
  return { ok: true, errors: [], payload: { kind: 'customer_signoff', site_id: i.site_id,
    snag_id: i.snag_id ?? null, customer_name: i.customer_name.trim(),
    customer_company: (i.customer_company ?? '').trim() || null,
    customer_role: (i.customer_role ?? '').trim() || null, typed_signature: (i.typed_signature ?? '').trim(),
    consent: i.consent, work_summary: i.work_summary.trim(), note: (i.note ?? '').trim() || null,
    signed_at: now.toISOString(), verification: 'typed_signature_and_consent' } };
}
/** Completion is allowed only when every enabled gate has a verified payload. */
export function canCompleteFieldWork(checkin: Gate<Record<string, unknown>> | null,
  signoff: Gate<Record<string, unknown>> | null, settings: Partial<FieldCheckinSettings> = {}): Gate<Record<string, unknown>> {
  const s = normalizeFieldCheckinSettings(settings), errors: string[] = [];
  if (s.completion_requires_checkin && !checkin?.ok) errors.push('crew_checkin_required');
  if ((s.signoff_required || s.completion_requires_signoff) && !signoff?.ok) errors.push('customer_signoff_required');
  if (errors.length) return { ok: false, payload: null, errors };
  return { ok: true, errors: [], payload: { kind: 'field_completion',
    checkin: checkin?.ok ? checkin.payload : null, signoff: signoff?.ok ? signoff.payload : null } };
}
