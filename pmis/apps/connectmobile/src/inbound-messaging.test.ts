import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  INBOUND_MESSAGING_ENDPOINTS, INBOUND_MESSAGING_LABELS, buildInboundMessagesRequest, buildInboundSettingsRequest,
  buildInboundReportRequest, buildInboundTestRequest, buildInboundWipeRequest, inboundMessagingSurface,
  inboundMessagingEnabled, type InboundMessagingState,
} from './inbound-messaging.js';

const OFF: InboundMessagingState = {
  enabled: false, smpp_host: null, smpp_tls: false, whatsapp_phone_number_id: null,
  allow_inbound_decisions: false, has_secret: {}, test_matches: false,
};

test('inbound mobile: OFF by default, test still runs before activation', () => {
  assert.equal(inboundMessagingEnabled(null), false);
  assert.equal(inboundMessagingEnabled(OFF), false);
  assert.equal(buildInboundTestRequest(OFF).path, '/notifications/inbound/test');
  assert.throws(() => buildInboundTestRequest(null), /inbound_off/);
});

test('inbound mobile: cursor pagination, report and wipe builders, no secret', () => {
  assert.equal(buildInboundMessagesRequest(50).path, '/notifications/inbound/messages?limit=50');
  const page = buildInboundMessagesRequest(500, '2026-12-27T00:00:00Z', '00000000-0000-4000-8000-000000000001');
  assert.ok(page.path.includes('limit=200'));
  assert.ok(page.path.includes('before_id='));
  assert.equal(buildInboundSettingsRequest().path, '/notifications/inbound/settings');
  assert.equal(buildInboundReportRequest().path, '/reports/ready/inbound_messaging/run');
  assert.equal(buildInboundWipeRequest('remove it all').body?.reason, 'remove it all');
  assert.throws(() => buildInboundWipeRequest('x'), /reason_required/);
  assert.equal(JSON.stringify(page).includes('secret'), false);
  assert.equal(INBOUND_MESSAGING_ENDPOINTS.whatsappWebhook, '/notifications/inbound/whatsapp');
  assert.ok(INBOUND_MESSAGING_LABELS.ar.title.length > 0);
  const surface = inboundMessagingSurface('ar');
  assert.equal(surface.routeId, 'inbound-messaging');
  assert.equal(surface.permissionKey, 'admin.settings');
  assert.equal(surface.labels.title, INBOUND_MESSAGING_LABELS.ar.title);
});
