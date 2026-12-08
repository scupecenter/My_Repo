import { describe, expect, it } from 'vitest';
import { FieldEventsController } from '../src/field/field-events.controller';
import {
  FIELD_CHECKIN_SEED, fieldEventAt, fieldEventCrewIds, fieldEventErrors, fieldEventSnagId,
  normalizeFieldCheckinSettings,
} from '../src/field/field-events.logic';

/** GAP2-11 (migration 3404): the server re-check of queued field events, pure gates only. */
const SITE = '11111111-1111-4111-8111-111111111111';
const CREW = '22222222-2222-4222-8222-222222222222';
const POINT = { latitude: 32.9, longitude: 13.19 };
const NOW = new Date('2026-12-06T12:00:00Z');
const S = FIELD_CHECKIN_SEED;

const checkin = (over: Record<string, unknown> = {}) => ({
  kind: 'crew_checkin', site_id: SITE, crew_member_ids: [CREW],
  checked_in_at: '2026-12-06T11:00:00Z', gps_captured_at: '2026-12-06T10:59:30Z', lat: 32.9005, lon: 13.1905, accuracy_m: 20,
  distance_m: 1, geofence_result: 'inside', geofence_radius_m: 300, override_reason: null, note: null, ...over,
});
const signoff = (over: Record<string, unknown> = {}) => ({
  kind: 'customer_signoff', site_id: SITE, snag_id: null, customer_name: 'Sara Omar',
  customer_company: 'Acme', customer_role: 'Site manager', typed_signature: 'sara  omar',
  consent: true, work_summary: 'Antenna aligned', note: null,
  signed_at: '2026-12-06T11:30:00Z', verification: 'typed_signature_and_consent', ...over,
});
const codes = (kind: unknown, payload: unknown, settings = S, site: { latitude: number | null; longitude: number | null } = POINT) =>
  fieldEventErrors(kind, payload, SITE, site, settings, NOW).map((e) => e.code);

describe('field events server re-check (3404)', () => {
  it('accepts an inside check-in, a complete sign-off and a completion of both', () => {
    expect(codes('crew_checkin', checkin())).toEqual([]);
    expect(codes('customer_signoff', signoff())).toEqual([]);
    expect(codes('field_completion', { kind: 'field_completion', checkin: checkin(), signoff: signoff() })).toEqual([]);
  });

  it('recomputes the geofence: a claimed inside far from the site is refused, an override reason saves it', () => {
    expect(codes('crew_checkin', checkin({ lat: 33.9 }))).toContain('geofence_outside');
    expect(codes('crew_checkin', checkin({ lat: 33.9, override_reason: 'Site point is wrong' }))).toEqual([]);
    expect(codes('crew_checkin', checkin({ lat: 33.9, override_reason: 'x' }))).toContain('geofence_outside');
    expect(codes('crew_checkin', checkin({ lat: null, lon: null }))).toContain('geofence_no_gps');
    expect(codes('crew_checkin', checkin(), S, { latitude: null, longitude: null })).toContain('geofence_no_gps');
    expect(codes('crew_checkin', checkin({ accuracy_m: 500 }))).toContain('geofence_inaccurate');
    expect(codes('crew_checkin', checkin({ gps_captured_at: '2026-12-06T10:00:00Z' }))).toContain('geofence_stale');
    expect(codes('crew_checkin', checkin({ gps_captured_at: null }))).toContain('geofence_stale');
    // the precision gate cannot be skipped by leaving the accuracy out, and a fix from the server's future is stale
    expect(codes('crew_checkin', checkin({ accuracy_m: null }))).toContain('geofence_inaccurate');
    expect(codes('crew_checkin', { ...checkin(), accuracy_m: undefined })).toContain('geofence_inaccurate');
    expect(codes('field_completion', { kind: 'field_completion', checkin: { ...checkin(), accuracy_m: undefined }, signoff: signoff() })).toContain('geofence_inaccurate');
    expect(codes('crew_checkin', checkin({ checked_in_at: '2026-12-06T12:03:00Z', gps_captured_at: '2026-12-06T12:10:00Z' }))).toContain('geofence_stale');
  });

  it('refuses an empty crew, another site, a disabled switch and stale or future times', () => {
    expect(codes('crew_checkin', checkin({ crew_member_ids: [] }))).toContain('crew_required');
    expect(codes('crew_checkin', checkin({ site_id: CREW }))).toContain('site_mismatch');
    expect(codes('crew_checkin', checkin(), { ...S, checkin_enabled: false })).toContain('checkin_disabled');
    expect(codes('crew_checkin', checkin({ checked_in_at: '2026-10-01T11:00:00Z' }))).toContain('too_old');
    expect(codes('crew_checkin', checkin({ checked_in_at: '2026-12-06T13:00:00Z' }))).toContain('in_future');
  });

  it('bounds a queued event by the server receive clock: tight by default, configurable in Settings', () => {
    // ten days in the queue: refused at the default 7 days, accepted when the setting allows 30
    const old = checkin({ checked_in_at: '2026-11-26T11:00:00Z', gps_captured_at: '2026-11-26T10:59:30Z' });
    expect(codes('crew_checkin', old)).toContain('too_old');
    expect(codes('crew_checkin', old, { ...S, max_event_age_days: 30 })).toEqual([]);
    // the edge: exactly 7 days passes, a minute older does not
    expect(codes('crew_checkin', checkin({ checked_in_at: '2026-11-29T12:00:00Z', gps_captured_at: '2026-11-29T11:59:30Z' }))).toEqual([]);
    expect(codes('crew_checkin', checkin({ checked_in_at: '2026-11-29T11:59:00Z', gps_captured_at: '2026-11-29T11:58:30Z' }))).toContain('too_old');
  });

  it('re-verifies the sign-off gates', () => {
    expect(codes('customer_signoff', signoff({ typed_signature: 'Someone Else' }))).toContain('typed_signature_mismatch');
    expect(codes('customer_signoff', signoff({ consent: false }))).toContain('consent_required');
    expect(codes('customer_signoff', signoff({ customer_company: '' }))).toContain('customer_company_required');
    expect(codes('customer_signoff', signoff({ customer_role: null }))).toContain('customer_role_required');
    expect(codes('customer_signoff', signoff({ work_summary: '' }))).toContain('work_summary_required');
  });

  it('completion needs every enabled gate, and only those', () => {
    expect(codes('field_completion', { kind: 'field_completion', checkin: null, signoff: signoff() })).toContain('crew_checkin_required');
    expect(codes('field_completion', { kind: 'field_completion', checkin: checkin(), signoff: null })).toContain('customer_signoff_required');
    const relaxed = { ...S, completion_requires_checkin: false, completion_requires_signoff: false, signoff_required: false };
    expect(codes('field_completion', { kind: 'field_completion', checkin: null, signoff: null }, relaxed)).toEqual([]);
    expect(codes('field_completion', { kind: 'field_completion', checkin: checkin({ lat: 33.9 }), signoff: signoff() })).toContain('geofence_outside');
  });

  it('refuses an unknown kind and a non-object payload', () => {
    expect(codes('snag_create', checkin())).toEqual(['invalid']);
    expect(codes('crew_checkin', 'x')).toEqual(['invalid']);
  });

  it('settings normalize to the seed and clamp the numbers', () => {
    expect(normalizeFieldCheckinSettings(undefined)).toEqual(S);
    expect(normalizeFieldCheckinSettings({ geofence_radius_m: 1, max_gps_accuracy_m: 99999, checkin_enabled: 'yes' }))
      .toMatchObject({ geofence_radius_m: 50, max_gps_accuracy_m: 1000, checkin_enabled: true });
  });

  it('requires the Idempotency-Key header: 400 without it, and the event never runs', async () => {
    let ran = false;
    const idem = { run: async () => { ran = true; } };
    const events = { record: async () => ({ version: 1 }) };
    const ctl = new FieldEventsController(events as never, idem as never);
    const auth = { user: { id: 'u1' } };
    const res = { setHeader: () => undefined };
    try {
      await ctl.record(auth as never, SITE, {}, undefined, res as never);
      expect.unreachable('a missing Idempotency-Key must be refused');
    } catch (e) {
      expect((e as { getStatus: () => number }).getStatus()).toBe(400);
    }
    expect(ran).toBe(false);
  });

  it('passes a present Idempotency-Key to the idempotency service', async () => {
    const seen: unknown[] = [];
    const idem = { run: async (_user: string, _op: string, key: string, _body: unknown, fn: () => Promise<unknown>) => { seen.push(key); return fn(); } };
    const events = { record: async () => ({ version: 1 }) };
    const ctl = new FieldEventsController(events as never, idem as never);
    const r = await ctl.record({ user: { id: 'u1' } } as never, SITE, {}, 'action-1234', { setHeader: () => undefined } as never);
    expect(seen).toEqual(['action-1234']);
    expect(r).toEqual({ version: 1 });
  });

  it('extracts the snag, crew and event time', () => {
    const completion = { kind: 'field_completion', checkin: checkin(), signoff: signoff({ snag_id: CREW }) };
    expect(fieldEventSnagId('field_completion', completion)).toBe(CREW);
    expect(fieldEventCrewIds('field_completion', completion)).toEqual([CREW]);
    expect(fieldEventAt('field_completion', completion)).toBe('2026-12-06T11:30:00Z');
    expect(fieldEventSnagId('crew_checkin', checkin())).toBeNull();
  });
});
