import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { recPath, team, withHolders, type Team } from './reg-helpers';

/**
 * C3-3 (migration 10424, contract 0.15.10424): a header-matched paste is recorded as one bulk operation under
 * one bulk_action_id, and a person's saved column mapping for a register is theirs alone. The cell writes
 * themselves go through the one-record PATCH path; these endpoints record and remember, they do not write cells.
 */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});

beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770102)');
  t = await team(app, db, 'gecol', 'gecol', 7);
});

afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770102)');
});

afterAll(async () => {
  await db.end();
  await app.close();
});

const BULK_ID = '55555555-6666-4777-8888-999999999999';

describe('C3-3: paste headers, preview settings and saved mappings', () => {
  it('records one header-matched paste as one row, and the same bulk_action_id twice records once', async () => {
    const body = { bulk_action_id: BULK_ID, kind: 'paste_headers', rows_created: 40, rows_rejected: 3, status: 'partial' };
    const res = await withHolders(db, t, () => t.entry.api.call('post', recPath('gecol', undefined, '/bulk-operations'), body));
    expect(res.status).toBe(201);
    expect(res.body.bulk_action_id).toBe(BULK_ID);
    expect(res.body.kind).toBe('paste_headers');
    const again = await withHolders(db, t, () => t.entry.api.call('post', recPath('gecol', undefined, '/bulk-operations'), body));
    expect(again.status).toBe(201);
    expect(again.body.duplicate).toBe(true);
    const ops = await db.query('SELECT count(*)::int AS n FROM register_bulk_operations WHERE bulk_action_id = $1', [BULK_ID]);
    expect(ops.rows[0].n).toBe(1);
  });

  it('refuses a caller without edit on the register (403) and an unknown kind (422)', async () => {
    const noEdit = await t.entry.api.call('post', recPath('hlc', undefined, '/bulk-operations'), {
      bulk_action_id: '66666666-7777-4888-8999-aaaaaaaaaaaa', kind: 'paste_headers', rows_rejected: 0, status: 'done',
    });
    expect(noEdit.status).toBe(403);
    const badKind = await withHolders(db, t, () => t.entry.api.call('post', recPath('gecol', undefined, '/bulk-operations'), {
      bulk_action_id: '77777777-8888-4999-8aaa-bbbbbbbbbbbb', kind: 'paste_create', rows_rejected: 0, status: 'done',
    }));
    expect(badKind.status).toBe(422);
  });

  it('saves, reads back and forgets the caller mapping, dropping codes the register does not have', async () => {
    const saved = await withHolders(db, t, () => t.entry.api.call('put', '/registers/gecol/paste-mappings', {
      source: '', mapping: { 'PR number': 'pr_no', Whatever: 'no_such_field', Skip: null },
    }));
    expect(saved.status).toBe(200);
    expect(saved.body.mapping).toEqual({ 'PR number': 'pr_no', Skip: null });
    const read = await withHolders(db, t, () => t.entry.api.call('get', '/registers/gecol/paste-mappings'));
    expect(read.status).toBe(200);
    expect(read.body.mapping).toEqual({ 'PR number': 'pr_no', Skip: null });
    const gone = await withHolders(db, t, () => t.entry.api.call('delete', '/registers/gecol/paste-mappings'));
    expect(gone.status).toBe(200);
    const empty = await withHolders(db, t, () => t.entry.api.call('get', '/registers/gecol/paste-mappings'));
    expect(empty.body.mapping).toEqual({});
  });
});
