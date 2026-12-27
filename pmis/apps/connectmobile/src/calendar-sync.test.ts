import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CALENDAR_SYNC_ENDPOINTS, CALENDAR_SYNC_LABELS, CALENDAR_SYNC_SURFACE,
  buildCalendarConnectRequest, buildCalendarDeleteRequest,
  buildCalendarDisconnectRequest, buildCalendarEventsRequest,
  buildCalendarPullRequest, buildCalendarReportRequest,
  buildCalendarSyncRequest, calendarSyncEnabled, evaluateCalendarConnect,
  type CalendarSyncState,
} from './calendar-sync.js';

const ON: CalendarSyncState = {
  enabled: true,
  providers: [{ provider: 'google', configured: true }, { provider: 'outlook', configured: false }],
  items: [{ id: 'c1', provider: 'google', calendar_id: 'primary', enabled: true }],
};
const OFF: CalendarSyncState = { ...ON, enabled: false };

test('calendar mobile: OFF by default and unknown state fail closed', () => {
  assert.equal(calendarSyncEnabled(null), false);
  assert.equal(calendarSyncEnabled(OFF), false);
  assert.equal(calendarSyncEnabled(ON), true);
  assert.equal(evaluateCalendarConnect(OFF, 'google').refusal, 'calendar_off');
  assert.equal(evaluateCalendarConnect(ON, 'outlook').refusal, 'provider_not_configured');
  assert.throws(() => buildCalendarSyncRequest(OFF, 'c1'), /calendar_off/);
});

test('calendar mobile: request builders carry no secret', () => {
  const connect = buildCalendarConnectRequest(ON, 'google');
  assert.equal(connect.path, '/me/calendar-sync/auth/google');
  assert.equal(buildCalendarSyncRequest(ON, 'c1').path, '/me/calendar-sync/connections/c1/sync');
  assert.equal(buildCalendarPullRequest('pull the shared calendar').body?.reason, 'pull the shared calendar');
  assert.equal(buildCalendarReportRequest().path, '/reports/ready/calendar_sync/run');
  assert.equal(buildCalendarDeleteRequest('remove it all').method, 'DELETE');
  assert.throws(() => buildCalendarDeleteRequest('x'), /reason_required/);
  for (const req of [connect, buildCalendarPullRequest('reason here')]) {
    assert.equal(JSON.stringify(req).includes('secret'), false);
  }
  assert.equal(buildCalendarDisconnectRequest('c1').method, 'DELETE');
  assert.equal(buildCalendarDisconnectRequest('c1').path, '/me/calendar-sync/connections/c1');
  assert.equal(buildCalendarEventsRequest().path, '/me/calendar-sync/events');
  assert.equal(CALENDAR_SYNC_SURFACE.route_id, 'calendar-sync');
  assert.equal(CALENDAR_SYNC_SURFACE.permission_key, 'admin.settings');
  assert.equal(CALENDAR_SYNC_SURFACE.labels.en.title, 'Calendar sync');
  assert.equal(CALENDAR_SYNC_ENDPOINTS.webhook, '/integrations/calendar/webhook');
  assert.ok(CALENDAR_SYNC_LABELS.ar.title.length > 0);
});
