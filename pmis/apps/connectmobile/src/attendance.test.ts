import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveConnectMobileSettings } from './settings.js';
import { canQueueOffline } from './sync.js';
import {
  ATTENDANCE_LABELS,
  attendanceNotifications,
  buildPunchAction,
  distanceM,
  evaluatePunch,
  punchQueueable,
  punchSendOutcome,
  type AttendanceSiteRef,
  type GpsReading,
  type ServerAttendanceConfig,
} from './attendance.js';

// Fake coordinates only: a site at 0,0, a reading ~11 m away and one ~1.1 km away.
const SITE: AttendanceSiteRef = {
  siteId: '00000000-0000-4000-8000-000000000001', siteCode: 'FAKE-1',
  latitude: 0, longitude: 0, radiusM: 50, canClock: true, reason: null,
};
const NEAR: GpsReading = { latitude: 0.0001, longitude: 0, accuracyM: 10, capturedAt: '2026-12-12T08:00:00Z' };
const FAR: GpsReading = { latitude: 0.01, longitude: 0, accuracyM: 10, capturedAt: '2026-12-12T08:00:00Z' };
const SERVER: ServerAttendanceConfig = {
  enabled: true, radius_m: 50, site_radius: {}, beyond_radius: 'mark_off_site',
  off_site_clock_enabled: true, off_site_approval: true, accuracy_floor_m: 100,
};
const ON = resolveConnectMobileSettings({ enabled: true, attendance: { enabled: true } });
const OFFSITE = resolveConnectMobileSettings({ enabled: true, attendance: { enabled: true, offSiteClockEnabled: true } });

test('attendance defaults: off, off-site off, radius 50, accuracy 100, locked audit/central/permissions', () => {
  const s = resolveConnectMobileSettings(null);
  assert.equal(s.attendance.enabled, false);
  assert.equal(s.attendance.offSiteClockEnabled, false);
  assert.equal(s.attendance.radiusM, 50);
  assert.equal(s.attendance.accuracyThresholdM, 100);
  assert.equal(s.attendance.offSiteReasonRequired, true);
  assert.equal(s.attendance.offSiteApprovalRequired, true);
  assert.equal(s.attendance.centralUnitTopics, true);
  assert.equal(s.attendance.auditTrailEnabled, true);
  assert.equal(s.attendance.readPermissionKey, 'attendance.read');
  assert.equal(s.attendance.managePermissionKey, 'admin.settings');
  const weakened = resolveConnectMobileSettings({
    attendance: { radiusM: 99999, accuracyThresholdM: 1, centralUnitTopics: false, auditTrailEnabled: false, readPermissionKey: 'x' },
  });
  assert.equal(weakened.attendance.radiusM, 5000);
  assert.equal(weakened.attendance.accuracyThresholdM, 5);
  assert.equal(weakened.attendance.centralUnitTopics, true);
  assert.equal(weakened.attendance.auditTrailEnabled, true);
  assert.equal(weakened.attendance.readPermissionKey, 'attendance.read');
});

test('geofence: near punch allowed on site, far punch refused while off-site is off', () => {
  assert.ok(distanceM(0, 0, 0.0001, 0) < 50);
  assert.ok(distanceM(0, 0, 0.01, 0) > 1000);
  const near = evaluatePunch(ON, SERVER, 'clock_in', SITE, NEAR);
  assert.equal(near.allowed, true);
  assert.equal(near.onSite, true);
  assert.equal(near.approvalPending, false);
  const far = evaluatePunch(ON, SERVER, 'clock_in', SITE, FAR);
  assert.equal(far.allowed, false);
  assert.equal(far.refusal, 'outside_radius');
  assert.equal(far.onSite, false);
});

test('off-site / elsewhere: reason required, then allowed pending approval; server refuse wins', () => {
  const noReason = evaluatePunch(OFFSITE, SERVER, 'clock_in', SITE, FAR);
  assert.equal(noReason.allowed, false);
  assert.equal(noReason.refusal, 'reason_required');
  const withReason = evaluatePunch(OFFSITE, SERVER, 'clock_in', SITE, FAR, 'Client office visit');
  assert.equal(withReason.allowed, true);
  assert.equal(withReason.approvalPending, true);
  const elsewhere = evaluatePunch(OFFSITE, SERVER, 'clock_in', null, FAR, 'Working from the depot');
  assert.equal(elsewhere.allowed, true);
  assert.equal(elsewhere.onSite, false);
  assert.equal(elsewhere.distanceM, null);
  assert.equal(elsewhere.requiresReason, true);
  assert.equal(elsewhere.approvalPending, true);
  const elsewhereNoReason = evaluatePunch(OFFSITE, SERVER, 'clock_in', null, FAR);
  assert.equal(elsewhereNoReason.allowed, false);
  assert.equal(elsewhereNoReason.refusal, 'reason_required');
  const elsewhereServerOff = evaluatePunch(OFFSITE, { ...SERVER, off_site_clock_enabled: false }, 'clock_in', null, FAR, 'Working from the depot');
  assert.equal(elsewhereServerOff.allowed, false);
  assert.equal(elsewhereServerOff.refusal, 'off_site_disabled');
  const elsewhereAction = buildPunchAction({ kind: 'clock_in', site: null, reading: FAR, reason: 'Working from the depot', evaluation: elsewhere }, 'act-elsewhere');
  const elsewhereBody = (elsewhereAction.payload as { body: Record<string, unknown> }).body;
  assert.equal('site_id' in elsewhereBody, false);
  assert.equal(elsewhereBody.reason, 'Working from the depot');
  const serverRefuse = evaluatePunch(OFFSITE, { ...SERVER, beyond_radius: 'refuse' }, 'clock_in', SITE, FAR, 'Client office visit');
  assert.equal(serverRefuse.allowed, false);
  assert.equal(serverRefuse.refusal, 'outside_radius');
});

test('accuracy: weak reading refused at clock-in, clock-out never trapped', () => {
  const weak = { ...NEAR, accuracyM: 500 };
  const inn = evaluatePunch(ON, SERVER, 'clock_in', SITE, weak);
  assert.equal(inn.allowed, false);
  assert.equal(inn.refusal, 'accuracy_too_low');
  const out = evaluatePunch(ON, SERVER, 'clock_out', SITE, { ...FAR, accuracyM: 500 });
  assert.equal(out.allowed, true);
  assert.equal(out.onSite, null);
  const off = evaluatePunch(resolveConnectMobileSettings({ enabled: true }), SERVER, 'clock_in', SITE, NEAR);
  assert.equal(off.refusal, 'attendance_disabled');
  const serverOff = evaluatePunch(ON, { ...SERVER, enabled: false }, 'clock_in', SITE, NEAR);
  assert.equal(serverOff.refusal, 'server_disabled');
});

test('offline queue: punch action carries idempotency id, captured time and reason; approvals never queue', () => {
  const evaluation = evaluatePunch(OFFSITE, SERVER, 'clock_in', SITE, FAR, 'Client office visit');
  const action = buildPunchAction({ kind: 'clock_in', site: SITE, reading: FAR, reason: 'Client office visit', evaluation }, 'act-1');
  assert.equal(action.id, 'act-1');
  assert.equal(action.kind, 'attendance_clock_in');
  assert.equal(action.groupId, `attendance:${SITE.siteId}`);
  assert.equal(canQueueOffline(action.kind), true);
  assert.equal(canQueueOffline('approval_decide'), false);
  const payload = action.payload as { endpoint: string; body: Record<string, unknown> };
  assert.equal(payload.endpoint, '/me/attendance/clock-in');
  assert.equal(payload.body.site_id, SITE.siteId);
  assert.equal(payload.body.reason, 'Client office visit');
  assert.equal(payload.body.captured_at, FAR.capturedAt);
  assert.equal(payload.body.client_action_id, 'act-1');
  assert.deepEqual(punchQueueable(ON, '2026-12-12T08:00:00Z', '2026-12-12T09:00:00Z'), { ok: true });
  assert.deepEqual(punchQueueable(ON, '2026-12-01T08:00:00Z', '2026-12-12T09:00:00Z'), { ok: false, reason: 'too_old' });
  assert.deepEqual(punchSendOutcome(201), { kind: 'ok' });
  assert.deepEqual(punchSendOutcome(401), { kind: 'auth' });
  assert.equal(punchSendOutcome(422, 'outside_radius').kind, 'refused');
  assert.deepEqual(punchSendOutcome(503), { kind: 'retry' });
});

test('notifications via central unit kinds, ar/en labels complete', () => {
  assert.deepEqual(attendanceNotifications(ON, 'off_site_pending'), ['approval_due']);
  assert.deepEqual(attendanceNotifications(ON, 'decision'), ['system']);
  const muted = resolveConnectMobileSettings({ enabled: true, attendance: { enabled: true, notificationsEnabled: false } });
  assert.deepEqual(attendanceNotifications(muted, 'decision'), []);
  assert.deepEqual(Object.keys(ATTENDANCE_LABELS.ar).sort(), Object.keys(ATTENDANCE_LABELS.en).sort());
  assert.equal(ATTENDANCE_LABELS.en.clockIn, 'Clock in');
  assert.ok(ATTENDANCE_LABELS.ar.clockIn.length > 0);
});
