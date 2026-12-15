import { describe, expect, it } from 'vitest';
import { buildClockInFieldAction, evaluateFieldLink, FIELD_LINK_DEFAULTS } from './attendance-field-link.js';

describe('attendance field link (ISDP-07)', () => {
  const on = { ...FIELD_LINK_DEFAULTS, enabled: true };
  const full = { siteId: 's1', taskId: 't1', ptwRecordId: 'p1', teamRecordId: 'tm1', ehsAttachmentId: 'a1', teamCount: 4 };
  it('is off by default and refuses while off', () => {
    expect(FIELD_LINK_DEFAULTS.enabled).toBe(false);
    expect(evaluateFieldLink(FIELD_LINK_DEFAULTS, full)).toEqual({ allowed: false, refusal: 'disabled' });
  });
  it('requires explicit task, Permit to Work, contractors team, EHS photo and team count once enabled', () => {
    expect(evaluateFieldLink(on, { ...full, taskId: undefined }).refusal).toBe('task_required');
    expect(evaluateFieldLink(on, { ...full, ptwRecordId: undefined }).refusal).toBe('ptw_required');
    expect(evaluateFieldLink(on, { ...full, teamRecordId: undefined }).refusal).toBe('team_required');
    expect(evaluateFieldLink(on, { ...full, ehsAttachmentId: undefined }).refusal).toBe('ehs_photo_required');
    expect(evaluateFieldLink(on, { ...full, teamCount: undefined }).refusal).toBe('team_count_required');
    expect(evaluateFieldLink(on, { ...full, teamCount: 101 }).refusal).toBe('team_count_range');
    expect(evaluateFieldLink(on, full).allowed).toBe(true);
  });
  it('queues one idempotent offline action for punch plus link', () => {
    const a = buildClockInFieldAction({ ...full, latitude: 32.9, longitude: 13.2, accuracyM: 8, capturedAt: '2026-12-15T08:00:00+02:00' }, 'act-punch-1', 'act-link-1');
    expect(a.kind).toBe('attendance_clock_in_field');
    expect(a.payload.endpoint).toBe('/me/attendance/clock-in-field');
    expect(a.payload.body).toMatchObject({ client_action_id: 'act-punch-1', link_client_action_id: 'act-link-1', team_count: 4, source: 'offline' });
  });
});
