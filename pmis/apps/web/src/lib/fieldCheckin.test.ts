import { describe, expect, it } from 'vitest';
import { buildCrewCheckin, canCompleteFieldWork, evaluateGeofence, normalizeFieldCheckinSettings, verifyCustomerSignoff } from './fieldCheckin';
const site = { lat: 32.8872, lon: 13.1913 }, now = new Date('2026-12-06T12:00:00Z');
const fix = (dLat: number, extra = {}) => ({ lat: site.lat + dLat, lon: site.lon, accuracy_m: 10, captured_at: now.toISOString(), ...extra });
describe('GAP2-11 geofenced crew check-in + customer sign-off', () => {
  it('settings default to the QC geofence radius and clamp to range', () => {
    expect(normalizeFieldCheckinSettings().geofence_radius_m).toBe(300);
    expect(normalizeFieldCheckinSettings({ geofence_radius_m: 10 }).geofence_radius_m).toBe(50);
    expect(normalizeFieldCheckinSettings({ geofence_radius_m: 99999 }).geofence_radius_m).toBe(5000);
  });
  it('inside passes; outside, stale, inaccurate and no-GPS fail', () => {
    expect(evaluateGeofence(site, fix(0.0005), {}, now)).toMatchObject({ result: 'inside', ok: true });
    expect(evaluateGeofence(site, fix(0.01), {}, now)).toMatchObject({ result: 'outside', ok: false });
    expect(evaluateGeofence(site, fix(0, { captured_at: '2026-12-06T11:00:00Z' }), {}, now).result).toBe('stale');
    expect(evaluateGeofence(site, fix(0, { accuracy_m: 500 }), {}, now).result).toBe('inaccurate');
    expect(evaluateGeofence(null, fix(0), {}, now).result).toBe('no_gps');
  });
  it('check-in needs crew and geofence, or a reasoned outside override', () => {
    const base = { site_id: 's1', crew_member_ids: ['u1', 'u1'], site, fix: fix(0.0005) };
    expect(buildCrewCheckin(base, {}, now)).toMatchObject({ ok: true, payload: { kind: 'crew_checkin', crew_member_ids: ['u1'] } });
    expect(buildCrewCheckin({ ...base, crew_member_ids: [] }, {}, now).errors).toContain('crew_required');
    expect(buildCrewCheckin({ ...base, fix: fix(0.01) }, {}, now).ok).toBe(false);
    expect(buildCrewCheckin({ ...base, fix: fix(0.01), override_reason: 'site point wrong' }, {}, now).ok).toBe(true);
  });
  it('sign-off verifies identity fields, typed signature and consent; completion needs both gates', () => {
    const good = { site_id: 's1', customer_name: 'Sara Ali', customer_company: 'Customer Co', customer_role: 'Site manager', typed_signature: ' sara  ali ', consent: true, work_summary: 'Snag fixed and inspected' };
    const signoff = verifyCustomerSignoff(good, {}, now);
    expect(signoff).toMatchObject({ ok: true, payload: { kind: 'customer_signoff' } });
    expect(verifyCustomerSignoff({ ...good, typed_signature: 'Other' }, {}, now).errors).toContain('typed_signature_mismatch');
    expect(verifyCustomerSignoff({ ...good, consent: false }, {}, now).errors).toContain('consent_required');
    const checkin = buildCrewCheckin({ site_id: 's1', crew_member_ids: ['u1'], site, fix: fix(0) }, {}, now);
    expect(canCompleteFieldWork(checkin, signoff).ok).toBe(true);
    expect(canCompleteFieldWork(checkin, null).errors).toContain('customer_signoff_required');
    expect(canCompleteFieldWork(null, signoff).errors).toContain('crew_checkin_required');
  });
});
