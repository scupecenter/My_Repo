import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { type Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Contract 0.15.10870: Client Setup migration/import and commercial checklist. Both sections are off by default;
 * a preview stages rows without writing the target table, apply creates, undo deactivates, and the seeded
 * checklist steps can be ticked. Admin only. Fake placeholder data only.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let plain: Actor;
let regionCode: string;
const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
const siteA = `CS-${suffix}-A`;
const siteB = `CS-${suffix}-B`;

interface RunBody {
  id: string;
  status: string;
  version: number;
  counts: { total: number; create: number; update: number; skip: number; error: number; applied: number; undone: number };
  rows: { row_no: number; source_key: string | null; action: string; status: string; target_id: string | null }[];
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  const r = await db.query('SELECT code FROM regions ORDER BY id LIMIT 1');
  regionCode = r.rows[0].code as string;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const migrationSettings = (enabled: boolean, notify = false) => ({
  reason: 'client setup test',
  enabled,
  allowed_entities: ['sites', 'users', 'companies', 'document_types'],
  max_rows: 5000,
  max_file_mb: 10,
  duplicate_policy: 'skip',
  allow_update_existing: false,
  require_reason: true,
  allow_undo: true,
  default_region_code: null,
  notify_on_complete: notify,
});

const checklistSettings = (enabled: boolean, notify = false) => ({
  reason: 'client setup test',
  enabled,
  require_owner: false,
  require_evidence: false,
  notify_overdue: notify,
  overdue_grace_days: 0,
  allow_custom_steps: true,
});

describe('client setup (0.15.10870)', () => {
  it('refuses a preview while migration/import is off, and refuses a non-admin', async () => {
    const get = await admin.api.call('get', '/settings/client-setup/migration-import');
    expect(get.status).toBe(200);
    expect(get.body.enabled).toBe(false);
    const res = await admin.api.call('post', '/settings/client-setup/migration-import/runs', {
      entity: 'sites', source_name: 'test', file_name: 'sites.csv', format: 'csv',
      content_text: `code,name,region\n${siteA},Alpha,${regionCode}\n`,
      mapping: { site_code: 'code', name: 'name', region_code: 'region' },
      reason: 'client setup test',
    });
    expect(res.status).toBe(422);
    expect((await plain.api.call('get', '/settings/client-setup/migration-import')).status).toBe(403);
    expect((await plain.api.call('get', '/settings/client-setup/commercial-checklist/items')).status).toBe(403);
  });

  it('previews, applies, reports and undoes a sites CSV without writing targets at preview', async () => {
    const before = await admin.api.call('get', '/settings/client-setup/migration-import');
    const put = await admin.api.call('put', '/settings/client-setup/migration-import', migrationSettings(true),
      { 'if-match': `"${before.body.version}"` });
    expect(put.status).toBe(200);
    expect(put.body.enabled).toBe(true);

    const csv = `code,name,region\n${siteA},"Alpha, One",${regionCode}\n${siteB},,${regionCode}\n${siteB}-2,Beta,${regionCode}\n`;
    const preview = await admin.api.call('post', '/settings/client-setup/migration-import/runs', {
      entity: 'sites', source_name: 'test', file_name: 'sites.csv', format: 'csv', content_text: csv,
      mapping: { site_code: 'code', name: 'name', region_code: 'region' },
      reason: 'client setup test',
    });
    expect(preview.status).toBe(201);
    const run = preview.body as RunBody;
    expect(run.status).toBe('previewed');
    expect(run.counts).toMatchObject({ total: 3, create: 2, error: 1 });
    expect(run.rows.find((r) => r.source_key === siteA)?.action).toBe('create');
    const staged = await db.query('SELECT count(*)::int AS c FROM sites WHERE site_code LIKE $1', [`CS-${suffix}%`]);
    expect(staged.rows[0].c).toBe(0);

    const applied = await admin.api.call('post', `/settings/client-setup/migration-import/runs/${run.id}/apply`,
      { reason: 'client setup test' }, { 'if-match': `"${run.version}"` });
    expect(applied.status).toBe(200);
    expect((applied.body as RunBody).status).toBe('applied');
    expect((applied.body as RunBody).counts.applied, JSON.stringify(applied.body)).toBe(2);
    const created = await db.query('SELECT site_code, is_active FROM sites WHERE site_code LIKE $1 ORDER BY site_code', [`CS-${suffix}%`]);
    expect(created.rows).toHaveLength(2);
    expect(created.rows.every((r: { is_active: boolean }) => r.is_active)).toBe(true);

    const report = await admin.api.call('get', `/settings/client-setup/migration-import/runs/${run.id}/report.csv`);
    expect(report.status).toBe(200);
    expect(report.text).toContain('row_no,source_key,action,status,errors,target_id');
    expect(report.text).toContain(siteA);

    const undone = await admin.api.call('post', `/settings/client-setup/migration-import/runs/${run.id}/undo`,
      { reason: 'client setup test' });
    expect(undone.status).toBe(200);
    expect((undone.body as RunBody).status).toBe('undone');
    expect((undone.body as RunBody).counts.undone).toBe(2);
    const after = await db.query('SELECT is_active FROM sites WHERE site_code LIKE $1', [`CS-${suffix}%`]);
    expect(after.rows.every((r: { is_active: boolean }) => !r.is_active)).toBe(true);

    const now = await admin.api.call('get', '/settings/client-setup/migration-import');
    await admin.api.call('put', '/settings/client-setup/migration-import', migrationSettings(false),
      { 'if-match': `"${now.body.version}"` });
  });

  it('seeds the checklist steps, patches one done and summarises', async () => {
    const before = await admin.api.call('get', '/settings/client-setup/commercial-checklist');
    expect(before.body.enabled).toBe(false);
    const put = await admin.api.call('put', '/settings/client-setup/commercial-checklist', checklistSettings(true),
      { 'if-match': `"${before.body.version}"` });
    expect(put.status).toBe(200);

    const list = await admin.api.call('get', '/settings/client-setup/commercial-checklist/items');
    expect(list.status).toBe(200);
    const keys = (list.body.items as { step_key: string }[]).map((i) => i.step_key);
    for (const k of ['installation', 'branding', 'trial', 'users', 'permissions', 'data_import', 'documents', 'training', 'go_live']) {
      expect(keys).toContain(k);
    }
    expect(list.body.summary.total).toBeGreaterThanOrEqual(9);

    const first = (list.body.items as { id: string; step_key: string; version: number; verify: { state: string } }[])
      .find((i) => i.step_key === 'installation')!;
    expect(['verified', 'not_verified', 'manual']).toContain(first.verify.state);
    const patched = await admin.api.call('patch', `/settings/client-setup/commercial-checklist/items/${first.id}`, {
      status: 'done', reason: 'client setup test', version: first.version,
    });
    expect(patched.status).toBe(200);
    const done = (patched.body.items as { step_key: string; status: string; completed_at: string | null }[])
      .find((i) => i.step_key === 'installation')!;
    expect(done.status).toBe('done');
    expect(done.completed_at).not.toBeNull();
    expect(patched.body.summary.done).toBeGreaterThanOrEqual(1);
    expect(patched.body.summary.percent).toBeGreaterThan(0);

    const now = await admin.api.call('get', '/settings/client-setup/commercial-checklist');
    await admin.api.call('put', '/settings/client-setup/commercial-checklist', checklistSettings(false),
      { 'if-match': `"${now.body.version}"` });
  });

  it('notifies through the central unit: import complete to the admins, overdue step to its owner once a day', async () => {
    const mig = await admin.api.call('get', '/settings/client-setup/migration-import');
    await admin.api.call('put', '/settings/client-setup/migration-import', migrationSettings(true, true),
      { 'if-match': `"${mig.body.version}"` });
    const siteC = `CS-${suffix}-C`;
    const preview = await admin.api.call('post', '/settings/client-setup/migration-import/runs', {
      entity: 'sites', source_name: 'test', file_name: 'sites.csv', format: 'csv',
      content_text: `code,name,region\n${siteC},Gamma,${regionCode}\n`,
      mapping: { site_code: 'code', name: 'name', region_code: 'region' },
      reason: 'client setup test',
    });
    expect(preview.status).toBe(201);
    const run = preview.body as RunBody;
    const applied = await admin.api.call('post', `/settings/client-setup/migration-import/runs/${run.id}/apply`,
      { reason: 'client setup test' }, { 'if-match': `"${run.version}"` });
    expect(applied.status).toBe(200);
    const importNotes = await db.query(
      `SELECT title, body, link FROM notifications WHERE user_id = $1 AND kind = 'client_setup_import'
        AND body LIKE '%1 applied%' ORDER BY created_at DESC LIMIT 1`, [admin.user.id]);
    expect(importNotes.rows).toHaveLength(1);
    expect(importNotes.rows[0].link).toBe('/admin/settings/client-setup/import');
    const migOff = await admin.api.call('get', '/settings/client-setup/migration-import');
    await admin.api.call('put', '/settings/client-setup/migration-import', migrationSettings(false),
      { 'if-match': `"${migOff.body.version}"` });

    const chk = await admin.api.call('get', '/settings/client-setup/commercial-checklist');
    await admin.api.call('put', '/settings/client-setup/commercial-checklist', checklistSettings(true, true),
      { 'if-match': `"${chk.body.version}"` });
    const list = await admin.api.call('get', '/settings/client-setup/commercial-checklist/items');
    const step = (list.body.items as { id: string; step_key: string; title_en: string; version: number }[])
      .find((i) => i.step_key === 'training')!;
    const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    const patched = await admin.api.call('patch', `/settings/client-setup/commercial-checklist/items/${step.id}`, {
      status: 'in_progress', owner_id: admin.user.id, due_date: yesterday,
      reason: 'client setup test', version: step.version,
    });
    expect(patched.status).toBe(200);
    const sent = await db.query('SELECT client_setup_checklist_overdue_notify() AS n');
    expect(Number(sent.rows[0].n)).toBeGreaterThanOrEqual(1);
    const overdueNotes = await db.query(
      `SELECT count(*)::int AS c FROM notifications WHERE user_id = $1 AND kind = 'client_setup_checklist_overdue'
        AND title = $2`, [admin.user.id, `Client setup step overdue: ${step.title_en}`]);
    expect(overdueNotes.rows[0].c).toBe(1);
    await db.query('SELECT client_setup_checklist_overdue_notify() AS n');
    const again = await db.query(
      `SELECT count(*)::int AS c FROM notifications WHERE user_id = $1 AND kind = 'client_setup_checklist_overdue'
        AND title = $2`, [admin.user.id, `Client setup step overdue: ${step.title_en}`]);
    expect(again.rows[0].c).toBe(1);

    const after = await admin.api.call('get', '/settings/client-setup/commercial-checklist/items');
    const current = (after.body.items as { id: string; step_key: string; version: number }[])
      .find((i) => i.step_key === 'training')!;
    await admin.api.call('patch', `/settings/client-setup/commercial-checklist/items/${current.id}`, {
      status: 'pending', owner_id: null, due_date: null, reason: 'client setup test', version: current.version,
    });
    const chkOff = await admin.api.call('get', '/settings/client-setup/commercial-checklist');
    await admin.api.call('put', '/settings/client-setup/commercial-checklist', checklistSettings(false),
      { 'if-match': `"${chkOff.body.version}"` });
  });
});
