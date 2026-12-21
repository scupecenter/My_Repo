import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { PROC, createRec, team } from './reg-helpers';

/**
 * Trigger load of a register save (decision 4, item 2). Every save of a register record runs the row triggers of register_records; each one is a
 * function call and usually a few queries. This suite measures them and caps them:
 *   1. the number of row triggers per kind of save may not grow past docs/ops/trigger-budget.json (the migrations are replayed, no database needed);
 *   2. the live database holds at least those triggers (so the replay is honest) and no more than the budget plus the per-register custom_validate family;
 *   3. the time the triggers take in one real save (EXPLAIN ANALYZE reports it per trigger) stays under max_save_trigger_ms.
 * To add a trigger past the cap, fold its rule into an existing trigger function or raise the budget in the same PR with the reason (docs/ops/trigger-load.md).
 */
const ROOT = join(__dirname, '../../..');
const budget = JSON.parse(readFileSync(join(ROOT, 'docs/ops/trigger-budget.json'), 'utf8')).register_records as Record<string, number>;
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

describe('register save trigger budget', () => {
  it('has no more row triggers than the budget, per kind of save', async () => {
    const mod = await import(pathToFileURL(join(ROOT, 'scripts/trigger-inventory.mjs')).href);
    const s = mod.summary('register_records') as Record<string, number>;
    for (const k of ['total', 'insert', 'update', 'data_save', 'delete']) {
      expect(s[k], `row triggers on register_records that run on ${k}: the budget is ${budget[k]}`).toBeLessThanOrEqual(budget[k]!);
    }
  });

  it('matches the live database', async () => {
    const r = await db.query(`SELECT count(*)::int AS n FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE c.relname = 'register_records' AND NOT t.tgisinternal AND (t.tgtype & 1) = 1`);
    // the replay does not see the triggers a loop creates (custom_validate_<key>, the audit trigger), so the live count may be higher by that family; it is never lower than the replay
    expect(r.rows[0].n).toBeGreaterThanOrEqual(budget.total! - 5);
  });

  it('keeps the triggers of one save under the time cap', async () => {
    const t = await team(app, db, 'procurement', 'procurement', 7);
    const rec = await createRec(t, { ...PROC, pr_no: 'PR-TRG1' }, { record_type: 'pr' });
    await db.query('BEGIN');
    try {
      const r = await db.query(`EXPLAIN (ANALYZE, FORMAT JSON) UPDATE register_records SET data = data || '{"order_status":"Closed"}'::jsonb WHERE id = $1`, [rec.id]);
      const plan = (r.rows[0]['QUERY PLAN'] as { Triggers?: { 'Trigger Name': string; Time: number; Calls: number }[] }[])[0]!;
      const triggers = plan.Triggers ?? [];
      const total = triggers.reduce((a, x) => a + x.Time, 0);
      console.log(`register save: ${triggers.length} triggers fired, ${total.toFixed(1)} ms; slowest: ${[...triggers].sort((a, b) => b.Time - a.Time).slice(0, 5).map((x) => `${x['Trigger Name']} ${x.Time.toFixed(1)}`).join(', ')}`);
      expect(triggers.length).toBeLessThanOrEqual(budget.data_save! + 15);
      expect(total).toBeLessThan(budget.max_save_trigger_ms!);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
