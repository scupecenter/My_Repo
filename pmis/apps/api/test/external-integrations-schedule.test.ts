import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adminApi, grantProfile, loggedIn, makeUser, startApp, superDb, Api, TEST_TOTP_ENC_KEY } from './helpers';
import { extActivationProof, integrationEncKeys, scheduleFingerprint, EXT_ACTIVATION_PROOF_KEY, EXT_ACTIVATION_PROOF_TTL_MS } from '../src/integrations/external-integrations.service';

/** Project schedule sync (migration 9622): off by default, admin-activated, import counts bad tasks, export returns the payload when no provider API is set. */
let app: NestExpressApplication;
let db: Pg;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await app.close();
  await db.end();
});

const SECRET = 'test-schedule-token-0123456789';
const reason = 'schedule sync test';
const UNKNOWN_ID = '00000000-0000-0000-0000-000000000000';
async function seedProof(config: Record<string, unknown>): Promise<void> {
  const key = integrationEncKeys(TEST_TOTP_ENC_KEY)![0]!;
  const proof = extActivationProof(key, 'schedule', scheduleFingerprint(config, SECRET), Date.now() + EXT_ACTIVATION_PROOF_TTL_MS);
  await db.query(`UPDATE ext_integration_settings SET config = config || jsonb_build_object($1::text, $2::jsonb) WHERE kind = 'schedule'`,
    [EXT_ACTIVATION_PROOF_KEY, JSON.stringify(proof)]);
}

async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

describe('project schedule sync integration (9622)', () => {
  it('off refuses import and export; enabling needs a provider and a project key; the secret is never returned', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/schedule/import',
      { template: 'schedule-import', version: 1, provider: 'p6', project_key: 'SHAM_P6', tasks: [], reason })).status).toBe(403);
    expect((await api.call('post', '/settings/integrations/external/schedule/export',
      { reason })).status).toBe(403);

    const v = await viewer();
    expect((await v.call('get', '/settings/integrations/external/schedule/links')).status).toBe(403);

    expect((await api.call('put', '/settings/integrations/external/schedule',
      { enabled: true, config: {}, secret: SECRET, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/schedule',
      { enabled: true, config: { schedule_provider: 'p6' }, secret: SECRET, reason })).status).toBe(422);
    // Activation gate: enabling without a fresh successful test is refused.
    expect((await api.call('put', '/settings/integrations/external/schedule',
      { enabled: true, config: { schedule_provider: 'p6', project_key: 'SHAM_P6', file_format: 'xer' }, secret: SECRET, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/schedule',
      { enabled: false, config: { schedule_provider: 'p6', project_key: 'SHAM_P6', file_format: 'xer' }, secret: SECRET, reason })).status).toBe(200);
    const tested = await api.call('post', '/settings/integrations/external/schedule/test-connection', { reason });
    expect(tested.status).toBe(200);
    expect(tested.body.ok).toBe(false);
    expect(tested.body.mode).toBe('file');
    expect(tested.body.activation_proof_expires_at).toBeUndefined();
    await seedProof({ schedule_provider: 'p6', project_key: 'SHAM_P6', file_format: 'xer' });
    expect(JSON.stringify(tested.body)).not.toContain(SECRET);
    const saved = await api.call('put', '/settings/integrations/external/schedule',
      { enabled: true, config: { schedule_provider: 'p6', project_key: 'SHAM_P6', file_format: 'xer' }, secret: SECRET, reason });
    expect(saved.status).toBe(200);
    expect(saved.body.enabled).toBe(true);
    expect(saved.body.has_secret).toBe(true);
    expect(JSON.stringify(saved.body)).not.toContain(SECRET);
  });

  it('a link to a local row that does not exist is 404; the list is empty otherwise', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/schedule/links',
      { entity_type: 'task', local_id: UNKNOWN_ID, external_id: 'EXT-1', reason })).status).toBe(404);
    const list = await api.call('get', '/settings/integrations/external/schedule/links');
    expect(list.status).toBe(200);
    expect(list.body.items).toEqual([]);
    expect(list.body.runs).toEqual([]);
  });

  it('import counts a task with no local record as an error and does not abort; export returns the payload when no provider API is set', async () => {
    const { api } = await adminApi(app, db);
    expect((await api.call('post', '/settings/integrations/external/schedule/import',
      { template: 'other', version: 1, provider: 'p6', project_key: 'SHAM_P6', tasks: [], reason })).status).toBe(422);
    expect((await api.call('post', '/settings/integrations/external/schedule/import',
      { template: 'schedule-import', version: 1, provider: 'ms_project', project_key: 'SHAM_P6', tasks: [], reason })).status).toBe(422);
    expect((await api.call('post', '/settings/integrations/external/schedule/import',
      { template: 'schedule-import', version: 1, provider: 'p6', project_key: 'OTHER', tasks: [], reason })).status).toBe(422);
    const imported = await api.call('post', '/settings/integrations/external/schedule/import',
      { template: 'schedule-import', version: 1, provider: 'p6', project_key: 'SHAM_P6', mode: 'apply', confirm: true, tasks: [{ external_id: 'EXT-1', entity_type: 'task', local_id: UNKNOWN_ID, planned_start: '2026-12-14' }], reason });
    expect(imported.status).toBe(200);
    expect(imported.body.run_id).toBeTruthy();
    expect(imported.body.counts.errors).toBe(1);
    expect(imported.body.counts.imported).toBe(0);
    // Preview writes nothing and classifies duplicates/conflicts inside the file.
    const preview = await api.call('post', '/settings/integrations/external/schedule/import', {
      template: 'schedule-import', version: 1, provider: 'p6', project_key: 'SHAM_P6', mode: 'preview',
      tasks: [
        { external_id: 'EXT-PREV', entity_type: 'task', local_id: UNKNOWN_ID },
        { external_id: 'EXT-PREV', entity_type: 'task', local_id: UNKNOWN_ID },
        { external_id: 'EXT-PREV', entity_type: 'site', local_id: UNKNOWN_ID },
      ],
      reason,
    });
    expect(preview.status).toBe(201);
    expect(preview.body.mode).toBe('preview');
    expect(preview.body.previewed).toBe(1);
    expect(preview.body.duplicates).toBe(1);
    expect(preview.body.conflicts).toBe(1);
    expect(preview.body.imported).toBe(0);
    expect(preview.body.requires_confirmation).toBe(true);
    const tpl = await api.call('get', '/settings/integrations/external/schedule/import-template');
    expect(tpl.status).toBe(200);
    expect(tpl.body.template).toBe('schedule-import');
    expect(tpl.body.providers).toEqual(['ms_project', 'p6']);
    expect(tpl.body.field_map.external_id).toBe('link.external_id');
    // A foreign field in a task row is refused whole (strict structure), nothing written.
    expect((await api.call('post', '/settings/integrations/external/schedule/import', {
      template: 'schedule-import', version: 1, provider: 'p6', project_key: 'SHAM_P6', mode: 'apply', confirm: true,
      tasks: [{ external_id: 'EXT-FOREIGN', foreign_field: 'x' }], reason })).status).toBe(422);
    const linksAfterPreview = await api.call('get', '/settings/integrations/external/schedule/links');
    expect((linksAfterPreview.body.items as Record<string, unknown>[])
      .some((l) => l.external_id === 'EXT-PREV')).toBe(false);
    // A file format from the other provider is refused at enable time.
    expect((await api.call('put', '/settings/integrations/external/schedule',
      { enabled: true, config: { schedule_provider: 'p6', project_key: 'SHAM_P6', file_format: 'mpp' }, secret: SECRET, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/schedule',
      { enabled: true, config: { schedule_provider: 'ms_project', project_key: 'SHAM_MSP', file_format: 'xer' }, secret: SECRET, reason })).status).toBe(422);
    expect((await api.call('put', '/settings/integrations/external/schedule',
      { enabled: true, config: { schedule_provider: 'p6', project_key: 'SHAM_P6', file_format: 'xer' }, secret: SECRET, reason })).status).toBe(200);

    const exported = await api.call('post', '/settings/integrations/external/schedule/export', { reason });
    expect(exported.status).toBe(200);
    expect(exported.body.payload.provider).toBe('p6');
    expect(exported.body.payload.project_key).toBe('SHAM_P6');
    expect(exported.body.payload.tasks).toEqual([]);
  });

  it('MS Project independently: preview classifies, conflicting apply refused whole, no partial', async () => {
    const { api } = await adminApi(app, db);
    // Changing the connection while enabled needs a fresh test of the new values first.
    expect((await api.call('put', '/settings/integrations/external/schedule',
      { enabled: true, config: { schedule_provider: 'ms_project', project_key: 'SHAM_MSP', file_format: 'mpp' }, secret: SECRET, reason })).status).toBe(422);
    const draftTest = await api.call('post', '/settings/integrations/external/schedule/test-connection',
      { config: { schedule_provider: 'ms_project', project_key: 'SHAM_MSP', file_format: 'mpp' }, secret: SECRET, reason });
    expect(draftTest.body.ok).toBe(false);
    await seedProof({ schedule_provider: 'ms_project', project_key: 'SHAM_MSP', file_format: 'mpp' });
    expect((await api.call('put', '/settings/integrations/external/schedule',
      { enabled: true, config: { schedule_provider: 'ms_project', project_key: 'SHAM_MSP', file_format: 'mpp' }, secret: SECRET, reason })).status).toBe(200);
    const file = { template: 'schedule-import', version: 1, provider: 'ms_project', project_key: 'SHAM_MSP',
      tasks: [{ external_id: 'MSP-1', entity_type: 'task', local_id: UNKNOWN_ID }, { external_id: 'MSP-1', entity_type: 'site', local_id: UNKNOWN_ID }], reason };
    const preview = await api.call('post', '/settings/integrations/external/schedule/import', { ...file, mode: 'preview' });
    expect(preview.body.provider).toBe('ms_project'); expect(preview.body.conflicts).toBe(1);
    const unconfirmed = await api.call('post', '/settings/integrations/external/schedule/import', { ...file, mode: 'apply' });
    expect(unconfirmed.body.status).toBe('confirmation_required'); expect(unconfirmed.body.imported).toBe(0);
    const applied = await api.call('post', '/settings/integrations/external/schedule/import', { ...file, mode: 'apply', confirm: true });
    expect(applied.body.status).toBe('refused'); expect(applied.body.imported).toBe(0);
    const links = await api.call('get', '/settings/integrations/external/schedule/links');
    expect((links.body.items as Record<string, unknown>[]).some((l) => l.external_id === 'MSP-1')).toBe(false);
    expect((await api.call('post', '/settings/integrations/external/schedule/import',
      { template: 'schedule-import', version: 1, provider: 'p6', project_key: 'SHAM_P6', tasks: [], reason })).status).toBe(422);
  });

  it('native file import previews, sync needs a base_url, webhook is off, delete is complete', async () => {
    const { api } = await adminApi(app, db);
    // Native XER content for the configured MS Project provider is refused by name.
    const wrong = await api.call('post', '/settings/integrations/external/schedule/import-file',
      { format: 'xer', content: 'ERMHDR\t19.12', mode: 'preview', reason });
    expect(wrong.status).toBe(422);
    const xml = ['<?xml version="1.0"?>', '<Project xmlns="http://schemas.microsoft.com/project">',
      '<Name>SHAM_MSP</Name><Tasks><Task><UID>11</UID><Name>Design</Name><WBS>W1</WBS>',
      '<Start>2026-01-05T08:00:00</Start><Finish>2026-01-20T17:00:00</Finish></Task></Tasks></Project>'].join('');
    const preview = await api.call('post', '/settings/integrations/external/schedule/import-file',
      { format: 'xml', content: xml, mode: 'preview', reason });
    expect(preview.status).toBe(200);
    expect(preview.body.parsed_tasks).toBe(1);
    expect(preview.body.imported).toBe(0);
    // No provider base_url configured: API sync names the missing setting.
    expect((await api.call('post', '/settings/integrations/external/schedule/sync', { reason })).status).toBe(422);
    // Webhook off (no webhook secret/switch): unsigned delivery is refused.
    expect((await api.call('post', '/integrations/schedule/webhook', { tasks: [] })).status).toBe(401);
    // Delete: unknown link 404; complete delete disables, clears the secret and empties data.
    expect((await api.call('delete', `/settings/integrations/external/schedule/links/${UNKNOWN_ID}`,
      { reason })).status).toBe(404);
    const deleted = await api.call('delete', '/settings/integrations/external/schedule', { reason });
    expect(deleted.status).toBe(200);
    expect(deleted.body.deleted).toBe(true);
    const list = await api.call('get', '/settings/integrations/external/schedule/links');
    expect(list.body.items).toEqual([]);
    expect(list.body.runs).toEqual([]);
    const settings = await api.call('get', '/settings/integrations/external');
    const schedule = (settings.body.items as Record<string, unknown>[]).find((i) => i.kind === 'schedule');
    expect(schedule?.enabled).toBe(false);
    expect(schedule?.has_secret).toBe(false);
    expect(JSON.stringify(settings.body)).not.toContain(SECRET);
  });
});
