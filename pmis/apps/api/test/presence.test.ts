import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Item 17 (migration 0345, contract 0.15.246): the soft "… is editing this record" notice. Advisory only; no permission is involved. */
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

const RECORD = '11111111-2222-3333-4444-555555555555';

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
    const TASK = '66666666-7777-4888-8999-000000000001';

    // The task kind is accepted like the record kind.
    expect((await ann.api.call('post', '/presence/editing', { kind: 'task', entity_id: TASK })).status).toBe(200);
    const seen = await ben.api.call('get', `/presence/editing?kind=task&entity_id=${TASK}`);
    expect(seen.body.editors).toHaveLength(1);
    expect(seen.body.editors[0]).toMatchObject({ id: ann.user.id });

    // The same id under the other kind is a different entity.
    expect((await ben.api.call('get', `/presence/editing?kind=record&entity_id=${TASK}`)).body.editors).toEqual([]);

    expect((await ann.api.call('post', '/presence/editing/stop', { kind: 'task', entity_id: TASK })).status).toBe(200);
    expect((await ben.api.call('get', `/presence/editing?kind=task&entity_id=${TASK}`)).body.editors).toEqual([]);
  });
});
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { actor } from './wf-helpers';

/** Item 17 (migration 0345, contract 0.15.246): the soft "… is editing this record" notice. Advisory only; no permission is involved. */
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

const RECORD = '11111111-2222-3333-4444-555555555555';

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
    const TASK = '66666666-7777-4888-8999-000000000001';

    // The task kind is accepted like the record kind.
    expect((await ann.api.call('post', '/presence/editing', { kind: 'task', entity_id: TASK })).status).toBe(200);
    const seen = await ben.api.call('get', `/presence/editing?kind=task&entity_id=${TASK}`);
    expect(seen.body.editors).toHaveLength(1);
    expect(seen.body.editors[0]).toMatchObject({ id: ann.user.id });

    // The same id under the other kind is a different entity.
    expect((await ben.api.call('get', `/presence/editing?kind=record&entity_id=${TASK}`)).body.editors).toEqual([]);

    expect((await ann.api.call('post', '/presence/editing/stop', { kind: 'task', entity_id: TASK })).status).toBe(200);
    expect((await ben.api.call('get', `/presence/editing?kind=task&entity_id=${TASK}`)).body.editors).toEqual([]);
  });
});

describe('the register roster (Who is working b1, 0.15.1372, migration 1372)', () => {
  it('lists the editors of a register with record and away flag; only records the caller may read; never the caller', async () => {
    const ann = await actor(app, db, { grants: [] });
    const ben = await actor(app, db, { grants: [] });
    const rec = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, region_id, state, is_current, levels_required, current_level, data)
       VALUES (gen_random_uuid(), 'procurement', 1, 'entry', false, 2, 1, '{}') RETURNING id`,
    )).rows[0].id as string;

    // Invalid input is 422.
    expect((await ann.api.call('get', '/presence/editing/register?key=no way')).status).toBe(422);
    expect((await ann.api.call('get', '/presence/editing/register')).status).toBe(422);

    // Nobody edits yet.
    expect((await ben.api.call('get', '/presence/editing/register?key=procurement')).body.editors).toEqual([]);

    // Ann edits the record: ben sees her with the record and its label, not away (she is active), and never himself; ann sees nobody.
    expect((await ann.api.call('post', '/presence/editing', { kind: 'record', entity_id: rec })).status).toBe(200);
    const seen = (await ben.api.call('get', '/presence/editing/register?key=procurement')).body.editors;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ id: ann.user.id, record_id: rec, away: false });
    expect(seen[0].record_label).toContain('v1');
    expect((await ann.api.call('get', '/presence/editing/register?key=procurement')).body.editors).toEqual([]);

    // A record of a region the caller cannot read is not listed.
    const far = await actor(app, db, { grants: [], regions: [2] });
    expect((await far.api.call('get', '/presence/editing/register?key=procurement')).body.editors).toEqual([]);

    // Stop removes the row at once.
    expect((await ann.api.call('post', '/presence/editing/stop', { kind: 'record', entity_id: rec })).status).toBe(200);
    expect((await ben.api.call('get', '/presence/editing/register?key=procurement')).body.editors).toEqual([]);
  });
});
