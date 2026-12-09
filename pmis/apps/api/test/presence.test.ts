import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor, makeSite, makeTask } from './wf-helpers';

/** Item 17 (migration 0345, contract 0.15.246): the soft "… is editing this record" notice. Advisory only; no permission is involved.
 *  Links and relations gap 29 (migration 4284, contract 0.15.4284): ping and list answer 404 not_found when the entity does not exist or
 *  is not visible to the caller (the same answer for both, so an id cannot be probed); stop stays an unconditional cleanup.
 *  Region 7 with a synthetic site, record and task; region 5 proves the visibility predicate (never the existence) decides. */
let app: NestExpressApplication;
let db: PgClient;
let RECORD: string;
let TASK: string;
let RECORD5: string;

const REGION = 7;
const UNKNOWN = '11111111-2222-3333-4444-555555555555';

async function record(siteId: string, region: number): Promise<string> {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, updated_at)
     VALUES (gen_random_uuid(), 'issues', $1, $2, false, true, 'entry', 1, 3, 0, now()) RETURNING id`,
    [siteId, region],
  );
  return r.rows[0].id as string;
}

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  const site = await makeSite(db, REGION, { prefix: 'EP' });
  RECORD = await record(site.id, REGION);
  TASK = await makeTask(db, site, 'A1', 'open');
  RECORD5 = await record((await makeSite(db, 5, { prefix: 'EP' })).id, 5);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('edit presence (0.15.246, item 17)', () => {
  it('a heartbeat makes the editor visible to others, never to themself; stop removes it at once', async () => {
    const ann = await actor(app, db, { grants: [] });
    const ben = await actor(app, db, { grants: [] });

    // Invalid input is 422.
    expect((await ann.api.call('post', '/presence/editing', { kind: 'site', entity_id: RECORD })).status).toBe(422);
    expect((await ann.api.call('post', '/presence/editing', { kind: 'record', entity_id: 'nope' })).status).toBe(422);

    // Nobody edits yet.
    expect((await ben.api.call('get', `/presence/editing?kind=record&entity_id=${RECORD}`)).body.editors).toEqual([]);

    // Ann starts editing: ben sees her, ann does not see herself.
    expect((await ann.api.call('post', '/presence/editing', { kind: 'record', entity_id: RECORD })).status).toBe(200);
    const seen = await ben.api.call('get', `/presence/editing?kind=record&entity_id=${RECORD}`);
    expect(seen.status).toBe(200);
    expect(seen.body.editors).toHaveLength(1);
    expect(seen.body.editors[0]).toMatchObject({ id: ann.user.id });
    expect((await ann.api.call('get', `/presence/editing?kind=record&entity_id=${RECORD}`)).body.editors).toEqual([]);

    // Ben joins: each sees the other only.
    await ben.api.call('post', '/presence/editing', { kind: 'record', entity_id: RECORD });
    expect((await ann.api.call('get', `/presence/editing?kind=record&entity_id=${RECORD}`)).body.editors.map((e: { id: string }) => e.id)).toEqual([ben.user.id]);

    // Stop removes the row at once; a repeated stop is a no-op.
    expect((await ben.api.call('post', '/presence/editing/stop', { kind: 'record', entity_id: RECORD })).status).toBe(200);
    expect((await ben.api.call('post', '/presence/editing/stop', { kind: 'record', entity_id: RECORD })).status).toBe(200);
    expect((await ann.api.call('get', `/presence/editing?kind=record&entity_id=${RECORD}`)).body.editors).toEqual([]);
  });

  it('a workflow task is an entity of its own (widened from records to every record screen); the kinds never mix', async () => {
    const ann = await actor(app, db, { grants: [] });
    const ben = await actor(app, db, { grants: [] });

    // The task kind is accepted like the record kind.
    expect((await ann.api.call('post', '/presence/editing', { kind: 'task', entity_id: TASK })).status).toBe(200);
    const seen = await ben.api.call('get', `/presence/editing?kind=task&entity_id=${TASK}`);
    expect(seen.body.editors).toHaveLength(1);
    expect(seen.body.editors[0]).toMatchObject({ id: ann.user.id });

    // The same id under the other kind is not an entity there (0.15.4284: 404, never the other kind's rows).
    expect((await ben.api.call('get', `/presence/editing?kind=record&entity_id=${TASK}`)).status).toBe(404);

    expect((await ann.api.call('post', '/presence/editing/stop', { kind: 'task', entity_id: TASK })).status).toBe(200);
    expect((await ben.api.call('get', `/presence/editing?kind=task&entity_id=${TASK}`)).body.editors).toEqual([]);
  });
});

describe('edit presence entity check (0.15.4284, links and relations gap 29)', () => {
  it('ping and list refuse an entity that does not exist, under either kind; stop stays a no-op cleanup', async () => {
    const ann = await actor(app, db, { grants: [] });

    expect((await ann.api.call('post', '/presence/editing', { kind: 'record', entity_id: UNKNOWN })).status).toBe(404);
    expect((await ann.api.call('get', `/presence/editing?kind=record&entity_id=${UNKNOWN}`)).status).toBe(404);
    expect((await ann.api.call('post', '/presence/editing', { kind: 'task', entity_id: UNKNOWN })).status).toBe(404);
    expect((await ann.api.call('get', `/presence/editing?kind=task&entity_id=${UNKNOWN}`)).status).toBe(404);

    // Stop deletes only the caller's own row, so it never checks and never fails.
    expect((await ann.api.call('post', '/presence/editing/stop', { kind: 'record', entity_id: UNKNOWN })).status).toBe(200);
    expect((await ann.api.call('post', '/presence/editing/stop', { kind: 'task', entity_id: UNKNOWN })).status).toBe(200);
  });

  it('an entity outside the caller regions answers exactly like a missing one, so an id cannot be probed', async () => {
    const out = await actor(app, db, { grants: [], regions: [5] });

    // Region 7 entities exist but are invisible to a region-5 caller: 404 for ping and list, record and task alike.
    expect((await out.api.call('post', '/presence/editing', { kind: 'record', entity_id: RECORD })).status).toBe(404);
    expect((await out.api.call('get', `/presence/editing?kind=record&entity_id=${RECORD}`)).status).toBe(404);
    expect((await out.api.call('post', '/presence/editing', { kind: 'task', entity_id: TASK })).status).toBe(404);
    expect((await out.api.call('get', `/presence/editing?kind=task&entity_id=${TASK}`)).status).toBe(404);

    // The refusal is the shared not_found problem, identical to the missing-entity answer but for the request id.
    const missing = await out.api.call('get', `/presence/editing?kind=record&entity_id=${UNKNOWN}`);
    const invisible = await out.api.call('get', `/presence/editing?kind=record&entity_id=${RECORD}`);
    expect(missing.status).toBe(404);
    expect(invisible.status).toBe(404);
    const shape = (b: Record<string, unknown>) => ({ type: b.type, title: b.title, status: b.status, code: b.code, detail: b.detail, instance: b.instance });
    expect(shape(invisible.body)).toEqual(shape(missing.body));
    expect(invisible.body.code).toBe('not_found');

    // The predicate is visibility, not existence: the region-5 record of the same shape answers 200.
    expect((await out.api.call('post', '/presence/editing', { kind: 'record', entity_id: RECORD5 })).status).toBe(200);
    expect((await out.api.call('get', `/presence/editing?kind=record&entity_id=${RECORD5}`)).body.editors).toEqual([]);
    expect((await out.api.call('post', '/presence/editing/stop', { kind: 'record', entity_id: RECORD5 })).status).toBe(200);
  });
});
