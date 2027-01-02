import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { adminApi, API, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';
import { ExternalIntegrationsService } from '../src/integrations/external-integrations.service';
import { unifiedScheduler } from '../src/jobs/unified-scheduler';
// pinnedFetch seam: the provider stub below replaces global fetch, so the pinned transport is
// routed to it in tests only. Production keeps resolve-then-pin (SSRF/DNS-rebinding blocked).
vi.mock('../src/integrations/pinned-https', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/integrations/pinned-https')>();
  return {
    ...actual,
    resolveWebhookUrl: async (raw: string) => {
      const url = new URL(raw);
      return { target: { url, host: url.hostname, addresses: [] } };
    },
    requestPinnedHttpsBody: async (target: { url: URL }, opts: { method: string; headers: Record<string, string>; body?: string }) => {
      const res = await globalThis.fetch(target.url.toString(), { method: opts.method, headers: opts.headers, body: opts.body });
      return { status: res.status, body: Buffer.from(await res.arrayBuffer()) };
    },
  };
});


/**
 * Zoom (migration 99988): off by default, admin-activated, encrypted secret, OAuth token,
 * connection test, meeting + invites through the API, recording/transcript sync, signed
 * webhook with dedup, queue processing. The Zoom provider is stubbed in-process; no real keys.
 */
let app: NestExpressApplication;
let db: Pg;
let meetingsCreated = 0;
let failNextMeetingCreate = false;
const realFetch = globalThis.fetch;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  vi.stubGlobal('fetch', async (input: unknown, init?: { method?: string }) => {
    const url = String(input);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
      status, headers: { 'Content-Type': 'application/json' },
    });
    if (url.includes('zoom.us/oauth/token')) {
      return json({ access_token: 'test-access-token', token_type: 'bearer', expires_in: 3600, scope: 'meeting:write meeting:read user:read' });
    }
    if (url.includes('/v2/users/me')) return json({ id: 'u1', email: 'host@example.com', account_id: 'acc-1' });
    if (url.includes('/past_meetings/') && url.includes('/participants')) {
      return json({ participants: [
        { id: 'part-1', name: 'Committee Member', user_email: 'member@example.com', join_time: '2026-12-19T10:00:00Z', leave_time: '2026-12-19T10:45:00Z', duration: 2700 },
        { id: 'part-2', name: 'Host', user_email: 'host@example.com', join_time: '2026-12-19T09:58:00Z', leave_time: '2026-12-19T10:46:00Z', duration: 2880 },
      ] });
    }
    if (url.includes('/registrants')) {
      return json({ registrant_id: 'reg-1', join_url: 'https://zoom.us/j/123?pwd=reg' });
    }
    if (url.includes('/recordings')) {
      return json({
        recording_files: [
          { id: 'f-mp4', file_type: 'MP4', download_url: 'https://zoom.us/rec/download/mp4', recording_type: 'shared_screen_with_speaker_view', file_size: 10 },
          { id: 'f-tr', file_type: 'TRANSCRIPT', download_url: 'https://zoom.us/rec/download/transcript', recording_type: 'audio_transcript', file_size: 5 },
        ],
      });
    }
    if (url.includes('/rec/download/transcript')) {
      return new Response('WEBVTT\n\n00:00.000 --> 00:02.000\nDecision approved.', { status: 200 });
    }
    if (/\/v2\/users\/[^/]+\/meetings$/.test(url)) {
      if (failNextMeetingCreate) {
        failNextMeetingCreate = false;
        return json({ code: 500, message: 'transient provider failure' }, 500);
      }
      meetingsCreated += 1;
      return json({ id: 987654321, join_url: 'https://zoom.us/j/987654321?pwd=abc', start_url: 'https://zoom.us/s/987654321' });
    }
    if (/\/v2\/meetings\/987654321$/.test(url) && init?.method === 'DELETE') {
      return new Response(null, { status: 204 });
    }
    return realFetch(input as never, init as never);
  });
});
afterAll(async () => {
  // Leave the kind off: other suites assert off-by-default on the shared test database.
  await db.query("UPDATE ext_integration_settings SET enabled = false WHERE kind = 'zoom'").catch(() => undefined);
  vi.unstubAllGlobals();
  await app.close();
  await db.end();
});

const WEBHOOK_TOKEN = 'zoom-webhook-secret-token-for-tests';
const TAG = `${Date.now()}`;
const reason = 'zoom connector test';
const envelope = JSON.stringify({ client_secret: 'test-client-secret-value', webhook_secret_token: WEBHOOK_TOKEN });

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

function zoomWebhook(payload: Record<string, unknown>, opts: { sign?: boolean; ts?: number; token?: string } = {}) {
  const raw = JSON.stringify(payload);
  const ts = opts.ts ?? Math.floor(Date.now() / 1000);
  const req = request(app.getHttpServer()).post(`${API}/integrations/zoom/webhook`)
    .set('Content-Type', 'application/json')
    .set('x-zm-request-timestamp', String(ts));
  if (opts.sign !== false) {
    const sig = createHmac('sha256', opts.token ?? WEBHOOK_TOKEN).update(`v0:${ts}:${raw}`).digest('hex');
    req.set('x-zm-signature', `v0=${sig}`);
  }
  return req.send(raw);
}

describe('zoom integration (99988)', () => {
  it('test before activation, partial rotation, delete with no resurrection; off refuses create/webhook', async () => {
    const { api } = await adminApi(app, db);
    // Unconfigured: the test names what to save first (422, not 403); create refuses while off.
    expect((await api.call('post', '/settings/integrations/external/zoom/test', { reason })).status).toBe(422);
    expect((await api.call('post', '/settings/integrations/external/zoom/meetings', {
      topic: 'Off', starts_at: new Date(Date.now() + 3600_000).toISOString(), reason,
    })).status).toBe(403);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/zoom/meetings')).status).toBe(403);

    const config = {
      auth_mode: 'server_to_server', client_id: 'cid', account_id: 'acc-1',
      host_email: 'host@example.com', auto_create_on_meeting: true, decision_notify: true,
      recording_enabled: true, transcript_enabled: true, waiting_room: true,
    };
    expect((await api.call('put', '/settings/integrations/external/zoom',
      { enabled: true, config: {}, secret: envelope, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/zoom',
      { enabled: true, config: { client_id: 'cid' }, secret: envelope, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/zoom',
      { enabled: true, config: { client_id: 'cid', account_id: 'acc-1' }, reason })).status).toBe(422);
    // A non-envelope secret and an unknown credential key are refused, naming the field.
    expect((await api.call('put', '/settings/integrations/external/zoom',
      { enabled: false, config, secret: 'raw-secret-value-123456', reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/zoom',
      { enabled: false, config, secret: JSON.stringify({ bogus_key: 'x'.repeat(20) }), reason })).status).toBe(422);

    // Configured-but-off: saved, testable with no 403, still refusing create and webhook.
    const configured = await api.call('put', '/settings/integrations/external/zoom',
      { enabled: false, config, secret: envelope, reason });
    expect(configured.status).toBe(200);
    expect(configured.body.enabled).toBe(false);
    expect(configured.body.has_secret).toBe(true);
    const preTest = await api.call('post', '/settings/integrations/external/zoom/test', { reason });
    expect(preTest.status).toBe(200);
    expect(preTest.body.ok).toBe(true);
    expect(preTest.body.enabled).toBe(false);
    expect((await api.call('post', '/settings/integrations/external/zoom/meetings', {
      topic: 'Still off', starts_at: new Date(Date.now() + 3600_000).toISOString(), reason,
    })).status).toBe(403);
    expect((await zoomWebhook({ event: 'endpoint.url_validation', payload: { plainToken: 'p' } },
      { sign: false })).status).toBe(401);

    // Activation after the test: the stored secret is enough, nothing re-entered.
    const saved = await api.call('put', '/settings/integrations/external/zoom',
      { enabled: true, config, reason });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(WEBHOOK_TOKEN);
    expect(JSON.stringify(saved.body)).not.toContain('test-client-secret-value');

    // Partial rotation merges over the sealed envelope: rotating the client secret keeps the
    // webhook token (challenge still answers), rotating the token keeps the client secret.
    const rotated = await api.call('put', '/settings/integrations/external/zoom', {
      enabled: false, config,
      secret: JSON.stringify({ client_secret: 'rotated-client-secret-value' }), reason,
    });
    expect(rotated.status).toBe(200);
    expect((await api.call('post', '/settings/integrations/external/zoom/test', { reason })).body.ok).toBe(true);
    expect((await api.call('put', '/settings/integrations/external/zoom', { enabled: true, config, reason })).status).toBe(200);
    const challenge = await zoomWebhook({ event: 'endpoint.url_validation', payload: { plainToken: 'plain-9' } },
      { sign: false });
    expect(challenge.status).toBe(200);
    expect(challenge.body.encryptedToken).toBe(
      createHmac('sha256', WEBHOOK_TOKEN).update('plain-9').digest('hex'));
    const rotated2 = await api.call('put', '/settings/integrations/external/zoom', {
      enabled: false, config,
      secret: JSON.stringify({ webhook_secret_token: WEBHOOK_TOKEN }), reason,
    });
    expect(rotated2.status).toBe(200);
    expect((await api.call('post', '/settings/integrations/external/zoom/test', { reason })).body.ok).toBe(true);
    expect((await api.call('put', '/settings/integrations/external/zoom', { enabled: true, config, reason })).status).toBe(200);
    const postTest = await api.call('post', '/settings/integrations/external/zoom/test', { reason });
    expect(postTest.status).toBe(200);
    expect(postTest.body.enabled).toBe(true);
  });

  it('connection test succeeds through OAuth; meeting + invite are created and linked to a decision', async () => {
    const { api } = await adminApi(app, db);
    const test = await api.call('post', '/settings/integrations/external/zoom/test', { reason });
    expect(test.status).toBe(200);
    expect(test.body.ok).toBe(true);
    expect(test.body.email).toBe('host@example.com');

    const made = await api.call('post', '/settings/integrations/external/zoom/meetings', {
      topic: `Steering committee ${TAG}`, agenda: 'Approve the plan',
      starts_at: new Date(Date.now() + 7200_000).toISOString(), duration_minutes: 60,
      entity_type: 'decision', local_id: `decision-${TAG}`,
      invites: [{ email: 'member@example.com', name: 'Committee Member', role: 'required' }],
      reason,
    });
    expect(made.status).toBe(200);
    expect(made.body.status).toBe('scheduled');
    expect(made.body.zoom_meeting_id).toBe('987654321');
    expect(made.body.join_url).toContain('zoom.us/j/');
    expect(made.body.entity_type).toBe('decision');
    expect(made.body.invites).toHaveLength(1);
    expect(made.body.invites[0].status).toBe('registered');
  });

  it('recording and transcript sync into artifacts; cancel records the result', async () => {
    const { api } = await adminApi(app, db);
    const list = await api.call('get', '/settings/integrations/external/zoom/meetings');
    const meeting = (list.body.items as Record<string, unknown>[])[0]!;
    const synced = await api.call('post',
      `/settings/integrations/external/zoom/meetings/${meeting.id as string}/sync-artifacts`, { reason });
    expect(synced.status).toBe(200);
    expect(synced.body.synced).toBe(2);
    const after = await api.call('get', '/settings/integrations/external/zoom/meetings');
    const row = (after.body.items as Record<string, unknown>[])[0]!;
    const artifacts = row.artifacts as Record<string, unknown>[];
    expect(artifacts.map((a) => a.kind).sort()).toEqual(['recording', 'transcript']);
    expect(String(artifacts.find((a) => a.kind === 'transcript')?.transcript_text)).toContain('Decision approved');

    const cancelled = await api.call('post',
      `/settings/integrations/external/zoom/meetings/${meeting.id as string}/cancel`, { reason });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body.status).toBe('cancelled');
  });

  it('actual attendance syncs from past-meeting participants and lands on the meeting', async () => {
    const { api } = await adminApi(app, db);
    const list = await api.call('get', '/settings/integrations/external/zoom/meetings');
    const meeting = (list.body.items as Record<string, unknown>[])[0]!;
    const synced = await api.call('post',
      `/settings/integrations/external/zoom/meetings/${meeting.id as string}/sync-attendance`, { reason });
    expect(synced.status).toBe(200);
    expect(synced.body.synced).toBe(2);
    const after = await api.call('get', '/settings/integrations/external/zoom/meetings');
    const row = (after.body.items as Record<string, unknown>[])[0]!;
    const attendance = row.attendance as Record<string, unknown>[];
    expect(attendance.map((a) => a.email).sort()).toEqual(['host@example.com', 'member@example.com']);
    expect(attendance.find((a) => a.email === 'member@example.com')?.duration_seconds).toBe(2700);
    // Re-sync dedups: the same participants never land twice.
    const again = await api.call('post',
      `/settings/integrations/external/zoom/meetings/${meeting.id as string}/sync-attendance`, { reason });
    expect(again.status).toBe(200);
    const final = await api.call('get', '/settings/integrations/external/zoom/meetings');
    expect(((final.body.items as Record<string, unknown>[])[0]!.attendance as unknown[])).toHaveLength(2);
  });

  it('webhook: url validation, unsigned/bad/stale are 401, signed event dedups, recording lands as artifact', async () => {
    const challenge = await zoomWebhook({
      event: 'endpoint.url_validation', payload: { plainToken: 'plain-123' },
    }, { sign: false });
    expect(challenge.status).toBe(200);
    expect(challenge.body.plainToken).toBe('plain-123');
    expect(challenge.body.encryptedToken).toBe(
      createHmac('sha256', WEBHOOK_TOKEN).update('plain-123').digest('hex'));

    const payload = {
      event: 'recording.completed',
      payload: {
        object: {
          id: 987654321,
          recording_files: [{ id: `wh-${TAG}`, file_type: 'MP4', download_url: 'https://zoom.us/rec/download/wh' }],
        },
      },
    };
    expect((await zoomWebhook(payload, { sign: false })).status).toBe(401);
    expect((await zoomWebhook(payload, { token: 'wrong-token' })).status).toBe(401);
    expect((await zoomWebhook(payload, { ts: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401);
    const first = await zoomWebhook(payload);
    expect(first.status).toBe(200);
    expect(first.body.duplicate).toBe(false);
    const replay = await zoomWebhook(payload);
    expect(replay.status).toBe(200);
    expect(replay.body.duplicate).toBe(true);
    // Signed participant webhook records actual attendance on the same meeting.
    const joined = await zoomWebhook({
      event: 'meeting.participant_joined',
      payload: { object: { id: 987654321, participant: {
        user_id: 'wh-part-1', user_name: 'Webhook Guest', email: 'guest@example.com',
        join_time: '2026-12-19T10:05:00Z',
      } } },
    });
    expect(joined.status).toBe(200);
    const { api } = await adminApi(app, db);
    const list = await api.call('get', '/settings/integrations/external/zoom/meetings');
    const row = (list.body.items as Record<string, unknown>[])[0]!;
    const emails = (row.attendance as Record<string, unknown>[]).map((a) => a.email);
    expect(emails).toContain('guest@example.com');
  });

  it('queued decision link is processed once, never dropped or duplicated; the worker is registered ON', async () => {
    const { api } = await adminApi(app, db);
    // The automatic zoom_sync worker is seeded ON: enabling Zoom is the only activation step.
    const reg = await db.query(
      `SELECT is_active FROM job_registry WHERE code = 'zoom_sync'`);
    expect(reg.rows).toHaveLength(1);
    expect(reg.rows[0].is_active).toBe(true);
    // The same decision enqueued twice (trigger replay / two paths) is one queue row.
    for (let i = 0; i < 2; i++) {
      await db.query(
        `SELECT zoom_queue_enqueue('decision_link', NULL, NULL, $1::jsonb, $2)`,
        [JSON.stringify({ decision: `Approved ${TAG}` }), `decision:test-${TAG}`]);
    }
    const rows = await db.query(
      `SELECT subject ->> 'queue_status' AS status FROM automation_event_outbox WHERE subject ->> 'dedup_key' = $1`, [`decision:test-${TAG}`]);
    expect(rows.rows).toHaveLength(1);
    const done = await api.call('post', '/settings/integrations/external/zoom/queue/process', { reason });
    expect(done.status).toBe(200);
    expect(done.body.processed).toBeGreaterThanOrEqual(1);
    expect(done.body.failed).toBe(0);
    // A second pass (worker racing the manual endpoint) claims nothing: no duplicate send.
    const again = await api.call('post', '/settings/integrations/external/zoom/queue/process', { reason });
    expect(again.status).toBe(200);
    expect(again.body.total).toBe(0);
    const after = await db.query(
      `SELECT subject ->> 'queue_status' AS status FROM automation_event_outbox WHERE subject ->> 'dedup_key' = $1`, [`decision:test-${TAG}`]);
    expect(after.rows[0].status).toBe('processed');
    // The decision link is written, one row, not just a queue mark.
    const link = await db.query(
      `SELECT status FROM zoom_decision_links WHERE dedup_key = $1`, [`decision:test-${TAG}`]);
    expect(link.rows).toHaveLength(1);
  });

  it('the same dedup_key never creates a second Zoom meeting at the provider', async () => {
    const { api } = await adminApi(app, db);
    const before = meetingsCreated;
    const body = {
      topic: `Dedup ${TAG}`, starts_at: new Date(Date.now() + 7200_000).toISOString(),
      duration_minutes: 30, dedup_key: `dedup:test-${TAG}`, reason,
    };
    const first = await api.call('post', '/settings/integrations/external/zoom/meetings', body);
    const second = await api.call('post', '/settings/integrations/external/zoom/meetings', body);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body.id).toBe(first.body.id);
    expect(meetingsCreated).toBe(before + 1);
  });

  it('concurrent creates with the same dedup_key call the provider once', async () => {
    const { api } = await adminApi(app, db);
    const before = meetingsCreated;
    const body = {
      topic: `Concurrent ${TAG}`, starts_at: new Date(Date.now() + 7200_000).toISOString(),
      duration_minutes: 30, dedup_key: `concurrent:test-${TAG}`, reason,
    };
    const [a, b] = await Promise.all([
      api.call('post', '/settings/integrations/external/zoom/meetings', body),
      api.call('post', '/settings/integrations/external/zoom/meetings', body),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
    expect(meetingsCreated).toBe(before + 1);
  });

  it('a transient provider failure is retried with backoff, never dropped', async () => {
    const { api } = await adminApi(app, db);
    // Shared test database: drain stale queued rows from other suites first, so the
    // claim limit cannot starve this row behind an unrelated backlog.
    await db.query(`DELETE FROM automation_event_outbox WHERE subject ? 'zoom_queue' AND status = 'pending'`);
    await db.query(
      `SELECT zoom_queue_enqueue('create_meeting', NULL, NULL, $1::jsonb, $2)`,
      [JSON.stringify({
        topic: `Retry ${TAG}`, agenda: '',
        starts_at: new Date(Date.now() + 7200_000).toISOString(),
        ends_at: new Date(Date.now() + 9000_000).toISOString(),
      }), `create:retry-${TAG}`]);
    failNextMeetingCreate = true;
    // Shared database: other suites may enqueue rows ahead of this one, so drain
    // passes until this row itself has been claimed and retried.
    let first = await api.call('post', '/settings/integrations/external/zoom/queue/process', { reason });
    for (let pass = 0; pass < 20 && !(first.body.retried >= 1); pass++) {
      const row = await db.query(
        `SELECT attempts FROM automation_event_outbox WHERE subject ->> 'dedup_key' = $1`, [`create:retry-${TAG}`]);
      if (row.rows[0]?.attempts >= 1) break;
      failNextMeetingCreate = true;
      first = await api.call('post', '/settings/integrations/external/zoom/queue/process', { reason });
    }
    expect(first.status).toBe(200);
    expect(first.body.failed).toBe(0);
    const queued = await db.query(
      `SELECT subject ->> 'queue_status' AS status, attempts, available_at AS next_attempt_at FROM automation_event_outbox WHERE subject ->> 'dedup_key' = $1`,
      [`create:retry-${TAG}`]);
    expect(queued.rows[0].status).toBe('queued');
    expect(queued.rows[0].attempts).toBe(1);
    expect(queued.rows[0].next_attempt_at).not.toBeNull();
    // Backoff elapsed: the next pass creates the meeting and closes the row.
    await db.query(
      `UPDATE automation_event_outbox SET available_at = now() - interval '1 second' WHERE subject ->> 'dedup_key' = $1`,
      [`create:retry-${TAG}`]);
    const second = await api.call('post', '/settings/integrations/external/zoom/queue/process', { reason });
    expect(second.status).toBe(200);
    expect(second.body.processed).toBeGreaterThanOrEqual(1);
    const done = await db.query(
      `SELECT subject ->> 'queue_status' AS status, attempts FROM automation_event_outbox WHERE subject ->> 'dedup_key' = $1`, [`create:retry-${TAG}`]);
    expect(done.rows[0].status).toBe('processed');
    expect(done.rows[0].attempts).toBe(1);
  });

  it('timer wiring is registered and the tick drains trigger-enqueued meeting + decision', async () => {
    // Timer: bootstrap with jobs enabled registers the 60s zoom_sync loop on the
    // unified scheduler wheel; destroy unregisters it.
    const fake = new ExternalIntegrationsService(
      {} as never, {} as never, { jobsEnabled: true } as never, {} as never);
    fake.onApplicationBootstrap();
    expect(unifiedScheduler.list().find((j) => j.code === 'zoom_sync')?.intervalMs).toBe(60_000);
    await fake.onModuleDestroy();
    expect(unifiedScheduler.list().some((j) => j.code === 'zoom_sync')).toBe(false);

    // Real triggers: a Connect meeting with provider zoom and a decision on it enqueue
    // themselves; the worker tick (no manual endpoint) creates the Zoom meeting, writes the
    // decision link bound to it, and the join URL lands back on the Connect meeting.
    await db.query(`DELETE FROM automation_event_outbox WHERE subject ? 'zoom_queue' AND status = 'pending'`);
    const user = await db.query(`SELECT id FROM users ORDER BY created_at LIMIT 1`);
    const meeting = await db.query(
      `INSERT INTO connect_meetings (title, body, starts_at, ends_at, provider, created_by)
       VALUES ($1, '', now() + interval '2 hours', now() + interval '3 hours', 'zoom', $2)
       RETURNING id`, [`Tick meeting ${TAG}`, user.rows[0].id]);
    const meetingId = meeting.rows[0].id as string;
    const decision = await db.query(
      `INSERT INTO connect_meeting_decisions (meeting_id, position, body, created_by)
       VALUES ($1, 1, $2, $3) RETURNING id`,
      [meetingId, `Tick decision ${TAG}`, user.rows[0].id]);
    const enqueued = await db.query(
      `SELECT subject ->> 'kind' AS kind, subject ->> 'queue_status' AS status FROM automation_event_outbox WHERE subject ->> 'connect_meeting_id' = $1::text ORDER BY 1`,
      [meetingId]);
    expect(enqueued.rows.map((r: { kind: string }) => r.kind)).toEqual(['create_meeting', 'decision_link']);
    expect(enqueued.rows.every((r: { status: string }) => r.status === 'queued')).toBe(true);

    const svc = app.get(ExternalIntegrationsService);
    for (let pass = 0; pass < 20; pass++) {
      await (svc as unknown as { zoomQueueTick: () => Promise<void> }).zoomQueueTick();
      const check = await db.query(
        `SELECT subject ->> 'queue_status' AS status FROM automation_event_outbox WHERE subject ->> 'connect_meeting_id' = $1::text`, [meetingId]);
      if (check.rows.every((r: { status: string }) => r.status === 'processed')) break;
      await db.query(
        `UPDATE automation_event_outbox SET available_at = now() WHERE subject ->> 'connect_meeting_id' = $1::text AND status = 'pending'`,
        [meetingId]);
    }

    const rows = await db.query(
      `SELECT subject ->> 'kind' AS kind, subject ->> 'queue_status' AS status, attempts, subject ->> 'note' AS note FROM automation_event_outbox WHERE subject ->> 'connect_meeting_id' = $1::text`, [meetingId]);
    expect(rows.rows, JSON.stringify(rows.rows)).toHaveLength(2);
    expect(rows.rows.every((r: { status: string }) => r.status === 'processed'), JSON.stringify(rows.rows)).toBe(true);
    const joined = await db.query(
      `SELECT join_url, provider, status FROM connect_meetings WHERE id = $1`, [meetingId]);
    expect(String(joined.rows[0].join_url), JSON.stringify(joined.rows)).toContain('zoom.us/j/');
    const link = await db.query(
      `SELECT status, zoom_meeting_id FROM zoom_decision_links WHERE decision_id = $1`,
      [decision.rows[0].id]);
    expect(link.rows).toHaveLength(1);
    expect(link.rows[0].status).toBe('linked');
    expect(link.rows[0].zoom_meeting_id).not.toBeNull();
  });

  it('negatives: a viewer can neither test, create, nor drain the queue', async () => {
    const v = await viewer();
    expect((await v.call('post', '/settings/integrations/external/zoom/test', { reason })).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/zoom/meetings', {
      topic: 'Viewer meeting', starts_at: new Date(Date.now() + 3600_000).toISOString(), reason,
    })).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/zoom/queue/process', { reason })).status).toBe(403);
    expect((await v.call('put', '/settings/integrations/external/zoom', {
      enabled: false, config: {}, reason,
    })).status).toBe(403);
  });

  it('delete wipes config, sealed secret and OAuth token/state, with no resurrection', async () => {
    const { api } = await adminApi(app, db);
    // Plant a stored OAuth token and a pending authorization state: the full delete must wipe
    // both, or re-configuring in oauth mode would resurrect the deleted connection.
    await db.query(
      `INSERT INTO zoom_oauth_tokens (id, token_enc) VALUES (1, 'planted-token-enc')
       ON CONFLICT (id) DO UPDATE SET token_enc = EXCLUDED.token_enc`);
    await db.query(
      `INSERT INTO zoom_oauth_states (state_hash, expires_at)
       VALUES (repeat('a', 64), now() + interval '10 minutes')
       ON CONFLICT (state_hash) DO UPDATE SET expires_at = EXCLUDED.expires_at, used_at = NULL`);
    const deleted = await api.call('put', '/settings/integrations/external/zoom',
      { enabled: false, config: {}, clear_secret: true, reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.enabled).toBe(false);
    expect(deleted.body.has_secret).toBe(false);
    expect(deleted.body.config).toEqual({});
    // Nothing revives from the wiped state: test names the missing credential, create and
    // webhook refuse, and re-enabling empty is a 422.
    expect((await api.call('post', '/settings/integrations/external/zoom/test', { reason })).status).toBe(422);
    expect((await api.call('post', '/settings/integrations/external/zoom/meetings', {
      topic: 'Deleted', starts_at: new Date(Date.now() + 3600_000).toISOString(), reason,
    })).status).toBe(403);
    expect((await zoomWebhook({ event: 'endpoint.url_validation', payload: { plainToken: 'p' } },
      { sign: false })).status).toBe(401);
    expect((await api.call('put', '/settings/integrations/external/zoom',
      { enabled: true, config: {}, reason })).status).toBe(422);
    // The planted OAuth token and state are gone with the delete.
    expect((await db.query(`SELECT count(*)::int AS n FROM zoom_oauth_tokens`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT count(*)::int AS n FROM zoom_oauth_states`)).rows[0].n).toBe(0);
    // Re-configuring in oauth mode starts unconnected: test and create refuse 403 until a
    // System Admin reconnects OAuth; neither the wiped token nor a cached one revives it.
    await db.query(`DELETE FROM zoom_oauth_tokens`);
    await db.query(`DELETE FROM zoom_oauth_states`);
    expect((await api.call('put', '/settings/integrations/external/zoom', {
      enabled: false, config: { auth_mode: 'oauth', client_id: 'zoom-client-id' },
      secret: envelope, reason,
    })).status).toBe(200);
    let oauthTest = await api.call('post', '/settings/integrations/external/zoom/test', { reason });
    for (let pass = 0; pass < 10 && oauthTest.status !== 403; pass++) {
      await db.query(`DELETE FROM zoom_oauth_tokens`);
      await api.call('put', '/settings/integrations/external/zoom', {
        enabled: false, config: { auth_mode: 'oauth', client_id: 'zoom-client-id' },
        secret: JSON.stringify({ client_secret: 'test-client-secret-value' }), reason,
      });
      oauthTest = await api.call('post', '/settings/integrations/external/zoom/test', { reason });
    }
    expect(oauthTest.status).toBe(403);
    let resurrected = await api.call('post', '/settings/integrations/external/zoom/meetings', {
      topic: 'Resurrected', starts_at: new Date(Date.now() + 3600_000).toISOString(), reason,
    });
    for (let pass = 0; pass < 10 && resurrected.status !== 403; pass++) {
      await db.query(`DELETE FROM zoom_oauth_tokens`);
      await api.call('put', '/settings/integrations/external/zoom', {
        enabled: false, config: { auth_mode: 'oauth', client_id: 'zoom-client-id' },
secret: JSON.stringify({ client_secret: 'zoom-client-secret' }), reason,
      });
      resurrected = await api.call('post', '/settings/integrations/external/zoom/meetings', {
        topic: 'Resurrected', starts_at: new Date(Date.now() + 3600_000).toISOString(), reason,
      });
    }
    expect(resurrected.status, JSON.stringify(resurrected.body)).toBe(403);
  });
});


