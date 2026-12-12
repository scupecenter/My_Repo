import { describe, expect, it } from 'vitest';
import { attendanceConfigSchema, attendancePunchSchema } from '../src/attendance/attendance.service';

/** Server acceptance of the mobile punch body: reason, captured_at and the idempotent client_action_id. */
describe('attendance punch body', () => {
  const base = { site_id: '00000000-0000-4000-8000-0000000000a1', latitude: 32.8872, longitude: 13.1913, accuracy_m: 8 };

  it('accepts an off-site punch with reason, captured_at and client_action_id', () => {
    const b = attendancePunchSchema.parse({ ...base, reason: '  client site visit  ', captured_at: '2026-12-12T10:00:00+02:00', client_action_id: 'act-1234_abcd:1' });
    expect(b.reason).toBe('client site visit');
    expect(b.captured_at).toBe('2026-12-12T10:00:00+02:00');
    expect(b.client_action_id).toBe('act-1234_abcd:1');
  });

  it('accepts a clock-in from another place: no site_id, with a reason', () => {
    const elsewhere = { latitude: base.latitude, longitude: base.longitude, accuracy_m: base.accuracy_m };
    const b = attendancePunchSchema.parse({ ...elsewhere, reason: 'client office', captured_at: '2026-12-12T10:00:00+02:00', client_action_id: 'act-elsewhere-1' });
    expect(b.site_id).toBeUndefined();
    expect(b.reason).toBe('client office');
  });

  it('still accepts the plain on-site body', () => {
    expect(attendancePunchSchema.parse(base).latitude).toBe(base.latitude);
  });

  it('refuses a short reason, a bad captured_at and a bad client_action_id', () => {
    expect(() => attendancePunchSchema.parse({ ...base, reason: 'no' })).toThrow();
    expect(() => attendancePunchSchema.parse({ ...base, captured_at: 'yesterday' })).toThrow();
    expect(() => attendancePunchSchema.parse({ ...base, client_action_id: 'x' })).toThrow();
    expect(() => attendancePunchSchema.parse({ ...base, client_action_id: 'has spaces in it' })).toThrow();
    expect(() => attendancePunchSchema.parse({ ...base, extra: 1 })).toThrow();
  });
});

describe('attendance config body', () => {
  it('accepts the complete settings an admin activates from the screen', () => {
    const c = attendanceConfigSchema.parse({
      enabled: true, clock_in_enabled: true, clock_out_enabled: true, radius_m: 50, beyond_radius: 'mark_off_site', off_site_clock_enabled: true,
      off_site_approval: true, off_site_reason_required: true, accuracy_floor_m: 100,
      offline_queue_enabled: true, offline_max_age_hours: 72, captured_at_future_tolerance_min: 5,
      notifications_enabled: true, notify_approver_on_off_site: true, notify_employee_on_decision: true,
      audit_enabled: true, reason: 'activate GPS attendance',
    });
    expect(c.offline_max_age_hours).toBe(72);
  });

  it('audit cannot be weakened and the offline bounds hold', () => {
    expect(() => attendanceConfigSchema.parse({ audit_enabled: false, reason: 'turn audit off' })).toThrow();
    expect(() => attendanceConfigSchema.parse({ offline_max_age_hours: 999, reason: 'too long' })).toThrow();
    expect(() => attendanceConfigSchema.parse({ captured_at_future_tolerance_min: 61, reason: 'too wide' })).toThrow();
  });
});
