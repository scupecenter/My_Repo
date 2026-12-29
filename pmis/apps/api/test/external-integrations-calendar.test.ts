import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { calendarGoogleEventId, calendarOutlookNextLink } from '../src/integrations/external-integrations.service';
import { adminApi, externalIntegrationsLock, grantProfile, loggedIn, makeUser, releaseExternalIntegrationsLock, resetExternalIntegrations, startApp, superDb, Api, TEST_TOTP_ENC_KEY } from './helpers';
import { calendarFingerprint, calendarMappedField, calendarOauthParts, extActivationProof, integrationEncKeys, EXT_ACTIVATION_PROOF_KEY, EXT_ACTIVATION_PROOF_TTL_MS } from '../src/integrations/external-integrations.service';

// The provider is unreachable in tests (bad key, 502), so a successful test
// cannot be produced through the door here: seed the exact proof a successful
// test would store, to prove the gate itself. The door's proof-writing path
// is covered by the schedule/Jira pattern and the failed-test revocation below.
async function seedProof(config: Record<string, unknown>, secretPart: string): Promise<void> {
  const key = integrationEncKeys(TEST_TOTP_ENC_KEY)![0]!;
  const proof = extActivationProof(key, 'calendar', calendarFingerprint(config, secretPart, calendarOauthParts({})), Date.now() + EXT_ACTIVATION_PROOF_TTL_MS);
  await db.query(
    `UPDATE ext_integration_settings SET config = config || jsonb_build_object($1::text, $2::jsonb) WHERE kind = 'calendar'`,
    [EXT_ACTIVATION_PROOF_KEY, JSON.stringify(proof)]);
}

/** Calendar sync (migration 9993): off by default, testable before activation, split credential fields with partial rotation, delete with no resurrection, links verify the local row, provider unreachable is 502. */
let app: NestExpressApplication;
let db: Pg;
let lock: Pg;
// Serialise on the external-integrations advisory lock: sibling suites reset
// every kind (calendar included) on the shared test database.
beforeAll(async () => {
  lock = await externalIntegrationsLock();
  app = await startApp();
  db = await superDb();
  const { api } = await adminApi(app, db);
  await resetExternalIntegrations(api, 'calendar sync test');
}, 600_000);
afterAll(async () => {
  try {
    const { api } = await adminApi(app, db);
    await resetExternalIntegrations(api, 'calendar sync test');
  } finally {
    await app.close();
    await db.end();
    await releaseExternalIntegrationsLock(lock);
  }
});

const GOOGLE_KEY = JSON.stringify({ client_email: 'cal@test.iam.gserviceaccount.com', private_key: '-----BEGIN PRIVATE KEY-----\ninvalid\n-----END PRIVATE KEY-----\n' });
const SECRET = JSON.stringify({ google_service_account_key: GOOGLE_KEY });
const reason = 'calendar sync test';
const UNKNOWN_ID = '00000000-0000-0000-0000-000000000000';

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

describe('calendar sync integration (9993)', () => {
  it('off refuses links and pull; the connection test runs before activation; enabling names every missing field and credential part', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/calendar/links',
      { entity_type: 'task', local_id: UNKNOWN_ID, reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/external/calendar/pull', { reason })).status).toBe(403);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/calendar/links')).status).toBe(403);
    expect((await v.call('post', '/settings/integrations/external/calendar/test-connection', { reason })).status).toBe(403);

    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: {}, secret: SECRET, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google' }, secret: SECRET, reason })).status).toBe(422);
    // A raw non-envelope secret is refused: credentials live in their own fields.
    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: false, config: { calendar_provider: 'google', calendar_id: 'primary' }, secret: 'raw-calendar-secret-0123456789', reason })).status).toBe(422);
    // Enabling Google with only the Outlook credential names the missing Google part.
    const wrongPart = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary' },
        secret: JSON.stringify({ outlook_client_secret: 'outlook-secret-0123456789' }), reason });
    expect(wrongPart.status).toBe(422);
    expect(JSON.stringify(wrongPart.body)).toContain('google_service_account_key');

    // Configured but still off: save succeeds, the test reaches the provider (502 with the
    // bad key, never 403 for being off), and sync doors keep refusing while off.
    const configured = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: false, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, secret: SECRET, reason });
    expect(configured.status).toBe(200);
    expect(configured.body.enabled).toBe(false);
    expect(configured.body.has_secret).toBe(true);
    expect(JSON.stringify(configured.body)).not.toContain('invalid');
    const testedOff = await api.call('post', '/settings/integrations/external/calendar/test-connection', { reason });
    expect(testedOff.status).toBe(502);
    expect((await api.call('post', '/settings/integrations/external/calendar/pull', { reason })).status).toBe(403);

    // Activation gate: the failed test above left no proof, so enabling is refused.
    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, reason })).status).toBe(422);
    await seedProof({ calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, GOOGLE_KEY);
    const saved = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, reason });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain('invalid');
  });

  it('a link to a local row that does not exist is 404; the list carries the recorded connection test', async () => {
    const { api } = await adminApi(app, db);
    // Self-contained setup: shared calendar state may be reset or rewritten
    // by other files in the shard between tests.
    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: false, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, secret: SECRET, reason })).status).toBe(200);
    await seedProof({ calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, GOOGLE_KEY);
    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, reason })).status).toBe(200);
    expect((await api.call('post', '/settings/integrations/external/calendar/links',
      { entity_type: 'task', local_id: UNKNOWN_ID, reason })).status).toBe(404);
    expect((await api.call('post', '/settings/integrations/external/calendar/links',
      { entity_type: 'site', local_id: UNKNOWN_ID, reason })).status).toBe(404);
    // Record a connection test in this test itself: sync-log rows are shared
    // state other files in the shard may reset between tests.
    expect((await api.call('post', '/settings/integrations/external/calendar/test-connection', { reason })).status).toBe(502);
    const list = await api.call('get', '/settings/integrations/external/calendar/links');
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([]);
    // The connection test above recorded a connection_test sync-log row.
    expect(list.body.events.length).toBeGreaterThan(0);
    expect(list.body.events[0].event_type).toBe('connection_test');
  });

  it('push of an unknown link is 404; pull and busy times are 502 while the provider is unreachable', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/calendar/links/00000000-0000-0000-0000-000000000000/push',
      { reason })).status).toBe(404);
    const pull = await api.call('post', '/settings/integrations/external/calendar/pull',
      { time_min: '2026-12-11T00:00:00Z', time_max: '2026-12-12T00:00:00Z', reason });
    expect(pull.status).toBe(502);
    const busy = await api.call('get', '/settings/integrations/external/calendar/freebusy?time_min=2026-12-11T00:00:00Z&time_max=2026-12-12T00:00:00Z');
    expect(busy.status).toBe(502);
  });

  it('connection test refuses a viewer and fails closed against the provider with a bad secret', async () => {
    const { api } = await adminApi(app, db);
    const v = await viewer();
    expect((await v.call('post', '/settings/integrations/external/calendar/test-connection', { reason })).status).toBe(403);
    const tested = await api.call('post', '/settings/integrations/external/calendar/test-connection', { reason });
    expect([502, 500]).toContain(tested.status);
    expect(JSON.stringify(tested.body)).not.toContain('invalid');
  });
  it('partial rotation merges over the envelope; Outlook app-only names its missing fields; the other credential survives', async () => {
    const { api } = await adminApi(app, db);
    // Rotate only the Outlook credential while Google is enabled.
    const rotated = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' },
        secret: JSON.stringify({ outlook_client_secret: 'outlook-secret-0123456789' }), reason });
    expect(rotated.status).toBe(200);
    expect(rotated.body.has_secret).toBe(true);
    expect(JSON.stringify(rotated.body)).not.toContain('outlook-secret');
    // Outlook without client_id/tenant_id/outlook_user_id is 422 naming them.
    const missing = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'outlook', calendar_id: 'cal-1' }, reason });
    expect(missing.status).toBe(422);
    expect(JSON.stringify(missing.body)).toContain('outlook_user_id');
    // With every field, the stored Outlook credential (rotated in above) enables it.
    await seedProof({ calendar_provider: 'outlook', calendar_id: 'cal-1', client_id: 'client-1', tenant_id: 'tenant-1', outlook_user_id: 'owner@example.com' }, 'outlook-secret-0123456789');
    const outlook = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'outlook', calendar_id: 'cal-1', client_id: 'client-1', tenant_id: 'tenant-1', outlook_user_id: 'owner@example.com' }, reason });
    expect(outlook.status).toBe(200);
    // And the Google credential survived the Outlook rotation: switching back needs no secret.
    await seedProof({ calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, GOOGLE_KEY);
    const back = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli' }, reason });
    expect(back.status).toBe(200);
    expect(back.body.has_secret).toBe(true);
  });

  it('the configured direction gates push and pull, not just labels them', async () => {
    const { api } = await adminApi(app, db);
    const inbound = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli', direction: 'inbound' }, reason });
    expect(inbound.status).toBe(200);
    // Inbound-only: push refuses before any provider write; pull still runs (502, bad key).
    expect((await api.call('post', '/settings/integrations/external/calendar/links/00000000-0000-0000-0000-000000000000/push',
      { reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/external/calendar/pull', { reason })).status).toBe(502);
    const outbound = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli', direction: 'outbound' }, reason });
    expect(outbound.status).toBe(200);
    // Outbound-only: pull refuses before any provider read.
    expect((await api.call('post', '/settings/integrations/external/calendar/pull', { reason })).status).toBe(403);
    const twoWay = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli', direction: 'two_way' }, reason });
    expect(twoWay.status).toBe(200);
  });

  it('sync_interval_minutes is bounded 5-1440 and stored for the scheduled sync', async () => {
    const { api } = await adminApi(app, db);
    const base = { calendar_provider: 'google', calendar_id: 'primary', timezone: 'Africa/Tripoli', direction: 'two_way' };
    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { ...base, sync_interval_minutes: 4 }, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { ...base, sync_interval_minutes: 1441 }, reason })).status).toBe(422);
    const ok = await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { ...base, sync_interval_minutes: 30 }, reason });
    expect(ok.status).toBe(200);
    expect(ok.body.config.sync_interval_minutes).toBe(30);
  });

  it('draft test tests unsaved values, names missing draft fields and persists no draft config', async () => {
    const { api } = await adminApi(app, db);
    const missing = await api.call('post', '/settings/integrations/external/calendar/test-connection',
      { config: { calendar_provider: 'outlook', calendar_id: 'draft-cal' }, reason });
    expect(missing.status).toBe(422);
    expect(JSON.stringify(missing.body)).toContain('outlook_user_id');
    const draft = await api.call('post', '/settings/integrations/external/calendar/test-connection',
      { config: { calendar_provider: 'google', calendar_id: 'draft-only-calendar' }, secret: SECRET, reason });
    expect(draft.status).toBe(502); // bad key reaches the provider; the draft was tested
    const settings = await api.call('get', '/settings/integrations/external');
    const cal = settings.body.items.find((i: { kind: string }) => i.kind === 'calendar');
    expect(cal.config.calendar_id).not.toBe('draft-only-calendar'); // draft never persisted
  });

  it('delete wipes config, secret, links, connections and outbox and nothing revives', async () => {
    const { api } = await adminApi(app, db);
    await db.query(`INSERT INTO automation_event_outbox (dedupe_key, source, event, subject, subject_key)
      VALUES ('calendar:push:delete-me', 'calendar', 'calendar_push', '{}'::jsonb, 'calendar:push:delete-me')
      ON CONFLICT (dedupe_key) DO NOTHING`);
    const deleted = await api.call('delete', '/settings/integrations/external/calendar', { reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.enabled).toBe(false);
    expect(deleted.body.has_secret).toBe(false);
    expect(deleted.body.config).toEqual({});
    expect((await db.query(`SELECT count(*)::int AS n FROM automation_event_outbox WHERE source = 'calendar'`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT count(*)::int AS n FROM sync_events WHERE system = 'calendar'`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT count(*)::int AS n FROM calendar_connections`)).rows[0].n).toBe(0);
    expect((await api.call('post', '/settings/integrations/external/calendar/test-connection', { reason })).status).toBe(422);
    expect((await api.call('post', '/settings/integrations/external/calendar/links',
      { entity_type: 'task', local_id: UNKNOWN_ID, reason })).status).toBe(403);
    // Re-enabling from the wiped state without a new credential is refused (no resurrection).
    expect((await api.call('put', '/settings/integrations/external/calendar',
      { enabled: true, config: { calendar_provider: 'google', calendar_id: 'primary' }, reason })).status).toBe(422);
  });
});

describe('calendar pagination/idempotency helpers', () => {
  it('deterministic Google id is stable and base32hex; Outlook nextLink is host-pinned', () => {
    const id = calendarGoogleEventId('00000000-0000-0000-0000-000000000001');
    expect(id).toBe(calendarGoogleEventId('00000000-0000-0000-0000-000000000001'));
    expect(id).toMatch(/^[a-v0-9]{5,1024}$/);
    expect(calendarOutlookNextLink('https://graph.microsoft.com/v1.0/x?$skiptoken=1')).toContain('graph.microsoft.com');
    expect(calendarOutlookNextLink('https://169.254.169.254/latest')).toBeNull();
    expect(calendarOutlookNextLink('http://graph.microsoft.com/v1.0/x')).toBeNull();
  });
  it('custom field mapping reads safe dotted paths and never a prototype walk', () => {
    const item = { custom: { headline: 'Mapped', when: { at: '2026-12-20T09:00:00Z' } } };
    expect(calendarMappedField(item, 'custom.headline', 'fallback')).toBe('Mapped');
    expect(calendarMappedField(item, 'custom.when.at', null)).toBe('2026-12-20T09:00:00Z');
    expect(calendarMappedField(item, '__proto__.polluted', 'fallback')).toBe('fallback');
    expect(calendarMappedField(item, 'missing.path', 'fallback')).toBe('fallback');
  });
});
