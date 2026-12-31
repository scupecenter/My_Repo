import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  canCloseExit, costAfterExit, moneyStillRunning, requiredKinds,
} from '../src/sites/site-exit';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312323_feat30_site_exit.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312323_feat30_site_exit/migration.sql'),
  'utf8');

describe('FEAT-30 site exit', () => {
  it('required items per ownership, only for features that are on', () => {
    expect(requiredKinds('leased')).toContain('lease');
    expect(requiredKinds('owned')).not.toContain('lease');
    expect(requiredKinds('shared')).toContain('sharing');
    expect(requiredKinds('leased', [])).not.toContain('spectrum');
    expect(requiredKinds('leased', [])).not.toContain('waste');
    expect(sql).toContain('required_items');
    expect(sql).toContain('rfd_approved');
  });

  it('accept: active lease cannot reach closed; ending it closes the item', () => {
    const items = [
      { kind: 'lease', required: true, state: 'open', monthlyCost: 1000 },
      { kind: 'assets', required: true, state: 'done', monthlyCost: 0 },
    ];
    expect(canCloseExit(items)).toBe(false);
    expect(moneyStillRunning(items)).toBe(1000);
    items[0].state = 'done';
    expect(canCloseExit(items)).toBe(true);
    expect(sql).toContain('site_exit_linked_ended');
    expect(sql).toContain('site_exit_close');
  });

  it('cost after exit is measured and alerted; settings OFF; RLS definer', () => {
    expect(costAfterExit(
      [{ amount: 500, costDate: '2027-01-05' }, { amount: 300, costDate: '2026-12-01' }],
      '2026-12-31')).toBe(500);
    expect(mirror).toBe(sql);
    for (const needle of [
      'site_exits', 'site_exit_items', 'site_exit_cost_lines',
      'sites.exit', '"enabled":false', 'RFD_TL', 'FIN_OFFICER',
      'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('FEAT-30 execution proof as sham_app', () => {
  it('site exit create when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'sites.exit'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.site_exit_create($1::jsonb, 'feat30 exec test') AS j`,
        [JSON.stringify({"site_ref": "EXEC-SITE-1", "reason": "exec exit", "ownership_type": "leased", "rfd_approved": true})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-SITE-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.site_exit_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-SITE-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.site_exits WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.site_exit_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-SITE-1');
      await expectRefused(() => execDb.query(
        `SELECT public.site_exit_create($1::jsonb, 'feat30 anon')`,
        [JSON.stringify({"site_ref": "EXEC-SITE-1", "reason": "exec exit", "ownership_type": "leased", "rfd_approved": true})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
