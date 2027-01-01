import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { connectorTemplate, templateMissing } from '../src/integrations/framework/connector-templates';
import {
  buildJitsiMeeting, buildViberMessage, buildWebexMeeting, createWebexMeeting,
  jitsiDomain, jitsiJwt, jitsiMissing, parseProviderJson, probeViber, probeWebex, sendViberMessage,
  verifyViberSignature, viberMissing, webexMissing, type ProviderTransport,
} from '../src/integrations/viber-webex-jitsi';

/** connectors69 rows 9 + 17: Viber send/webhook, Webex + Jitsi meetings (mock HTTP). */
function mockTransport(reply: { status: number; json: Record<string, unknown> }) {
  const calls: { url: string; method: string; headers: Record<string, string>; body?: string }[] = [];
  const transport: ProviderTransport = async (url, init) => {
    calls.push({ url, ...init });
    return reply;
  };
  return { calls, transport };
}

describe('provider response parsing', () => {
  it('parses JSON objects, keeps empty bodies empty, surfaces non-JSON instead of dropping it', () => {
    expect(parseProviderJson(Buffer.from('{"status":0}'))).toEqual({ status: 0 });
    expect(parseProviderJson('')).toEqual({});
    expect(parseProviderJson('  ')).toEqual({});
    const html = parseProviderJson('<html><title>Jitsi Meet</title></html>');
    expect(html.unparsed_body).toContain('Jitsi Meet');
    expect(typeof html.parse_error).toBe('string');
    expect(parseProviderJson('[1,2]')).toEqual({ value: [1, 2] });
  });
});

describe('viber connector', () => {
  it('names missing activation fields and builds the Bot API body', () => {
    expect(viberMissing({}, null)).toEqual(['sender_name', 'auth_token']);
    expect(viberMissing({ sender_name: 'EPM' }, 'tok')).toEqual([]);
    expect(buildViberMessage({ sender_name: 'EPM Alerts' }, 'user-1', 'hello')).toEqual({
      receiver: 'user-1', min_api_version: 1, sender: { name: 'EPM Alerts' },
      tracking_data: 'connectors69', type: 'text', text: 'hello',
    });
  });

  it('sends through chatapi.viber.com/pa/send_message with the sealed token header only', async () => {
    const { calls, transport } = mockTransport({ status: 200, json: { status: 0, message_token: 12345 } });
    const sent = await sendViberMessage(transport, { sender_name: 'EPM' }, 'secret-token', 'user-1', 'hi');
    expect(sent).toEqual({ message_token: '12345' });
    expect(calls[0]?.url).toBe('https://chatapi.viber.com/pa/send_message');
    expect(calls[0]?.headers['X-Viber-Auth-Token']).toBe('secret-token');
    expect(calls[0]?.body).not.toContain('secret-token');
  });

  it('fails clearly on a Viber refusal and probes get_account_info', async () => {
    const bad = mockTransport({ status: 200, json: { status: 5, status_message: 'receiver not subscribed' } });
    await expect(sendViberMessage(bad.transport, { sender_name: 'EPM' }, 'tok', 'u', 'hi'))
      .rejects.toThrow('receiver not subscribed');
    const ok = mockTransport({ status: 200, json: { status: 0, name: 'EPM Bot' } });
    expect(await probeViber(ok.transport, 'tok')).toEqual({ name: 'EPM Bot' });
    expect(ok.calls[0]?.url).toBe('https://chatapi.viber.com/pa/get_account_info');
  });

  it('verifies the webhook HMAC signature in constant time shape', () => {
    const raw = Buffer.from(JSON.stringify({ event: 'message' }), 'utf8');
    const sig = createHmac('sha256', 'auth-token').update(raw).digest('hex');
    expect(verifyViberSignature('auth-token', sig, raw)).toBe(true);
    expect(verifyViberSignature('auth-token', sig, Buffer.from('{}'))).toBe(false);
    expect(verifyViberSignature('other', sig, raw)).toBe(false);
    expect(verifyViberSignature('auth-token', undefined, raw)).toBe(false);
    expect(verifyViberSignature('auth-token', 'zz', raw)).toBe(false);
  });
});

describe('webex connector', () => {
  const config = { host_email: 'host@example.com', timezone: 'Africa/Tripoli' };
  const meeting = {
    title: 'Site review', starts_at: '2027-01-02T10:00:00Z',
    ends_at: '2027-01-02T11:00:00Z', invitees: ['a@example.com'],
  };

  it('names missing fields and builds the meetings body', () => {
    expect(webexMissing({}, null)).toEqual(['host_email', 'access_token']);
    expect(webexMissing(config, 'tok')).toEqual([]);
    expect(buildWebexMeeting(config, meeting)).toMatchObject({
      title: 'Site review', hostEmail: 'host@example.com', timezone: 'Africa/Tripoli',
      invitees: [{ email: 'a@example.com', coHost: false }],
    });
  });

  it('creates a meeting through webexapis.com/v1/meetings with the sealed bearer token', async () => {
    const { calls, transport } = mockTransport({
      status: 200,
      json: { id: 'm1', webLink: 'https://example.webex.com/meet/abc', meetingNumber: '123' },
    });
    const made = await createWebexMeeting(transport, config, 'secret-token', meeting);
    expect(made).toEqual({ meeting_id: 'm1', join_url: 'https://example.webex.com/meet/abc', meeting_number: '123' });
    expect(calls[0]?.url).toBe('https://webexapis.com/v1/meetings');
    expect(calls[0]?.headers.authorization).toBe('Bearer secret-token');
    expect(calls[0]?.body).not.toContain('secret-token');
  });

  it('never fabricates a link on refusal and probes people/me', async () => {
    const bad = mockTransport({ status: 401, json: { message: 'Unauthorized' } });
    await expect(createWebexMeeting(bad.transport, config, 'tok', meeting)).rejects.toThrow('Unauthorized');
    const ok = mockTransport({ status: 200, json: { emails: ['host@example.com'] } });
    expect(await probeWebex(ok.transport, 'tok')).toEqual({ email: 'host@example.com' });
    expect(ok.calls[0]?.url).toBe('https://webexapis.com/v1/people/me');
  });
});

describe('jitsi connector', () => {
  it('uses the configured https domain (cloud or self-hosted) and refuses others', () => {
    expect(jitsiDomain({})).toBe('https://meet.jit.si');
    expect(jitsiDomain({ base_url: 'https://meet.example.com/' })).toBe('https://meet.example.com');
    expect(jitsiDomain({ base_url: 'http://meet.example.com' })).toBeNull();
    expect(jitsiMissing({ base_url: 'not a url' })).toEqual(['base_url']);
    expect(jitsiMissing({ base_url: 'https://meet.example.com' })).toEqual([]);
  });

  it('builds a plain room link on an open deployment', () => {
    expect(buildJitsiMeeting({ base_url: 'https://meet.example.com', room_prefix: 'epm' }, null, undefined, 'Site Review!'))
      .toEqual({ room: 'epm-Site-Review', join_url: 'https://meet.example.com/epm-Site-Review', jwt: false });
    expect(buildJitsiMeeting({}, null, 'my-room_1', 'x').join_url).toBe('https://meet.jit.si/my-room_1');
  });

  it('signs a room-bound HS256 JWT when the sealed app secret is configured', () => {
    const config = { base_url: 'https://meet.example.com', app_id: 'epm-app' };
    const made = buildJitsiMeeting(config, 'app-secret', 'room-1', 'x');
    expect(made.jwt).toBe(true);
    const token = made.join_url.split('?jwt=')[1] as string;
    const [header, payload, sig] = token.split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(header, 'base64url').toString('utf8'))).toEqual({ alg: 'HS256', typ: 'JWT' });
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(claims).toMatchObject({ iss: 'epm-app', aud: 'epm-app', sub: 'meet.example.com', room: 'room-1' });
    const expectSig = createHmac('sha256', 'app-secret').update(`${header}.${payload}`).digest('base64url');
    expect(sig).toBe(expectSig);
    expect(jitsiJwt(config, 'app-secret', 'room-1', 0).split('.')).toHaveLength(3);
    expect(made.join_url).not.toContain('app-secret');
  });
});

describe('connector templates', () => {
  it('registers viber/webex/jitsi with AR/EN labels, secrets and smoke checks', () => {
    for (const key of ['viber', 'webex', 'jitsi']) {
      const t = connectorTemplate(key);
      expect(t, key).not.toBeNull();
      expect(t?.label_ar).toBeTruthy();
      expect(t?.label_en).toBeTruthy();
      expect(t?.default_enabled).toBe(false);
      expect(t?.smoke_checks).toEqual(['settings_complete', 'connection']);
      expect(t?.runtime?.settings_route).toBe(`/settings/integrations/connections/${key}`);
    }
    expect(connectorTemplate('viber')?.secret_fields).toEqual(['auth_token']);
    expect(connectorTemplate('webex')?.secret_fields).toEqual(['access_token']);
    expect(connectorTemplate('jitsi')?.deployment_modes).toEqual(['cloud', 'self_hosted']);
    // Jitsi activates without the optional JWT secret; Viber/Webex cannot.
    expect(templateMissing(connectorTemplate('jitsi')!, { base_url: 'https://meet.jit.si' }, [])).toEqual([]);
    expect(templateMissing(connectorTemplate('viber')!, { sender_name: 'EPM' }, [])).toEqual(['auth_token']);
    expect(templateMissing(connectorTemplate('webex')!, { host_email: 'h@example.com' }, [])).toEqual(['access_token']);
  });
});

describe('viber webhook connection read failure is explicit, never swallowed', () => {
  it('rethrows a DB/read failure and answers 401 only on not_found', () => {
    const src = readFileSync(join(__dirname, '..', 'src', 'integrations', 'framework',
      'integration-framework.service.ts'), 'utf8');
    const at = src.indexOf('async viberWebhook');
    const body = src.slice(at, src.indexOf('async webexMeetingCreate', at));
    // not_found (unconfigured) is the only error kept as null -> 401 below;
    // any other error, e.g. a DB failure, is rethrown and propagates.
    expect(body).toContain("e.code !== 'not_found') throw e;");
    expect(body).toContain('c = null;');
    expect(body).toContain("new ProblemException(401, 'unauthenticated'");
    expect(body).not.toMatch(/connectionFor\('viber', true\)\.catch/);
  });
});

describe('connectors69 doors reuse existing routes (engines guard 10)', () => {
  it('dispatches provider actions through the test door and viber webhook through sync webhook', () => {
    const svc = readFileSync(join(__dirname, '..', 'src', 'integrations', 'framework',
      'integration-framework.service.ts'), 'utf8');
    expect(svc).toContain("key === 'viber' && action === 'message'");
    expect(svc).toContain("key === 'webex' && action === 'meeting'");
    expect(svc).toContain("key === 'jitsi' && action === 'meeting'");
    const ext = readFileSync(join(__dirname, '..', 'src', 'integrations',
      'external-integrations.controller.ts'), 'utf8');
    expect(ext).toContain("kind === 'viber'");
    expect(ext).toContain('x-viber-content-signature');
    const settings = readFileSync(join(__dirname, '..', 'src', 'settings',
      'integration-framework.controller.ts'), 'utf8');
    expect(settings).not.toContain("viber/messages");
    expect(settings).not.toContain("webex/meetings");
    expect(settings).not.toContain("jitsi/meetings");
  });
});
