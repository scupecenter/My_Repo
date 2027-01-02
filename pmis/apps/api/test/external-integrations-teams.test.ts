import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import {
  adminApi, API, externalIntegrationsLock, grantProfile, loggedIn, makeUser,
  releaseExternalIntegrationsLock, resetExternalIntegrations, startApp, superDb, Api,
} from './helpers';
import { buildTeamsGraphEvent, teamsGraphMissing } from '../src/integrations/external-integrations.service';

// The service reaches Microsoft through the DNS-pinned outbound transport
// (pinnedFetch), never global fetch, so the fake Graph provider is installed
// at that transport seam. Inactive (handler null) the real transport runs
// unchanged, including every SSRF refusal the other tests rely on.
const fakeGraph = vi.hoisted(() => ({
  handler: null as null | ((url: string, method: string) => { status: number; body: string }),
}));
vi.mock('../src/integrations/pinned-https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/integrations/pinned-https')>();
  return {
    ...actual,
    checkWebhookUrl: async (raw: string) => (fakeGraph.handler ? null : actual.checkWebhookUrl(raw)),
    resolveWebhookUrl: async (raw: string) => (fakeGraph.handler
      ? { target: { url: new URL(raw), host: new URL(raw).hostname, addresses: [{ address: '93.184.216.34', family: 4 as const }] } }
      : actual.resolveWebhookUrl(raw)),
    requestPinnedHttpsBody: async (target: { url: URL }, opts: { method: string }) => {
      if (!fakeGraph.handler) return actual.requestPinnedHttpsBody(target as never, opts as never);
      const r = fakeGraph.handler(target.url.toString(), opts.method);
      return { status: r.status, body: Buffer.from(r.body, 'utf8') };
    },
  };
});

/** Team chat (migration 9619): off by default, admin-activated, HMAC inbound, dedup. */
let app: NestExpressApplication;
let db: Pg;
let lock: Pg;
let lockHeld = false;
let appStarted = false;
let dbStarted = false;
// Serialise on the external-integrations advisory lock and reset every kind on entry
// and exit: the suites share the global kind settings on one test database.
beforeAll(async () => {
  lock = await externalIntegrationsLock();
  lockHeld = true;
  app = await startApp();
  appStarted = true;
  db = await superDb();
  dbStarted = true;
  const { api } = await adminApi(app, db);
  await resetExternalIntegrations(api, reason);
}, 600_000);
afterAll(async () => {
  try {
    if (appStarted && dbStarted) {
      const { api } = await adminApi(app, db);
      await resetExternalIntegrations(api, reason);
    }
  } finally {
    if (appStarted) await app.close();
    if (dbStarted) await db.end();
    if (lockHeld) await releaseExternalIntegrationsLock(lock);
  }
});

const INBOUND_TOKEN = 'test-teams-inbound-token-0123456789';
const TAG = `${Date.now()}`;
const reason = 'team chat test';
const envelope = JSON.stringify({ webhook_url: 'https://127.0.0.1:1/hook', security_token: INBOUND_TOKEN });

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

function teamsWebhook(payload: Record<string, unknown>, token: string | null = INBOUND_TOKEN) {
  const raw = JSON.stringify(payload);
  const req = request(app.getHttpServer()).post(`${API}/integrations/teams/webhook`).set('Content-Type', 'application/json');
  if (token !== null) req.set('Authorization', `HMAC ${createHmac('sha256', token).update(raw).digest('base64')}`);
  return req.send(raw);
}

describe('team chat integration (9619)', () => {
  it('off refuses notify; enabling needs a channel and a secret; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/teams/notify',
      { event_type: 'task_created', title: 'Hello', reason })).status).toBe(403);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/teams/messages')).status).toBe(403);

    expect((await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config: {}, secret: envelope, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config: { channel: 'General' }, reason })).status).toBe(422);
    const saved = await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config: { channel: 'General', notify_on: ['task_created'] }, secret: envelope, reason });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(INBOUND_TOKEN);
  });

  it('notify refuses an event outside notify_on; a refused provider URL is recorded failed', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/teams/notify',
      { event_type: 'sla_breach', title: 'Breach', reason })).status).toBe(422);
    const posted = await api.call('post', '/settings/integrations/external/teams/notify',
      { event_type: 'task_created', title: 'Task created', text: 'A task was created.', reason });
    expect(posted.status).toBe(200);
    expect(posted.body.status).toBe('failed');
    expect(posted.body.note).toContain('refused');
  });

  it('inbound: unsigned is 401, bad signature is 401, a signed event is recorded once and a replay is a duplicate', async () => {
    const payload = { channel: 'General', event_type: 'message', title: 'Hi', text: `hello ${TAG}` };
    expect((await teamsWebhook(payload, null)).status).toBe(401);
    expect((await teamsWebhook(payload, 'wrong-token')).status).toBe(401);
    const first = await teamsWebhook(payload);
    expect(first.status).toBe(200);
    expect(first.body.duplicate).toBe(false);
    const replay = await teamsWebhook(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    const { api } = await adminApi(app, db);
    const list = await api.call('get', '/settings/integrations/external/teams/messages');
    expect(list.status).toBe(200);
    const inbound = (list.body.items as Record<string, unknown>[]).filter((m) => m.direction === 'inbound');
    expect(inbound.length).toBe(1);
    expect(inbound[0]?.status).toBe('processed');
  });

  it('graph helpers: event carries invitees and recording switches; missing names every gap', () => {
    const event = buildTeamsGraphEvent(
      { timezone: 'Africa/Tripoli', record_automatically: true, lobby_bypass: 'invited' },
      { title: 'Sync', body: 'Weekly', starts_at: '2027-02-02T09:00:00Z', ends_at: '2027-02-02T10:00:00Z', location: 'Room 1' },
      [
        { email: 'org@example.test', name: 'Org', role: 'organizer' },
        { email: 'a@example.test', name: 'A', role: 'required' },
        { email: 'b@example.test', name: 'B', role: 'optional' },
        { email: 'bad', name: 'Bad', role: 'required' },
      ],
    );
    expect(event.isOnlineMeeting).toBe(true);
    expect(event.onlineMeetingProvider).toBe('teamsForBusiness');
    expect((event.attendees as unknown[]).length).toBe(2);
    expect((event.onlineMeeting as Record<string, unknown>).recordAutomatically).toBe(true);
    expect(teamsGraphMissing({}, {})).toEqual(['graph_enabled', 'tenant_id', 'client_id', 'organizer_upn', 'client_secret']);
    expect(teamsGraphMissing(
      { graph_enabled: true, tenant_id: 'tenant-1', client_id: '11111111-1111-1111-1111-111111111111', organizer_upn: 'org@example.test' },
      { client_secret: 'secret-value' },
    )).toEqual([]);
  });

  it('graph activation refuses incomplete data naming each field; test-connection records the failure', async () => {
    const { api } = await adminApi(app, db);
    const bad = await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config: { channel: 'General', graph_enabled: true }, secret: envelope, reason });
    expect(bad.status).toBe(422);
    const saved = await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config: { channel: 'General', notify_on: ['task_created', 'meeting_created', 'meeting_decision'], post_decisions: true }, secret: envelope, reason });
    expect(saved.status).toBe(200);
    const v = await viewer();
    expect((await v.call('post', '/settings/integrations/external/teams/test-connection', { reason })).status).toBe(403);
    const test = await api.call('post', '/settings/integrations/external/teams/test-connection', { reason });
    expect(test.status).toBe(200);
    expect(test.body.ok).toBe(false);
    expect(test.body.missing).toContain('tenant_id');
    expect(test.body.missing).toContain('client_secret');
    const rows = await db.query(`SELECT count(*)::int AS n FROM teams_connection_tests WHERE ok = false`);
    expect(rows.rows[0].n).toBeGreaterThan(0);
  });

  it('a meeting decision queues a Teams event and dispatch records the provider refusal', async () => {
    const { api } = await adminApi(app, db);
    await db.query(`UPDATE settings SET value = '{"enabled":true,"allow_join_links":true,"allow_maybe":true,"minutes_edit":"organizer"}'::jsonb WHERE key = 'meetings.features'`);
    const other = await makeUser(db, { assigned: true });
    await db.query("UPDATE users SET status = 'active' WHERE id = $1", [other.id]);
    const created = await api.call('post', '/meetings', {
      title: `Teams decision ${TAG}`, starts_at: '2027-03-03T09:00:00Z', ends_at: '2027-03-03T10:00:00Z',
      provider: 'teams', participants: [{ user_id: other.id }],
    });
    expect(created.status).toBe(201);
    const meetingId = created.body.id as string;
    // Graph is not configured: creating the Teams meeting names the missing data, never guesses.
    const graphCreate = await api.call('post', `/settings/integrations/external/teams/meetings/${meetingId}/create`, { reason });
    expect(graphCreate.status).toBe(422);
    const link = await api.call('get', `/settings/integrations/external/teams/meetings/${meetingId}`);
    expect(link.status).toBe(200);
    expect(link.body.exists).toBe(false);
    const decision = await api.call('post', `/meetings/${meetingId}/decisions`, { body: `Approve the plan ${TAG}` });
    expect(decision.status).toBe(201);
    const queued = await db.query(
      `SELECT status FROM teams_messages WHERE event_type = 'meeting_decision' AND local_id = $1`, [meetingId]);
    expect(queued.rows.length).toBe(1);
    expect(queued.rows[0].status).toBe('queued');
    const dispatch = await api.call('post', '/settings/integrations/external/teams/dispatch', { reason });
    expect(dispatch.status).toBe(200);
    expect(dispatch.body.messages_failed).toBeGreaterThan(0);
    // Meeting outcomes are counted, never swallowed: created + failed accounts for the queue.
    expect(dispatch.body.meetings_created + dispatch.body.meetings_failed)
      .toBe(dispatch.body.meetings_queued);
    const after = await db.query(
      `SELECT status FROM teams_messages WHERE event_type = 'meeting_decision' AND local_id = $1`, [meetingId]);
    expect(after.rows[0].status).toBe('failed');
  });

  it('graph journey with a fake provider: test, auto meeting, sync, channel decision, oauth refusal', async () => {
    const { api } = await adminApi(app, db);
    const graphEnvelope = JSON.stringify({
      webhook_url: 'https://127.0.0.1:1/hook', security_token: INBOUND_TOKEN, client_secret: 'fake-client-secret-value',
    });
    const config = {
      channel: 'General', graph_enabled: true, tenant_id: 'tenant-1',
      client_id: '11111111-1111-1111-1111-111111111111', organizer_upn: 'org@example.test',
      team_id: 'team-1', channel_id: 'chan-1', cloud: 'global', timezone: 'Africa/Tripoli',
      auto_create_meetings: true, sync_recording: true, sync_transcript: true,
      apply_transcript_as_minutes: true, post_decisions: true, post_minutes: false,
      notify_on: ['task_created', 'meeting_created', 'meeting_decision'],
    };
    const saved = await api.call('put', '/settings/integrations/external/teams',
      { enabled: false, config, secret: graphEnvelope, reason });
    expect(saved.status).toBe(200);
    expect(JSON.stringify(saved.body)).not.toContain('fake-client-secret-value');

    let channelPosts = 0;
    let tokenOk = true;
    fakeGraph.handler = (url: string, method: string) => {
      const json = (body: unknown, status = 200) => ({ status, body: JSON.stringify(body) });
      if (new URL(url).hostname === 'login.microsoftonline.com') {
        return tokenOk ? json({ access_token: 'fake-token', expires_in: 3600 }) : json({ error: 'invalid_client' }, 401);
      }
      if (url.includes('/channels/chan-1/messages') && method === 'POST') { channelPosts += 1; return json({ id: 'msg-1' }); }
      if (url.includes('/teams/team-1/channels/chan-1')) return json({ id: 'chan-1', displayName: 'General' });
      if (url.includes('/events') && method === 'POST') {
        return json({ id: 'evt-1', webLink: 'https://outlook.office.com/event/evt-1',
          onlineMeeting: { joinUrl: 'https://teams.microsoft.com/l/meetup-join/fake' } });
      }
      if (url.includes('/events/evt-1') && method === 'PATCH') return json({ id: 'evt-1' });
      if (url.includes('/onlineMeetings?')) return json({ value: [{ id: 'om-1' }] });
      if (url.includes('/recordings')) return json({ value: [{ contentUrl: 'https://example.test/recording' }] });
      if (url.includes('/transcripts/tr-1/content')) return { status: 200, body: 'WEBVTT\n\nHello minutes' };
      if (url.includes('/transcripts')) return json({ value: [{ id: 'tr-1', transcriptContentUrl: 'https://example.test/transcript' }] });
      if (url.includes('/attendanceRecords')) return json({ value: [{ emailAddress: 'a@example.test', role: 'Attendee', totalAttendanceInSeconds: 600 }] });
      if (url.includes('/attendanceReports')) return json({ value: [{ id: 'rep-1' }] });
      if (url.includes('/users/org%40example.test')) return json({ id: 'u-1', displayName: 'Org', userPrincipalName: 'org@example.test' });
      return json({ error: { code: 'unexpected' } }, 404);
    };
    try {
      const test = await api.call('post', '/settings/integrations/external/teams/test-connection', { reason });
      expect(test.status).toBe(200);
      expect(test.body.ok).toBe(true);
      expect(test.body.fingerprint).toBeTruthy();
      expect((await api.call('put', '/settings/integrations/external/teams',
        { enabled: true, config, reason })).status).toBe(200);

      const other = await makeUser(db, { assigned: true });
      await db.query("UPDATE users SET status = 'active' WHERE id = $1", [other.id]);
      const created = await api.call('post', '/meetings', {
        title: `Graph journey ${TAG}`, starts_at: '2027-04-04T09:00:00Z', ends_at: '2027-04-04T10:00:00Z',
        provider: 'teams', participants: [{ user_id: other.id }],
      });
      expect(created.status).toBe(201);
      expect(created.body.join_url).toBe('https://teams.microsoft.com/l/meetup-join/fake');
      const meetingId = created.body.id as string;
      const link = await api.call('get', `/settings/integrations/external/teams/meetings/${meetingId}`);
      expect(link.body.status).toBe('created');
      // Idempotent: creating again returns the same link, no second Graph event.
      const again = await api.call('post', `/settings/integrations/external/teams/meetings/${meetingId}/create`, { reason });
      expect(again.body.status).toBe('created');
      expect(again.body.graph_event_id).toBe('evt-1');

      const synced = await api.call('post', `/settings/integrations/external/teams/meetings/${meetingId}/sync`, { reason });
      expect(synced.status).toBe(200);
      expect(synced.body.recording_url).toBe('https://example.test/recording');
      expect(synced.body.transcript_text).toContain('Hello minutes');
      expect(synced.body.attendance[0].email).toBe('a@example.test');
      expect(synced.body.minutes_applied).toBe(true);
      const meeting = await api.call('get', `/meetings/${meetingId}`);
      expect(meeting.body.minutes).toContain('Hello minutes');

      const decision = await api.call('post', `/meetings/${meetingId}/decisions`, { body: `Graph decision ${TAG}` });
      expect(decision.status).toBe(201);
      const dispatch = await api.call('post', '/settings/integrations/external/teams/dispatch', { reason });
      expect(dispatch.status).toBe(200);
      expect(dispatch.body.messages_sent).toBeGreaterThan(0);
      expect(channelPosts).toBeGreaterThan(0);
      const sent = await db.query(
        `SELECT status FROM teams_messages WHERE event_type = 'meeting_decision' AND local_id = $1`, [meetingId]);
      expect(sent.rows[0].status).toBe('sent');

      // OAuth refusal: a new client id (no cached token) with a refusing authority records ok=false.
      tokenOk = false;
      const rotated = await api.call('put', '/settings/integrations/external/teams',
        { enabled: false, config: { ...config, client_id: '22222222-2222-2222-2222-222222222222' }, secret: graphEnvelope, reason });
      expect(rotated.status).toBe(200);
      const refused = await api.call('post', '/settings/integrations/external/teams/test-connection', { reason });
      expect(refused.status).toBe(200);
      expect(refused.body.ok).toBe(false);
      expect(JSON.stringify(refused.body)).not.toContain('fake-client-secret-value');
      expect(JSON.stringify(refused.body)).not.toContain('fake-token');
    } finally {
      fakeGraph.handler = null;
    }
  });

  it('pre-activation test, partial secret rotation merges, delete returns unconfigured with no resurrection', async () => {
    const { api } = await adminApi(app, db);
    const config = {
      channel: 'General', graph_enabled: true, tenant_id: 'tenant-1',
      client_id: '33333333-3333-3333-3333-333333333333', organizer_upn: 'org@example.test',
      team_id: 'team-1', channel_id: 'chan-1', cloud: 'global', notify_on: ['task_created'],
    };
    const full = JSON.stringify({
      webhook_url: 'https://127.0.0.1:1/hook', security_token: INBOUND_TOKEN, client_secret: 'pre-activation-secret',
    });
    // Saved but NOT enabled: the connection test still runs the completeness and provider
    // checks (recorded), so activation is proven before anything goes live.
    const saved = await api.call('put', '/settings/integrations/external/teams',
      { enabled: false, config, secret: full, reason });
    expect(saved.status).toBe(200);
    fakeGraph.handler = (url: string) => {
      const json = (body: unknown, status = 200) => ({ status, body: JSON.stringify(body) });
      if (new URL(url).hostname === 'login.microsoftonline.com') return json({ access_token: 'fake-token', expires_in: 3600 });
      if (url.includes('/users/org%40example.test')) return json({ id: 'u-1', displayName: 'Org', userPrincipalName: 'org@example.test' });
      return json({ value: [{ id: 'x-1', displayName: 'General' }] });
    };
    const pre = await api.call('post', '/settings/integrations/external/teams/test-connection', { reason });
    expect(pre.status).toBe(200);
    expect(pre.body.missing).toEqual([]);
    expect(JSON.stringify(pre.body.checks)).toContain('pre-activation');
    expect(JSON.stringify(pre.body)).not.toContain('pre-activation-secret');
    // Graph cannot be enabled while clearing the only client secret.
    const cleared = await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config, clear_secret: true, reason });
    expect(cleared.status).toBe(422);
    // Partial rotation: only the client secret is re-entered; the webhook URL and the
    // inbound security token survive (the signed inbound door still answers).
    // Unknown and prototype-polluting envelope keys are dropped, never stored.
    expect((await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config, reason })).status).toBe(200);
    const rotated = await api.call('put', '/settings/integrations/external/teams',
      { enabled: false, config, secret: '{"client_secret":"rotated-client-secret","__proto__":{"polluted":"yes"},"extra_key":"drop-me"}', reason });
    expect(rotated.status).toBe(200);
    expect((await api.call('post', '/settings/integrations/external/teams/test-connection', { reason })).body.ok).toBe(true);
    expect((await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config, reason })).status).toBe(200);
    fakeGraph.handler = null;
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(rotated.body.has_secret).toBe(true);
    const inbound = await teamsWebhook({ channel: 'General', event_type: 'message', title: 'Hi', text: `rotation ${TAG}` });
    expect(inbound.status).toBe(200);
    expect(inbound.body.duplicate).toBe(false);
    // Delete from the screen: one audited save wipes config and the sealed secret.
    const deleted = await api.call('put', '/settings/integrations/external/teams',
      { enabled: false, config: {}, clear_secret: true, reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.enabled).toBe(false);
    expect(deleted.body.has_secret).toBe(false);
    expect(deleted.body.config).toEqual({});
    const list = await api.call('get', '/settings/integrations/external');
    const item = (list.body.items as Record<string, unknown>[]).find((i) => i.kind === 'teams');
    expect(item?.enabled).toBe(false);
    expect(item?.has_secret).toBe(false);
    expect(item?.config).toEqual({});
    // No resurrection: nothing sends, receives, or re-enables from the wiped state.
    expect((await api.call('post', '/settings/integrations/external/teams/notify',
      { event_type: 'task_created', title: 'Hello', reason })).status).toBe(403);
    expect((await teamsWebhook({ channel: 'General', event_type: 'message', title: 'Hi', text: `gone ${TAG}` })).status).toBe(401);
    const after = await api.call('post', '/settings/integrations/external/teams/test-connection', { reason });
    expect(after.body.ok).toBe(false);
    expect(after.body.missing).toContain('tenant_id');
    expect(after.body.missing).toContain('client_secret');
    expect((await api.call('put', '/settings/integrations/external/teams',
      { enabled: true, config: {}, reason })).status).toBe(422);
  });

  it('graph helpers: defaults are UTC, no auto-record, transcription on, organization lobby', () => {
    const event = buildTeamsGraphEvent({}, {}, [
      { email: 'org@example.test', role: 'organizer' },
      { email: 'not-an-email', name: 'Bad', role: 'required' },
      { email: 'a@example.test', role: 'required' },
    ]);
    expect(event.subject).toBe('Meeting');
    expect((event.start as Record<string, unknown>).timeZone).toBe('UTC');
    expect((event.end as Record<string, unknown>).timeZone).toBe('UTC');
    expect(event.location).toBeUndefined();
    const attendees = event.attendees as Record<string, unknown>[];
    expect(attendees.length).toBe(1);
    expect((attendees[0]?.emailAddress as Record<string, unknown>).name).toBe('a@example.test');
    expect(attendees[0]?.type).toBe('required');
    const online = event.onlineMeeting as Record<string, unknown>;
    expect(online.recordAutomatically).toBe(false);
    expect(online.allowTranscription).toBe(true);
    expect((online.lobbyBypassSettings as Record<string, unknown>).scope).toBe('organization');
    const muted = buildTeamsGraphEvent(
      { timezone: 'Africa/Tripoli', allow_transcription: false, lobby_bypass: 'everyone' },
      { title: 'T', location: 'Room 2' }, []);
    expect((muted.onlineMeeting as Record<string, unknown>).allowTranscription).toBe(false);
    expect(((muted.onlineMeeting as Record<string, unknown>).lobbyBypassSettings as Record<string, unknown>).scope).toBe('everyone');
    expect((muted.location as Record<string, unknown>).displayName).toBe('Room 2');
    expect(muted.attendees).toEqual([]);
  });

  it('graph missing: each gap is named alone, empty strings count as missing', () => {
    const full = {
      graph_enabled: true, tenant_id: 'tenant-1',
      client_id: '11111111-1111-1111-1111-111111111111', organizer_upn: 'org@example.test',
    };
    expect(teamsGraphMissing({ ...full, graph_enabled: false }, { client_secret: 'x' })).toEqual(['graph_enabled']);
    expect(teamsGraphMissing({ ...full, tenant_id: '' }, { client_secret: 'x' })).toEqual(['tenant_id']);
    expect(teamsGraphMissing({ ...full, client_id: '' }, { client_secret: 'x' })).toEqual(['client_id']);
    expect(teamsGraphMissing({ ...full, organizer_upn: '' }, { client_secret: 'x' })).toEqual(['organizer_upn']);
    expect(teamsGraphMissing(full, { client_secret: '' })).toEqual(['client_secret']);
    expect(teamsGraphMissing(full, {})).toEqual(['client_secret']);
  });
});
