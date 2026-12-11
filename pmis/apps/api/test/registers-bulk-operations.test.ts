import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { recPath, team, withHolders, type Team } from './reg-helpers';

/**
 * C3-6 (migration 10421, contract 0.15.10421): one grid fill-down / fill-selection / cut is recorded as one bulk operation.
 * The endpoint only records the operation; the writes themselves go through the one-record PATCH path.
 */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});

beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
  t = await team(app, db, 'gecol', 'gecol', 7);
});

afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});

afterAll(async () => {
  await db.end();
  await app.close();
});

const BULK_ID = '22222222-3333-4444-8555-666666666666';

describe('C3-6: grid bulk operations (POST /registers/:key/records/bulk-operations)', () => {
  it('records one fill-down as one row, and the same bulk_action_id twice records once', async () => {
    const body = { bulk_action_id: BULK_ID, kind: 'fill_down', rows_created: 12, rows_rejected: 2, status: 'partial' };
    const res = await withHolders(db, t, () => t.entry.api.call('post', recPath('gecol', undefined, '/bulk-operations'), body));
    expect(res.status).toBe(201);
    expect(res.body.bulk_action_id).toBe(BULK_ID);
    expect(res.body.kind).toBe('fill_down');
    expect(res.body.status).toBe('partial');
    expect(res.body.duplicate).toBeUndefined();
    const again = await withHolders(db, t, () => t.entry.api.call('post', recPath('gecol', undefined, '/bulk-operations'), body));
    expect(again.status).toBe(201);
    expect(again.body.duplicate).toBe(true);
    const ops = await db.query('SELECT count(*)::int AS n FROM register_bulk_operations WHERE bulk_action_id = $1', [BULK_ID]);
    expect(ops.rows[0].n).toBe(1);
  });

  it('refuses a caller without edit on the register (403) and an unknown kind (422)', async () => {
    const noEdit = await t.entry.api.call('post', recPath('hlc', undefined, '/bulk-operations'), {
      bulk_action_id: '33333333-4444-4555-8666-777777777777', kind: 'cut', rows_rejected: 0, status: 'done',
    });
    expect(noEdit.status).toBe(403);
    expect(noEdit.body.code).toBe('action_forbidden');
    const badKind = await withHolders(db, t, () => t.entry.api.call('post', recPath('gecol', undefined, '/bulk-operations'), {
      bulk_action_id: '44444444-5555-4666-8777-888888888888', kind: 'paste_create', rows_rejected: 0, status: 'done',
    }));
    expect(badKind.status).toBe(422);
  });
});
