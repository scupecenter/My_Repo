import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { downloadTemplate, fillTemplate, tplTeam, uploadFile, day } from './tpl-helpers';
import { makeSite, plainAdmin } from './wf-helpers';

/**
 * Behaviour of imp_batch_counts (migrations 0114 and 0115, PRs #147 to #149), which had only a shape check in the database security suite:
 * the list counts only the rows of the page, a row of a region outside the caller's regions is not counted (the row rule of import_batch_rows), a System Admin
 * (all regions) counts it, and a caller who may not see the batch gets no counts at all. The suites that issue template versions share the advisory lock 770101.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 5;
const OUT = 3;
const STRANGER = 6;   // a region none of the batch rows is in
const H = { site: 'Site ID', pr: 'Grid power PR No.', req: 'Grid power Request Date' } as const;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770101)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770101)'); });
afterAll(async () => {
  await db.end();
  await app.close();
});

type Listed = { id: string; counts: { create: number; update: number; error: number } };
const find = (items: Listed[], id: string): Listed | undefined => items.find((b) => b.id === id);

describe('imp_batch_counts (0114, 0115)', () => {
  it('counts only the rows the caller may see, counts all for an admin, shows nothing for a stranger, and works with a page of one', async () => {
    const t = await tplTeam(app, db, 'grid_power', 'grid_power', R);
    const s2 = await makeSite(db, R, { prefix: 'BC' });
    const s3 = await makeSite(db, R, { prefix: 'BC' });
    for (const s of [s2, s3]) await db.query(`UPDATE sites SET scope_grid_power = 'yes' WHERE id = $1`, [s.id]);
    const dl = await downloadTemplate(t.entry.api, 'TPL-GRID-POWER');
    const filled = await fillTemplate(dl.buffer, [
      { [H.site]: s2.code, [H.pr]: 'BC-2', [H.req]: day('2026-01-06') },
      { [H.site]: s3.code, [H.pr]: 'BC-3', [H.req]: day('2026-01-07') },
    ]);
    const up = await uploadFile(t.entry.api, filled);
    expect([200, 201, 202], JSON.stringify(up.body)).toContain(up.status);
    const id = up.body.id as string;

    // as the entry person: both rows are in the region
    const before = find((await t.entry.api.call('get', '/import-batches?limit=100')).body.items, id)!;
    expect(before.counts.create).toBe(2);

    // a third row of a region the caller does not hold (written as the superuser: a copy of a row, in region OUT)
    await db.query(`CREATE TEMP TABLE bc_row AS SELECT * FROM import_batch_rows WHERE batch_id = $1 ORDER BY row_no LIMIT 1`, [id]);
    await db.query(`UPDATE bc_row SET id = gen_random_uuid(), region_id = $1, row_no = 9999, site_id = NULL, site_code = 'BC-FAR'`, [OUT]);
    await db.query(`INSERT INTO import_batch_rows SELECT * FROM bc_row`);
    await db.query(`DROP TABLE bc_row`);
    try {
      // 0115: the row of region OUT is not counted for the caller
      const mine = find((await t.entry.api.call('get', '/import-batches?limit=100')).body.items, id)!;
      expect(mine.counts.create).toBe(2);
      // a System Admin holds every region: the third row counts
      const admin = await plainAdmin(app, db);
      const all = find((await admin.api.call('get', '/import-batches?limit=100')).body.items, id)!;
      expect(all.counts.create).toBe(3);
      // 0114: the counts are computed for the page only; a page of one still carries its counts
      const page = (await t.entry.api.call('get', '/import-batches?limit=1')).body.items as Listed[];
      expect(page).toHaveLength(1);
      expect(page[0]!.counts.create + page[0]!.counts.update + page[0]!.counts.error).toBeGreaterThanOrEqual(1);
      // a person with no template right in the region does not see the batch, so no counts come out of the function either
      const nobody = await tplTeam(app, db, 'grid_power', 'grid_power', STRANGER);
      expect(find((await nobody.entry.api.call('get', '/import-batches?limit=100')).body.items, id)).toBeUndefined();
      const asApp = await q<{ c: unknown }>(db, `SELECT imp_batch_counts('00000000-0000-4000-8000-0000000000bc') AS c`);
      expect(asApp[0]!.c).toBeNull();
    } finally {
      await db.query(`DELETE FROM import_batch_rows WHERE batch_id = $1 AND row_no = 9999`, [id]);
    }
  });
});
