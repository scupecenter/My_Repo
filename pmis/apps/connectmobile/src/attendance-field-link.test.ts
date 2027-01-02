import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildClockInFieldAction, evaluateFieldLink, FIELD_LINK_DEFAULTS } from './attendance-field-link.js';

const on = { ...FIELD_LINK_DEFAULTS, enabled: true };
const full = { siteId: 's1', taskId: 't1', ptwRecordId: 'p1', teamRecordId: 'tm1', ehsAttachmentId: 'a1', teamCount: 4 };

test('attendance field link is off by default and refuses while off (ISDP-07)', () => {
  assert.equal(FIELD_LINK_DEFAULTS.enabled, false);
  assert.deepEqual(evaluateFieldLink(FIELD_LINK_DEFAULTS, full), { allowed: false, refusal: 'disabled' });
});

test('attendance field link requires explicit task, Permit to Work, contractors team, EHS photo and team count once enabled', () => {
  assert.equal(evaluateFieldLink(on, { ...full, taskId: undefined }).refusal, 'task_required');
  assert.equal(evaluateFieldLink(on, { ...full, ptwRecordId: undefined }).refusal, 'ptw_required');
  assert.equal(evaluateFieldLink(on, { ...full, teamRecordId: undefined }).refusal, 'team_required');
  assert.equal(evaluateFieldLink(on, { ...full, ehsAttachmentId: undefined }).refusal, 'ehs_photo_required');
  assert.equal(evaluateFieldLink(on, { ...full, teamCount: undefined }).refusal, 'team_count_required');
  assert.equal(evaluateFieldLink(on, { ...full, teamCount: 101 }).refusal, 'team_count_range');
  assert.equal(evaluateFieldLink(on, full).allowed, true);
});

test('attendance field link queues one idempotent offline action for punch plus link', () => {
  const a = buildClockInFieldAction({ ...full, latitude: 32.9, longitude: 13.2, accuracyM: 8, capturedAt: '2026-12-15T08:00:00+02:00' }, 'act-punch-1', 'act-link-1');
  assert.equal(a.kind, 'attendance_clock_in_field');
  assert.equal(a.payload.endpoint, '/me/attendance/clock-in-field');
  assert.equal(a.payload.body.client_action_id, 'act-punch-1');
  assert.equal(a.payload.body.link_client_action_id, 'act-link-1');
  assert.equal(a.payload.body.team_count, 4);
  assert.equal(a.payload.body.source, 'offline');
});
