import { describe, expect, it } from 'vitest';
import {
  activationProof, activationProofValid, collectPages, connectorMobileStatus,
  connectorPackage, connectorReportRows, extraMessagingListRequest,
  extraMessagingMissing, extraMessagingPage, extraMessagingSendRequest,
  extraMessagingTestRequest, nextCursorOf, redactForLog, retryDecision, withoutActivationProof,
  applyFieldMapping, conflictDecision, conflictPolicyOf, externalMessageId, inboundDedupeKey,
} from '../src/integrations/framework/connector-package';
const key = Buffer.alloc(32, 3);
describe('connector packages 2/3/4/51 (Teams/Zoom/Meet/extra messaging)', () => {
  it('catalogue OFF by default with native pagination styles', () => {
    expect(connectorPackage('teams')!.pagination).toBe('nextLink');
    expect(connectorPackage('zoom')!.pagination).toBe('next_page_token');
    expect(connectorPackage('google_meet')!.pagination).toBe('nextPageToken');
    expect(connectorPackage('extra_messaging')!.packageNo).toBe(51);
    expect(connectorPackage('extra_messaging')!.nativeFeatures).toEqual(
      ['discord', 'mattermost', 'rocket_chat', 'webex', 'jitsi', 'viber', 'signal']);
    for (const k of ['teams', 'zoom', 'google_meet', 'extra_messaging']) {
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
      { messaging_provider: 'discord', channel_id: '123' }, { bot_token: 'b' }, 'Hi', 'there');
    expect(discord!.url).toBe('https://discord.com/api/v10/channels/123/messages');
    expect(discord!.headers.Authorization).toBe('Bot b');
    expect(extraMessagingSendRequest({ messaging_provider: 'discord' }, {}, 'Hi', '')).toBeNull();
    expect(extraMessagingMissing({ messaging_provider: 'signal', server_url: 'https://signal.example.com' }, {}))
      .toEqual(['sender', 'channel']);
    const jitsi = extraMessagingSendRequest(
      { messaging_provider: 'jitsi', server_url: 'https://meet.example.com/', room_id: 'room1' }, {}, '', '');
    expect(jitsi!.url).toBe('https://meet.example.com/room1');
    const viber = extraMessagingTestRequest(
      { messaging_provider: 'viber', channel: 'u1', sender: 'Ops' }, { auth_token: 'a' });
    expect(viber!.url).toContain('get_account_info');
    expect(extraMessagingListRequest(
      { messaging_provider: 'viber', channel: 'u1', sender: 'Ops' }, { auth_token: 'a' }, null)).toBeNull();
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
  it('retry/DLQ classification and log redaction carry no secret', () => {
    expect(retryDecision({ http: 429, attempt: 1, retryAfterSeconds: 7 }))
      .toEqual({ action: 'retry', delaySeconds: 7 });
    expect(retryDecision({ http: 503, attempt: 5 }).action).toBe('dead_letter');
    expect(retryDecision({ http: 400, attempt: 1 }).action).toBe('permanent');
    expect(redactForLog({ provider: 'discord', nested: { auth_token: 'x' } }))
      .toEqual({ provider: 'discord', nested: {} });
  });
});
