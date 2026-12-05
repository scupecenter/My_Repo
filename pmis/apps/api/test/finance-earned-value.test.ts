import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { Actor, makeSite, makeTask, plainAdmin } from './wf-helpers';

/**
 * Earned Value (contract 0.15.594): each site budget line of GET /finance-hub/budget carries progress_pct (the share of the
 * site's milestone-counting tasks that are approved), ev = planned * progress, cpi = ev / actual, eac = planned / cpi and
 * vac = planned - eac. Lines without milestone tasks, and party lines, carry nulls.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
const R = 7;
let originalBudgets: unknown;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
});
afterAll(async () => {
  if (originalBudgets) {
    const cur = await admin.api.call('get', '/settings/finance-budgets');
    await admin.api.call('put', '/settings/finance-budgets', { reason: 'restore the budgets after the earned-value test', budgets: originalBudgets }, { 'If-Match': cur.headers.etag as string });
  }
  await db.end();
  await app.close();
});

describe('GET /finance-hub/budget: earned value per site line', () => {
  it('computes progress_pct, ev, cpi, eac and vac from the milestone tasks, nulls without tasks and on party lines', async () => {
    const site = await makeSite(db, R, { prefix: 'EVA' });
    const empty = await makeSite(db, R, { prefix: 'EVB' });
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ('EV test party', 'cw_contractor', true) RETURNING id`)).rows[0].id as string;
    const milestone = (await db.query(`SELECT td.code FROM task_definitions td WHERE td.counts_toward_milestone AND td.is_active ORDER BY td.code LIMIT 1`)).rows[0].code as string;
    const plain = (await db.query(`SELECT td.code FROM task_definitions td WHERE NOT td.counts_toward_milestone AND td.is_active ORDER BY td.code LIMIT 1`)).rows[0].code as string;
    await makeTask(db, site, milestone, 'approved');
    await makeTask(db, site, milestone);
    await makeTask(db, site, milestone);
    await makeTask(db, site, milestone);
    await makeTask(db, site, plain); // not milestone-counting: ignored
    const inv = await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'invoices', $1, $2, false, true, 'approved', 1, 3, 0, $3, $4::jsonb) RETURNING id`,
      [site.id, R, admin.user.id, JSON.stringify({ amount: '400', invoice_state: 'Issued' })]);

    const cur = await admin.api.call('get', '/settings/finance-budgets');
    originalBudgets = cur.body.budgets;
    const put = await admin.api.call('put', '/settings/finance-budgets', {
      reason: 'earned-value test budgets',
      budgets: { currency: 'LYD', lines: [
        { scope: 'site', ref: site.id, planned: 1000 },
        { scope: 'site', ref: empty.id, planned: 500 },
        { scope: 'party', ref: party, planned: 250 },
      ] },
    }, { 'If-Match': cur.headers.etag as string });
    expect(put.status).toBe(200);

    try {
      const res = await admin.api.call('get', '/finance-hub/budget');
      expect(res.status).toBe(200);
      const lines = res.body.lines as { scope: string; ref: string; planned: number; actual: number; progress_pct: number | null; ev: number | null; cpi: number | null; eac: number | null; vac: number | null }[];
      const byRef = (r: string) => lines.find((l) => l.ref.toLowerCase() === r.toLowerCase())!;
      const l1 = byRef(site.id);
      expect(l1.actual).toBe(400);
      expect(l1.progress_pct).toBeCloseTo(25, 5);
      expect(l1.ev).toBeCloseTo(250, 5);
      expect(l1.cpi).toBeCloseTo(0.63, 5);
      expect(l1.eac).toBeCloseTo(1587.3, 1);
      expect(l1.vac).toBeCloseTo(-587.3, 1);
      const l2 = byRef(empty.id);
      expect(l2.progress_pct).toBeNull();
      expect(l2.ev).toBeNull();
      expect(l2.cpi).toBeNull();
      expect(l2.eac).toBeNull();
      expect(l2.vac).toBeNull();
      const l3 = byRef(party);
      expect(l3.progress_pct).toBeNull();
      expect(l3.ev).toBeNull();
    } finally {
      await db.query('DELETE FROM register_records WHERE id = $1', [inv.rows[0].id]);
    }
  });
});
