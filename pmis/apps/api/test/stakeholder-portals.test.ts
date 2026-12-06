import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { adminApi, API, grantProfile, loggedIn, makeUser, startApp, superDb, Api } from './helpers';

/** FT-07 (migration 4257): stakeholder portals — a read-only, account-free curated view over a region or a set of sites. */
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

/** A signed-in person with sites view only (no edit): creating a portal is forbidden for them. */
async function viewer(): Promise<Api> {
  const u = await makeUser(db, { assigned: false });
  await grantProfile(db, u.id, [['sites', 'view']]);
  await db.query("UPDATE users SET status = 'active' WHERE id = $1", [u.id]);
  return loggedIn(app, u);
}

async function makeSite(code: string): Promise<{ siteId: string }> {
  await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
     SELECT $1, $2, 1, id, now() FROM workflow_definitions WHERE version = 1`,
    [code, `portal test ${code}`],
  );
  const task = await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, planned_date, due_date, updated_at)
     SELECT s.id, 1, td.id, 'open', 0, 2, CURRENT_DATE, CURRENT_DATE + 7, now()
     FROM sites s JOIN task_definitions td ON td.workflow_id = s.workflow_version_id AND td.code = 'B9' WHERE s.site_code = $1
     RETURNING site_id`,
    [code],
  );
  const siteId = task.rows[0].site_id as string;
  const key = (await db.query(`SELECT register_key FROM register_definitions WHERE is_active ORDER BY register_key LIMIT 1`)).rows[0].register_key as string;
  await db.query(
    `INSERT INTO register_records (entity_id, is_current, register_key, site_id, region_id, state, current_level, levels_required, data)
     VALUES (gen_random_uuid(), true, $1, $2, 1, 'approved', 2, 2, '{}')`,
    [key, siteId],
  );
  const docType = (await db.query(`SELECT id FROM document_types ORDER BY code LIMIT 1`)).rows[0].id as string;
  await db.query(
    `INSERT INTO document_slots (site_id, region_id, doc_type_id, status) VALUES ($1, 1, $2, 'missing'), ($1, 1, $2, 'missing')`,
    [siteId, docType],
  );
  return { siteId };
}

const pub = (path: string) => request(app.getHttpServer()).get(`${API}${path}`);

describe('stakeholder portals (4257)', () => {
  it('create → list → public resolve + snapshot show the curated view, audited', async () => {
    const { api } = await adminApi(app, db);
    const { siteId } = await makeSite('ZZ-PORT-1');
    const res = await api.call('post', '/stakeholder-portals', { label: 'client view', region_id: 1, site_ids: [siteId], reason: 'portal test' });
    expect(res.status).toBe(201);
    const portal = res.body as Record<string, unknown>;
    expect(portal.path).toBe(`/portals/${portal.token}`);
    expect((portal.token as string).length).toBe(32);

    const list = await api.call('get', '/stakeholder-portals');
    const row = (list.body.items as Record<string, unknown>[]).find((p) => p.id === portal.id)!;
    expect(row).toBeDefined();
    expect(row.token).toBeUndefined();

    const r = await pub(`/public/portals/${portal.token}`);
    expect(r.status).toBe(200);
    expect(r.body.label).toBe('client view');
    expect(r.body.open_count).toBe(1);

    const snap = await pub(`/public/portals/${portal.token}/snapshot`);
    expect(snap.status).toBe(200);
    const sites = snap.body.sites as Record<string, unknown>[];
    expect(sites).toHaveLength(1);
    expect(sites[0]!.site_code).toBe('ZZ-PORT-1');
    expect(sites[0]!.tasks_total).toBe(1);
    expect(sites[0]!.tasks_open).toBe(1);
    expect(sites[0]!.tasks_approved).toBe(0);
    const open = snap.body.open_tasks as Record<string, unknown>[];
    expect(open).toHaveLength(1);
    expect(open[0]!.task).toBeTruthy();
    expect(open[0]!.state).toBe('open');
    const docs = snap.body.documents as Record<string, unknown>[];
    // the two slots this test inserted (other slots may exist if the workflow auto-creates them)
    const docTypeCode = (await db.query(`SELECT code FROM document_types ORDER BY code LIMIT 1`)).rows[0].code as string;
    const docRow = docs.find((d) => d.doc_type_code === docTypeCode)!;
    expect(docRow).toBeDefined();
    expect(Number(docRow.slots)).toBeGreaterThanOrEqual(2);
    expect(Number(docRow.missing)).toBeGreaterThanOrEqual(2);
    expect(docRow.files).toBe(0);
    const regs = snap.body.registers as Record<string, unknown>[];
    expect(regs).toHaveLength(1);
    expect(regs[0]!.records).toBe(1);

    const audit = await db.query(
      `SELECT action FROM audit_log WHERE entity_type = 'stakeholder_portal' AND entity_id = $1 ORDER BY id`,
      [portal.id],
    );
    expect(audit.rows.map((x) => x.action)).toEqual(['stakeholder_portal_created', 'stakeholder_portal_opened']);
  });

  it('validation and scope: bad region, unknown site, unknown register, and a viewer cannot create', async () => {
    const { api } = await adminApi(app, db);
    const base = { label: 'bad', region_id: 1, reason: 'portal test' };
    expect((await api.call('post', '/stakeholder-portals', { ...base, site_ids: ['00000000-0000-0000-0000-000000000000'] })).status).toBe(422);
    expect((await api.call('post', '/stakeholder-portals', { ...base, register_keys: ['no_such_register'] })).status).toBe(422);
    expect((await api.call('post', '/stakeholder-portals', { ...base, expires_at: '2020-01-01T00:00:00Z' })).status).toBe(422);
    const v = await viewer();
    expect((await v.call('post', '/stakeholder-portals', base)).status).toBe(403);
    expect((await pub('/public/portals/not-a-real-token')).status).toBe(404);
  });

  it('revoke: the link answers 410 afterwards, and a second revoke is a conflict', async () => {
    const { api } = await adminApi(app, db);
    await makeSite('ZZ-PORT-2');
    const res = await api.call('post', '/stakeholder-portals', { label: 'revoke me', region_id: 1, reason: 'portal test' });
    expect(res.status).toBe(201);
    const portal = res.body as Record<string, unknown>;
    const token = portal.token as string;
    expect((await pub(`/public/portals/${token}`)).status).toBe(200);
    const rev = await api.call('post', `/stakeholder-portals/${portal.id}/revoke`, { reason: 'no longer needed' });
    expect(rev.status).toBe(200);
    expect((await pub(`/public/portals/${token}`)).status).toBe(410);
    expect((await pub(`/public/portals/${token}/snapshot`)).status).toBe(410);
    expect((await api.call('post', `/stakeholder-portals/${portal.id}/revoke`, { reason: 'again' })).status).toBe(409);
  });

  it('the admin lock "block public sharing" refuses a new portal and a lifted lock allows it again', async () => {
    const { api } = await adminApi(app, db);
    await db.query(`UPDATE settings SET value = jsonb_set(value, '{block_public_sharing}', 'true') WHERE key = 'security.locks'`);
    try {
      const res = await api.call('post', '/stakeholder-portals', { label: 'locked', region_id: 1, reason: 'locked' });
      expect(res.status).toBe(403);
      expect(res.body.errors[0].code).toBe('sharing_locked');
    } finally {
      await db.query(`UPDATE settings SET value = jsonb_set(value, '{block_public_sharing}', 'false') WHERE key = 'security.locks'`);
    }
    expect((await api.call('post', '/stakeholder-portals', { label: 'unlocked', region_id: 1, reason: 'unlocked' })).status).toBe(201);
  });
});
