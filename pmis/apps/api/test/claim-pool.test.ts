import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, makeSite, makeTask, plainAdmin, setCell, taskDef, etag } from './wf-helpers';

/**
 * N-097 (contract 0.15.836, migration 0836): the claim pool of My Work. `GET /me/tasks?bucket=pool` lists the open tasks
 * at an unclaimed level whose type is flagged claim_pool and whose holder list includes the caller (any_one levels only,
 * the Sites region scope applies). Claiming itself is the unchanged POST /tasks/{id}/claim.
 */
const PREFIX = `CP${randomBytes(3).toString('hex').toUpperCase()}`;
const REGION = 6;
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('N-097: the claim pool bucket of My Work (0836)', () => {
  it('a flagged, unclaimed, claimable task appears; claimed, unflagged, all-members and out-of-reach tasks do not', async () => {
    const e = await actor(app, db, { level: 'entry', regions: [REGION] });
    const other = await actor(app, db, { level: 'entry', regions: [REGION] });
    const site = await makeSite(db, REGION, { prefix: PREFIX });
    // pool task: flag A1 for the caller
    await setCell(db, 'A1', REGION, 'entry', { user: [e.user.id] });
    const poolTask = await makeTask(db, site, 'A1', 'open');
    // unflagged task: A2 stays out until flagged
    await setCell(db, 'A2', REGION, 'entry', { user: [e.user.id] });
    const plainTask = await makeTask(db, site, 'A2', 'open');
    // all-members level: a vote, never a claim
    await setCell(db, 'A3', REGION, 'entry', { user: [e.user.id, other.user.id] }, 'all_members');
    const voteTask = await makeTask(db, site, 'A3', 'open');
    // flagged but not claimable for the caller (someone else's cell)
    await setCell(db, 'MS1', REGION, 'entry', { user: [other.user.id] });
    const notMine = await makeTask(db, site, 'MS1', 'open');
    await db.query('UPDATE task_definitions SET claim_pool = true WHERE id IN ($1, $2)', [(await taskDef(db, 'A1')).id, (await taskDef(db, 'MS1')).id]);

    const res = await e.api.call('get', '/me/tasks?bucket=pool&limit=200');
    expect(res.status).toBe(200);
    const ids = res.body.items.map((t: { id: string }) => t.id);
    expect(ids).toContain(poolTask);
    expect(ids).not.toContain(plainTask);
    expect(ids).not.toContain(voteTask);
    expect(ids).not.toContain(notMine);

    // claim through the existing door: the task leaves the pool
    const detail = await e.api.call('get', `/tasks/${poolTask}`);
    expect(detail.status).toBe(200);
    const claim = await e.api.call('post', `/tasks/${poolTask}/claim`, undefined, { 'If-Match': `"${detail.body.version}"` });
    expect(claim.status).toBe(200);
    const after = await e.api.call('get', '/me/tasks?bucket=pool&limit=200');
    expect(after.body.items.map((t: { id: string }) => t.id)).not.toContain(poolTask);
  });

  it('the workflow editor task update door sets claim_pool with a reason and audits it', async () => {
    const admin = await plainAdmin(app, db);
    // a light flag change goes through the same door on the draft version, like a rename; the seed ships a draft
    await db.query("UPDATE task_definitions td SET claim_pool = false FROM workflow_definitions w WHERE w.id = td.workflow_id AND w.status = 'draft' AND td.code = 'B6'");
    const list = await admin.api.call('get', '/workflow/versions');
    const draft = (list.body.items as { version: number; status: string }[]).find((x) => x.status === 'draft');
    expect(draft).toBeTruthy();
    const ver = draft!.version;
    const cur = await admin.api.call('get', `/workflow/versions/${ver}`);
    expect(cur.status).toBe(200);
    const res = await admin.api.call('patch', `/workflow/versions/${ver}/tasks/B6`, { claim_pool: true, reason: 'open the B6 pool for the crew' }, { 'If-Match': etag(cur) });
    expect(res.status).toBe(200);
    const td = await db.query("SELECT td.claim_pool FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id WHERE w.version = $1 AND td.code = 'B6'", [ver]);
    expect(td.rows[0].claim_pool).toBe(true);
    const audit = await db.query("SELECT 1 FROM audit_log WHERE action = 'workflow_task_update' AND entity_id = 'B6' ORDER BY id DESC LIMIT 1");
    expect(audit.rowCount).toBe(1);
    // and the catalogue reads it back
    const cat = await admin.api.call('get', `/settings/task-definitions?workflow_version=${ver}`);
    expect(cat.status).toBe(200);
    const b6 = cat.body.items.find((t: { code: string }) => t.code === 'B6');
    expect(b6.claim_pool).toBe(true);
    await db.query("UPDATE task_definitions td SET claim_pool = false FROM workflow_definitions w WHERE w.id = td.workflow_id AND w.version = $1 AND td.code = 'B6'", [ver]);
  });
});
