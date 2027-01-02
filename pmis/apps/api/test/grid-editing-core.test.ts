import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Team, createRec, team, withHolders } from './reg-helpers';

/**
 * G3-1, migration 10010 (must-have م-4 / P3-3): one bulk_action_id per
 * paste/fill operation, shared by every PATCH of the operation, lands in
 * audit_log.bulk_action_id (ADR 0006 item 3) so the operation reads back
 * as one unit. The id travels as the transaction-local app.bulk_action_id
 * setting — reg_save_record has no bulk parameter (verified: the NULL::uuid
 * and NULL::text in its call are the site id and the record type).
 */
let app: NestExpressApplication;
let db: PgClient;
let t: Team;

const OK = { test_no: 'AT-10010', test_type: 'RF', test_date: '2026-01-10', result: 'Pass' };

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  t = await team(app, db, 'acceptance_tests', 'acceptance_tests', 5);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const patchRec = (id: string, version: number, body: Record<string, unknown>) =>
  withHolders(db, t, () =>
    t.entry.api.call('patch', `/registers/acceptance_tests/records/${id}`, body, { 'If-Match': `"${version}"` }),
  );

const lastBulk = async (id: string) => {
  const rows = await db.query(
    `SELECT bulk_action_id::text AS bulk FROM audit_log WHERE action = 'register_record_update' AND entity_id = $1 ORDER BY id DESC LIMIT 1`,
    [id],
  );
  return rows.rows[0]?.bulk as string | null | undefined;
};

describe('grid editing core: bulk_action_id (migration 10010)', () => {
  it('a PATCH with bulk_action_id writes the id on its audit row; a PATCH without it writes NULL', async () => {
    const bulk = randomUUID();
    const rec = await createRec(t, OK);
    const first = await patchRec(rec.id, rec.version, { data: { test_no: 'AT-10010-B' }, bulk_action_id: bulk });
    expect(first.status).toBe(200);
    expect(await lastBulk(rec.id)).toBe(bulk);

    const second = await patchRec(rec.id, first.body.version, { data: { test_no: 'AT-10010-C' } });
    expect(second.status).toBe(200);
    expect(await lastBulk(rec.id)).toBeNull();
  });

  it('an invalid bulk_action_id is refused, and a PATCH with only a bulk id is refused', async () => {
    const rec = await createRec(t, { ...OK, test_no: 'AT-10010-D' });
    const bad = await patchRec(rec.id, rec.version, { data: { test_no: 'AT-10010-E' }, bulk_action_id: 'not-a-uuid' });
    expect(bad.status).toBe(422);
    const onlyBulk = await patchRec(rec.id, rec.version, { bulk_action_id: randomUUID() });
    expect(onlyBulk.status).toBe(422);
  });

  it('the audit-log reader finds rows by the bulk column', async () => {
    const bulk = randomUUID();
    const rec = await createRec(t, { ...OK, test_no: 'AT-10010-F' });
    const res = await patchRec(rec.id, rec.version, { data: { test_no: 'AT-10010-G' }, bulk_action_id: bulk });
    expect(res.status).toBe(200);
    const rows = await db.query(
      `SELECT id FROM audit_log WHERE bulk_action_id = $1::uuid AND action = 'register_record_update'`,
      [bulk],
    );
    expect(rows.rowCount).toBe(1);
  });
});
