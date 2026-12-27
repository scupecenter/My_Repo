import { describe, expect, it } from 'vitest';
import {
  activationProof, activationProofValid, collectPages, connectorMobileStatus,
  connectorPackage, connectorReportRows, extraMessagingListRequest,
  extraMessagingMissing, extraMessagingPage, extraMessagingSendRequest,
  extraMessagingTestRequest, nextCursorOf, redactForLog, retryDecision, withoutActivationProof,
  applyFieldMapping, conflictDecision, conflictPolicyOf, externalMessageId, inboundDedupeKey,
  CONNECTOR_CATALOG_TAB, CONNECTOR_PACKAGES, EXTRA_MESSAGING_SPECS,
  connectorDeliveryDedupe, connectorDeliveryStatus,
} from '../src/integrations/framework/connector-package';
import {
  googleMeetPushNotification, googleMeetWatchRenewalDue, googleMeetWatchRequest,
  googleMeetWatchStopRequest,
} from '../src/integrations/google-meet';
const key = Buffer.alloc(32, 3);
describe('connector packages 2/3/4/51 (Teams/Zoom/Meet/extra messaging)', () => {
  it('catalogue OFF by default with native pagination styles', () => {
    expect(connectorPackage('teams')!.pagination).toBe('nextLink');
    expect(connectorPackage('zoom')!.pagination).toBe('next_page_token');
    expect(connectorPackage('google_meet')!.pagination).toBe('nextPageToken');
    expect(CONNECTOR_PACKAGES.filter((x) => x.packageNo === 51)).toHaveLength(7);
    expect(connectorPackage('extra_jitsi')!.nativeFeatures).toContain('jwt_join');
    expect(connectorPackage('extra_viber')!.nativeFeatures).toContain('broadcast_message');
    expect(connectorPackage('extra_signal')!.nativeFeatures).toContain('receive_messages');
    for (const k of CONNECTOR_PACKAGES.map((x) => x.key)) {
      expect(connectorPackage(k)!.defaultEnabled).toBe(false);
      expect(connectorPackage(k)!.labelAr.length).toBeGreaterThan(0);
    }
  });
  it('native pagination tokens are extracted per provider and followed deduped', async () => {
    expect(nextCursorOf('nextLink', { '@odata.nextLink': 'https://graph.microsoft.com/v1.0/x?$skiptoken=2' })).toContain('skiptoken');
    expect(nextCursorOf('next_page_token', { next_page_token: 'z2' })).toBe('z2');
    expect(nextCursorOf('nextPageToken', { nextPageToken: 'g2' })).toBe('g2');
    const r = await collectPages(async (c) => c
      ? { items: [{ id: 'b' }], next: null }
      : { items: [{ id: 'a' }, { id: 'b' }], next: 'n2' }, (i) => i.id);
    expect(r.items.map((i) => i.id)).toEqual(['a', 'b']);
    let page = 0;
    const many = await collectPages(async () => {
      page += 1;
      return { items: [{ id: String(page) }], next: page < 600 ? String(page) : null };
    }, (i) => i.id);
    expect(many.items).toHaveLength(600);
    expect(many.truncated).toBe(false);
  });
  it('test fingerprint proof binds exact config+secret; report/mobile carry no secret', () => {
    const cfg = { channel: '#general' };
    const proof = activationProof(key, 'teams', cfg, 'sealed-envelope', Date.now() + 60_000);
    expect(activationProofValid(key, proof, 'teams', cfg, 'sealed-envelope')).toBe(true);
    expect(activationProofValid(key, proof, 'teams', cfg, 'other')).toBe(false);
    expect(activationProofValid(key, proof, 'teams', { channel: '#other' }, 'sealed-envelope')).toBe(false);
    expect(withoutActivationProof({ ...cfg, _activation_proof: proof })).toEqual(cfg);
    const rows = connectorReportRows({ teams: { enabled: true, lastTestOk: true, deadLetters: 1 } });
    expect(rows.find((r) => r.key === 'teams')!.dead_letters).toBe(1);
    expect(JSON.stringify(connectorMobileStatus({}, 'ar'))).not.toMatch(/secret|token|proof/i);
  });
  it('extra messaging native requests per provider; incomplete never sends', () => {
    const discord = extraMessagingSendRequest(
      { messaging_provider: 'discord', channel_id: '123' },
      { bot_token: 'b', webhook_secret: 'w' }, 'Hi', 'there');
    expect(discord!.url).toBe('https://discord.com/api/v10/channels/123/messages');
    expect(discord!.headers.Authorization).toBe('Bot b');
    expect(extraMessagingSendRequest({ messaging_provider: 'discord' }, {}, 'Hi', '')).toBeNull();
    expect(extraMessagingMissing({ messaging_provider: 'signal', server_url: 'https://signal.example.com' }, {}))
      .toEqual(['sender', 'channel', 'auth_token', 'webhook_secret']);
    const jitsi = extraMessagingSendRequest(
      { messaging_provider: 'jitsi', server_url: 'https://meet.example.com/', room_id: 'room1', app_id: 'app' },
      { jwt_secret: 's', webhook_secret: 'w' }, 'Ops', '');
    expect(jitsi!.url).toContain('https://meet.example.com/room1?jwt=');
    const viber = extraMessagingTestRequest(
      { messaging_provider: 'viber', channel: 'u1', sender: 'Ops' }, { auth_token: 'a', webhook_secret: 'w' });
    expect(viber!.url).toContain('get_account_info');
    expect(extraMessagingListRequest(
      { messaging_provider: 'viber', channel: 'u1', sender: 'Ops' }, { auth_token: 'a', webhook_secret: 'w' }, null)!.url)
      .toContain('get_online');
    expect(extraMessagingListRequest(
      { messaging_provider: 'signal', server_url: 'https://signal.example.com', sender: '+1', channel: 'g1' },
      { auth_token: 'a', webhook_secret: 'w' }, null)!.url).toContain('/v1/receive/');
    expect(extraMessagingListRequest(
      { messaging_provider: 'jitsi', server_url: 'https://meet.example.com', room_id: 'r1' },
      { jwt_secret: 's', webhook_secret: 'w' }, null)).toBeNull(); // webhook inbound
    const page = extraMessagingPage('webex', { items: [{ id: '1' }] },
      '<https://webexapis.com/v1/messages?cursor=2>; rel="next"');
    expect(page.next).toContain('cursor=2');
    const rocket = extraMessagingPage('rocket_chat',
      { messages: [{ _id: 'a' }], total: 3, offset: 0 });
    expect(rocket.next).toBe('1');
  });
  it('field mapping (custom fields) and conflict policy decide every sync door', () => {
    expect(applyFieldMapping({ summary: 'S', description: 'D', organizer: { email: 'a@b' } },
      { summary: 'description', organizer_email: 'organizer.email' }))
      .toMatchObject({ summary: 'D', organizer_email: 'a@b' });
    expect(applyFieldMapping({ a: 1 }, { x: '__proto__.polluted' })).toEqual({ a: 1 });
    expect(conflictPolicyOf({})).toBe('manual');
    expect(conflictDecision('manual', true)).toBe('skip');
    expect(conflictDecision('local_wins', true)).toBe('skip');
    expect(conflictDecision('external_wins', true)).toBe('apply');
    expect(conflictDecision('manual', false)).toBe('apply');
  });
  it('Zoom/Google Meet fingerprint gate proof binds kind+config+secret and expires', () => {
    for (const kind of ['zoom', 'google_meet']) {
      const cfg = { account_id: 'a1' };
      const proof = activationProof(key, kind, cfg, 'sealed', Date.now() + 60_000);
      expect(activationProofValid(key, proof, kind, cfg, 'sealed')).toBe(true);
      expect(activationProofValid(key, proof, kind === 'zoom' ? 'google_meet' : 'zoom', cfg, 'sealed')).toBe(false);
      expect(activationProofValid(key, proof, kind, { account_id: 'a2' }, 'sealed')).toBe(false);
      expect(activationProofValid(key, proof, kind, cfg, 'rotated')).toBe(false);
      const expired = activationProof(key, kind, cfg, 'sealed', Date.now() - 1);
      expect(activationProofValid(key, expired, kind, cfg, 'sealed')).toBe(false);
    }
  });
  it('Teams/51 inbound identity + external_wins re-applies edited copy only', () => {
    expect(externalMessageId({ message_id: 'm1' })).toBe('m1');
    expect(externalMessageId({ external_id: 42 })).toBe('42');
    expect(externalMessageId({ id: 'x'.repeat(300) })).toBeNull();
    expect(externalMessageId({})).toBeNull();
    // 51: identical replay dedupes under every policy; an edited copy gets a
    // fresh dedupe key (re-emitted) only under external_wins.
    expect(inboundDedupeKey('external_wins', 'extra_messaging:discord:m1', 'hashA'))
      .toBe('extra_messaging:discord:m1:hashA');
    expect(inboundDedupeKey('external_wins', 'extra_messaging:discord:m1', 'hashA'))
      .toBe(inboundDedupeKey('external_wins', 'extra_messaging:discord:m1', 'hashA'));
    expect(inboundDedupeKey('manual', 'extra_messaging:discord:m1', 'hashB'))
      .toBe('extra_messaging:discord:m1');
    expect(inboundDedupeKey('local_wins', 'extra_messaging:discord:m1', 'hashB'))
      .toBe('extra_messaging:discord:m1');
  });
  it('catalogue tab 2, settings/report keys and one outbox for every package', () => {
    expect(CONNECTOR_CATALOG_TAB).toMatchObject({ tab: 2, key: 'messaging', defaultEnabled: false });
    expect(CONNECTOR_CATALOG_TAB.labelAr.length).toBeGreaterThan(0);
    for (const p of CONNECTOR_PACKAGES) {
      expect(p.tab).toBe(2);
      expect(p.defaultEnabled).toBe(false);
      expect(p.settingsKey).toMatch(/^integrations\./);
      expect(p.reportKey).toMatch(/^connector_/);
      expect(p.outbox).toBe('automation_event_outbox');
      expect(p.labelAr.length).toBeGreaterThan(0);
      expect(p.labelEn.length).toBeGreaterThan(0);
    }
    for (const spec of Object.values(EXTRA_MESSAGING_SPECS)) {
      expect(spec.pagination).not.toBe('none');
      expect(spec.host).toBeTruthy();
      expect(spec.labelAr.length).toBeGreaterThan(0);
    }
    expect(connectorDeliveryStatus({ http: 200, attempt: 1 })).toBe('done');
    expect(connectorDeliveryStatus({ http: 503, attempt: 1 })).toBe('pending');
    expect(connectorDeliveryStatus({ http: 503, attempt: 5 })).toBe('dead');
    expect(connectorDeliveryStatus({ http: 400, attempt: 1 })).toBe('dead');
    expect(connectorDeliveryDedupe('zoom', 'queue_processed', 'q1'))
      .toBe('zoom:queue_processed:q1');
    const rows = connectorReportRows({});
    expect(rows.every((r) => r.tab === 2 && r.outbox === 'automation_event_outbox')).toBe(true);
  });
  it('Google Meet Watch/Push builders, dedupe and renewal', () => {
    const w = googleMeetWatchRequest(
      { calendar_id: 'primary', webhook_notification_url: 'https://example.com/api/integrations/google-meet/push' },
      'chan1', 'tok');
    expect(w!.url).toContain('/events/watch');
    expect(JSON.parse(w!.body)).toMatchObject({ id: 'chan1', type: 'web_hook', token: 'tok' });
    expect(googleMeetWatchRequest({ calendar_id: 'primary' }, 'c', 't')).toBeNull();
    expect(googleMeetWatchStopRequest('res1', 'chan1')!.url).toContain('/channels/stop');
    const push = googleMeetPushNotification({
      'x-goog-channel-id': 'chan1', 'x-goog-resource-id': 'res1',
      'x-goog-message-number': '7', 'x-goog-resource-state': 'exists',
      'x-goog-channel-token': 'tok',
    });
    expect(push!.dedupe).toBe('google_meet:push:res1:7');
    expect(googleMeetPushNotification({})).toBeNull();
    expect(googleMeetWatchRenewalDue(null)).toBe(true);
    expect(googleMeetWatchRenewalDue(Date.now() + 48 * 3600 * 1000)).toBe(false);
  });
  it('retry/DLQ classification and log redaction carry no secret', () => {
    expect(retryDecision({ http: 429, attempt: 1, retryAfterSeconds: 7 }))
      .toEqual({ action: 'retry', delaySeconds: 7 });
    expect(retryDecision({ http: 503, attempt: 5 }).action).toBe('dead_letter');
    expect(retryDecision({ http: 400, attempt: 1 }).action).toBe('permanent');
    expect(redactForLog({ provider: 'discord', nested: { auth_token: 'x' } }))
      .toEqual({ provider: 'discord', nested: {} });
  });
});
