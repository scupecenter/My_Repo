import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { Api, delegate, startApp } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Migrations 10340 and 10342 (contract 0.15.10342): reset at section and system level, and the gate key (C2-3). A section reset restores that
 * section's settings to their shipped values; a system reset restores every section at once. The suite runs in its own database
 * (TEST_DATABASE_URL_RST): it changes the idle-task alert, the interface features and the gate key, and resets them.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;        // a System Admin with step-up
let adminNoStep: Actor;  // a System Admin without step-up
let plain: Actor;        // a user with the Sites module only
let delegateAll: Actor;  // a delegate of admin.settings edit for all regions

beforeAll(async () => {
  app = await startApp({ databaseUrl: process.env.TEST_DATABASE_URL_RST as string });
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL_RST });
  await db.connect();
  admin = await plainAdmin(app, db);
  adminNoStep = await plainAdmin(app, db, false);
  plain = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  delegateAll = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [5], modules: null });
  await delegate(db, delegateAll.user.id, [['admin.settings', 'edit']]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
let mark = 0;
beforeEach(async () => {
  mark = Number((await q<{ m: string }>(db, 'SELECT coalesce(max(id), 0) AS m FROM audit_log'))[0]!.m);
});
const audit = (action: string, entityId?: string) =>
  q<{ entity_id: string; before: any; after: any; reason: string; actor_id: string }>(db,
    'SELECT entity_id, before, after, reason, actor_id FROM audit_log WHERE action = $1 AND id > $2' + (entityId ? ' AND entity_id = $3' : '') + ' ORDER BY id',
    entityId ? [action, mark, entityId] : [action, mark]);
const codes = (res: { body: any }): string[] => (res.body.errors ?? []).map((e: { path: string; code: string }) => `${e.path}:${e.code}`);

describe('settings reset (migrations 10340, 10342)', () => {
  it('the catalogue lists every resettable setting with its shipped value; only a System Admin reads it', async () => {
    expect((await plain.api.call('get', '/settings/reset-catalogue')).status).toBe(403);
    const res = await admin.api.call('get', '/settings/reset-catalogue');
    expect(res.status).toBe(200);
    const sections = Object.fromEntries(res.body.sections.map((s: { section: string; entries: any[] }) => [s.section, Object.fromEntries(s.entries.map((e) => [e.key, e]))]));
    expect(Object.keys(sections).sort()).toEqual(['alerts/policy', 'data/values', 'screens/interface', 'workflow/idle']);
    expect(sections['data/values']['invitations.expiry_hours'].shipped).toBe(72);
    expect(sections['data/values']['dashboard.snapshot_catchup_days'].shipped).toBe(7);
    expect(sections['data/values']['mail.retry_minutes'].shipped).toEqual([1, 5, 15, 60, 240]);
    expect(sections['data/values']['knowledge.page_size'].shipped).toBe(20);
    expect(sections['data/values']['backup.drive_keep_copies'].shipped).toBe(7);
    expect(sections['data/values']['settings.allow_system_reset'].shipped).toBe(true);
    expect(sections['screens/interface']['ui.features'].shipped).toMatchObject({ sections: { avatars: { style: 'gradient' } }, version: 0 });
    expect(sections['alerts/policy']['notifications.policy'].shipped).toEqual({ version: 0 });
    expect(sections['workflow/idle']['tasks.idle_alert'].shipped).toEqual({ enabled: true, version: 0 });
    expect(sections['workflow/idle']['dashboard.settings']).toMatchObject({ shipped: 2, field: 'stale_idle_days' });
  });

  it('a section preview shows what would change, with the value now and the shipped value', async () => {
    const cur = await admin.api.call('get', '/settings/idle-task-alert');
    const put = await admin.api.call('put', '/settings/idle-task-alert', { enabled: true, working_days: 4, reason: 'Reset test change' }, { 'If-Match': etag(cur) });
    expect(put.status).toBe(200);
    const preview = await admin.api.call('get', '/settings/sections/workflow-idle/reset-preview');
    expect(preview.status).toBe(200);
    expect(preview.body.section).toBe('workflow/idle');
    const byKey = Object.fromEntries(preview.body.entries.map((e: any) => [e.key, e]));
    expect(byKey['tasks.idle_alert'].before).toMatchObject({ enabled: true });
    expect(byKey['tasks.idle_alert'].after).toMatchObject({ enabled: true });
    expect(byKey['tasks.idle_alert'].after.version).toBeGreaterThan(0);
    expect(byKey['dashboard.settings']).toMatchObject({ before: 4, after: 2, field: 'stale_idle_days' });
    // the reset below restores it, so the next preview is empty
    const reset = await admin.api.call('post', '/settings/sections/workflow-idle/reset', { reason: 'Reset test restore' });
    expect(reset.status).toBe(200);
    const again = await admin.api.call('get', '/settings/sections/workflow-idle/reset-preview');
    expect(again.body.entries).toEqual([]);
  });

  it('a section with no catalogue entries answers 422 nothing_to_reset, naming the resettable sections', async () => {
    const res = await admin.api.call('get', '/settings/sections/sla-rules/reset-preview');
    expect(res.status).toBe(422);
    expect(codes(res)).toEqual(['/section:nothing_to_reset']);
    expect(JSON.stringify(res.body)).toContain('workflow/idle');
  });

  it('a section reset restores the section, audited per key; a delegate may do it, a plain user may not, a reason is mandatory', async () => {
    const cur = await admin.api.call('get', '/settings/idle-task-alert');
    await admin.api.call('put', '/settings/idle-task-alert', { enabled: false, working_days: 5, reason: 'Reset test change' }, { 'If-Match': etag(cur) });
    expect((await plain.api.call('post', '/settings/sections/workflow-idle/reset', { reason: 'No rights' })).status).toBe(403);
    expect((await delegateAll.api.call('post', '/settings/sections/workflow-idle/reset', {})).status).toBe(422);
    expect((await delegateAll.api.call('post', '/settings/sections/workflow-idle/reset', { reason: 'x' })).status).toBe(422);
    const res = await delegateAll.api.call('post', '/settings/sections/workflow-idle/reset', { reason: 'Back to the shipped values' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ section: 'workflow/idle', count: 2 });
    expect(res.body.reset.sort()).toEqual(['dashboard.settings', 'tasks.idle_alert']);
    const idle = await admin.api.call('get', '/settings/idle-task-alert');
    expect(idle.body).toMatchObject({ enabled: true, working_days: 2 });
    const rows = await audit('settings_reset');
    expect(rows.map((r) => r.entity_id).sort()).toEqual(['dashboard.settings', 'tasks.idle_alert']);
    expect(rows.find((r) => r.entity_id === 'tasks.idle_alert')!.reason).toBe('Back to the shipped values');
    expect(rows.find((r) => r.entity_id === 'dashboard.settings')!.after).toBe(2);
  });

  it('a section reset restores the gate key to its shipped value', async () => {
    const off = await admin.api.call('put', '/settings/allow-system-reset', { enabled: false, reason: 'Reset test change' });
    expect(off.status).toBe(200);
    expect(off.body).toEqual({ enabled: false });
    const res = await admin.api.call('post', '/settings/sections/data-values/reset', { reason: 'Back to the shipped values' });
    expect(res.status).toBe(200);
    expect(res.body.reset).toEqual(['settings.allow_system_reset']);
    expect((await admin.api.call('get', '/settings/allow-system-reset')).body).toEqual({ enabled: true });
  });

  it('a system reset restores every section, audited per key and once in aggregate, and tells the System Admins', async () => {
    const cur = await admin.api.call('get', '/settings/idle-task-alert');
    await admin.api.call('put', '/settings/idle-task-alert', { enabled: true, working_days: 6, reason: 'Reset test change' }, { 'If-Match': etag(cur) });
    const ui = await admin.api.call('get', '/settings/ui-features');
    const uiPut = await admin.api.call('put', '/settings/ui-features', { sections: { avatars: { style: 'initials', shape: 'circle', palette: 'brand', in_lists: true } }, reason: 'Reset test change' }, { 'If-Match': etag(ui) });
    expect(uiPut.status).toBe(200);
    const preview = await admin.api.call('get', '/settings/reset-all-preview');
    expect(preview.status).toBe(200);
    expect(preview.body.sections.map((s: { section: string }) => s.section).sort()).toEqual(['alerts/policy', 'data/values', 'screens/interface', 'workflow/idle']);
    const before = Number((await q<{ n: string }>(db, `SELECT count(*) AS n FROM notifications WHERE kind = 'security_alert' AND title LIKE 'Settings: all settings were reset%'`))[0]!.n);
    const res = await admin.api.call('post', '/settings/reset-all', { reason: 'Back to the shipped values' });
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(3);
    expect(res.body.reset.sort()).toEqual(['dashboard.settings', 'tasks.idle_alert', 'ui.features']);
    const idle = await admin.api.call('get', '/settings/idle-task-alert');
    expect(idle.body.working_days).toBe(2);
    const uiAfter = await admin.api.call('get', '/settings/ui-features');
    expect(uiAfter.body.sections.avatars.style).toBe('gradient');
    const rows = await audit('settings_reset');
    expect(rows.map((r) => r.entity_id).sort()).toEqual(['all', 'dashboard.settings', 'tasks.idle_alert', 'ui.features']);
    expect(rows.find((r) => r.entity_id === 'all')!.after).toMatchObject({ count: 3 });
    const after = await q<{ user_id: string; body: string }>(db, `SELECT user_id::text, body FROM notifications WHERE kind = 'security_alert' AND title LIKE 'Settings: all settings were reset%' ORDER BY created_at`);
    expect(after.length).toBeGreaterThan(before);
    expect(after.map((n) => n.user_id)).toContain(admin.user.id);
    expect(after.at(-1)!.body).toContain('Back to the shipped values');
  });

  it('a system reset needs a System Admin, a step-up and the gate key open', async () => {
    expect((await plain.api.call('post', '/settings/reset-all', { reason: 'No rights' })).status).toBe(403);
    expect((await plain.api.call('post', '/settings/reset-all', { reason: 'No rights' })).body.code).toBe('delegate_forbidden');
    const ns = await adminNoStep.api.call('post', '/settings/reset-all', { reason: 'No step-up' });
    expect(ns.status).toBe(401);
    expect(ns.body.code).toBe('step_up_required');
    await admin.api.call('put', '/settings/allow-system-reset', { enabled: false, reason: 'Gate test' });
    const closed = await admin.api.call('post', '/settings/reset-all', { reason: 'Gate closed' });
    expect(closed.status).toBe(403);
    expect(closed.body.code).toBe('action_forbidden');
    const open = await admin.api.call('put', '/settings/allow-system-reset', { enabled: true, reason: 'Gate test done' });
    expect(open.status).toBe(200);
    expect(open.body).toEqual({ enabled: true });
    expect((await plain.api.call('put', '/settings/allow-system-reset', { enabled: false, reason: 'No rights' })).status).toBe(403);
  });

  it('a reset refuses a body with anything but the reason', async () => {
    const res = await admin.api.call('post', '/settings/sections/workflow-idle/reset', { reason: 'Extra', section: 'workflow/idle' });
    expect(res.status).toBe(422);
    expect(codes(res)).toEqual(['/:unknown_key']);
  });

  it('nobody signed in gets 401', async () => {
    expect((await new Api(app).raw('get', '/settings/reset-catalogue')).status).toBe(401);
    expect((await new Api(app).raw('get', '/settings/sections/workflow-idle/reset-preview')).status).toBe(401);
    expect((await new Api(app).raw('get', '/settings/reset-all-preview')).status).toBe(401);
  });
});
