import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite, makeTask, plainAdmin, type Actor } from './wf-helpers';
import { putUiFeatures } from './ui-features-write';

/** LNK-3 (migration 3953): follow a task and a document (a site document slot). Region 4. Off by default, notify only. */
const REGION = 4;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const SEED = { enabled: false, snag: true, issue: true, risk: true, task: true, document: true };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  await putUiFeatures(admin, { sections: { follow_more: SEED }, reason: 'Back to the default' });
  await db.end();
  await app.close();
});

const slotOf = async (siteId: string) => {
  const dt = await db.query(`INSERT INTO document_types (code, name_en, updated_at) VALUES ($1, 'Follow doc', now()) RETURNING id`, [`FTD${Date.now() % 1000000}`]);
  return (await db.query(`INSERT INTO document_slots (site_id, region_id, doc_type_id, status) VALUES ($1, $2, $3, 'uploaded') RETURNING id::text AS id`, [siteId, REGION, dt.rows[0].id])).rows[0].id as string;
};
const watches = async (userId: string) => (await db.query('SELECT entity_type, entity_id::text AS entity_id FROM watches WHERE user_id = $1 ORDER BY entity_type', [userId])).rows;

describe('follow a task and a document', () => {
  it('is refused while the switch is off; then follows, lists, notifies on a change and stops', async () => {
    const site = await makeSite(db, REGION);
    const task = await makeTask(db, site, 'A1', 'open');
    const slot = await slotOf(site.id);
    const u = await actor(app, db, { level: 'view', grants: [...G('sites', 'view'), ...G('sites.documents', 'view')], regions: [REGION], modules: null });

    expect((await u.api.call('put', `/tasks/${task}/follow`)).status).toBe(422);
    expect((await u.api.call('put', `/document-slots/${slot}/follow`)).status).toBe(422);
    expect(await watches(u.user.id)).toEqual([]);

    expect((await putUiFeatures(admin, { sections: { follow_more: { ...SEED, enabled: true } }, reason: 'Turn on follow for tasks and documents' })).status).toBe(200);
    const a = await u.api.call('put', `/tasks/${task}/follow`);
    const b = await u.api.call('put', `/document-slots/${slot}/follow`);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect((await u.api.call('put', `/tasks/${task}/follow`)).status).toBe(200);
    expect(await watches(u.user.id)).toEqual([{ entity_type: 'document', entity_id: slot }, { entity_type: 'task', entity_id: task }].sort((x, y) => x.entity_type.localeCompare(y.entity_type)));
    const mine = await u.api.call('get', '/me/follows');
    expect(mine.body.items.map((i: { entity_type: string }) => i.entity_type).sort()).toEqual(['document', 'task']);

    expect((await db.query('SELECT follow_change_alerts() AS n')).rows[0].n).toBe(0);
    await db.query(`UPDATE task_instances SET due_date = '2031-01-02' WHERE id = $1`, [task]);
    await db.query(`UPDATE document_slots SET status = 'approved' WHERE id = $1`, [slot]);
    expect((await db.query('SELECT follow_change_alerts() AS n')).rows[0].n).toBeGreaterThanOrEqual(2);
    const n = await db.query(`SELECT count(*)::int AS c FROM notifications WHERE user_id = $1 AND kind = 'followed_change'`, [u.user.id]);
    expect(n.rows[0].c).toBe(2);

    expect((await u.api.call('delete', `/tasks/${task}/follow`)).status).toBe(204);
    expect((await u.api.call('delete', `/document-slots/${slot}/follow`)).status).toBe(204);
    expect(await watches(u.user.id)).toEqual([]);
  });

  it('hides what the caller cannot read: another region is 404, a missing documents right is 403', async () => {
    const far = await makeSite(db, 2);
    const task = await makeTask(db, far, 'A1', 'open');
    const slot = await slotOf(far.id);
    const u = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [REGION], modules: null });
    expect((await u.api.call('put', `/tasks/${task}/follow`)).status).toBe(404);
    expect((await u.api.call('put', `/document-slots/${slot}/follow`)).status).toBe(403);
    expect(await watches(u.user.id)).toEqual([]);
  });
});
