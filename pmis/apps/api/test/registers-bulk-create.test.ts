import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { GECOL, otherSite, recPath, team, withHolders, type Team } from './reg-helpers';
import { Actor, plainAdmin } from './wf-helpers';

/**
 * C3-5 (migration 10420, contract 0.15.10420): a paste that runs past the loaded rows creates the missing rows.
 * GECOL holds one logical record per site, so a second row for the same site is the refused row of the test.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let t: Team;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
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

const etag = (res: { headers: Record<string, unknown> }): string => String(res.headers.etag);
const setPasteCreate = async (enabled: boolean, maxRows = 500) => {
  const cur = await admin.api.call('get', '/settings/table-display');
  const defaults = { ...cur.body.defaults, paste_create: enabled, paste_create_max_rows: maxRows };
  const res = await admin.api.call('put', '/settings/table-display', { defaults, reason: 'C3-5 test' }, { 'If-Match': etag(cur) });
  expect(res.status).toBe(200);
  return res.body.defaults as Record<string, unknown>;
};

describe('C3-5: paste creates rows (POST /registers/:key/records/bulk-create)', () => {
  it('is off while the organisation switch is off (403), and on after it is switched on', async () => {
    await setPasteCreate(false);
    const off = await withHolders(db, t, () => t.entry.api.call('post', recPath('gecol', undefined, '/bulk-create'), {
      rows: [{ data: GECOL, site_id: t.site.id }],
    }));
    expect(off.status).toBe(403);
    expect(off.body.code).toBe('action_forbidden');
    await setPasteCreate(true);
    const on = await withHolders(db, t, () => t.entry.api.call('post', recPath('gecol', undefined, '/bulk-create'), {
      rows: [{ data: GECOL, site_id: t.site.id }],
    }));
    expect(on.status).toBe(201);
    expect(on.body.rows_created).toBe(1);
    expect(on.body.created[0].data.pr_no).toBe('GP-1');
  });

  it('creates the good rows, refuses the duplicate site with its reason, and records one bulk operation', async () => {
    await setPasteCreate(true);
    const other = await otherSite(db, t);
    const bulkId = '11111111-2222-4333-8444-555555555555';
    const res = await withHolders(db, t, () => t.entry.api.call('post', recPath('gecol', undefined, '/bulk-create'), {
      bulk_action_id: bulkId,
      rows: [
        { data: GECOL, site_id: t.site.id },
        { data: GECOL, site_id: t.site.id },
        { data: { ...GECOL, pr_no: 'GP-2' }, site_id: other.site.id },
      ],
    }));
    expect(res.status).toBe(201);
    expect(res.body.bulk_action_id).toBe(bulkId);
    expect(res.body.rows_created).toBe(2);
    expect(res.body.rows_rejected).toEqual([{ index: 1, reason: 'duplicate' }]);
    const ops = await db.query('SELECT register_key, kind, rows_created, rows_rejected, status FROM register_bulk_operations WHERE bulk_action_id = $1', [bulkId]);
    expect(ops.rows).toEqual([{ register_key: 'gecol', kind: 'paste_create', rows_created: 2, rows_rejected: 1, status: 'partial' }]);
  });

  it('refuses a call over the organisation cap whole (422)', async () => {
    await setPasteCreate(true, 1);
    const before = await db.query("SELECT count(*)::int AS n FROM register_records WHERE register_key = 'gecol' AND state <> 'voided'");
    const res = await t.entry.api.call('post', recPath('gecol', undefined, '/bulk-create'), {
      rows: [
        { data: GECOL, site_id: t.site.id },
        { data: { ...GECOL, pr_no: 'GP-2' }, site_id: t.site.id },
      ],
    });
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('validation_failed');
    const after = await db.query("SELECT count(*)::int AS n FROM register_records WHERE register_key = 'gecol' AND state <> 'voided'");
    expect(after.rows[0].n).toBe(before.rows[0].n);
  });
});
