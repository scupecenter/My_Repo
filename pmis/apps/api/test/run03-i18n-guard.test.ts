import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312505_run03_i18n_guard.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312505_run03_i18n_guard/migration.sql'), 'utf8');
const controller = readFileSync(
  join(root, 'apps/api/src/pmo-baseline/pmo-baseline.controller.ts'), 'utf8');

describe('RUN-03 raw keys and stale routes', () => {
  it('evm/settings is declared before evm/:site_id, so it cannot 422 as a site id', () => {
    expect(controller.indexOf('@Get("evm/settings")')).toBeGreaterThan(-1);
    expect(controller.indexOf('@Get("evm/settings")'))
      .toBeLessThan(controller.indexOf('@Get("evm/:site_id")'));
  });

  it('migration+mirror identical; guard setting OFF', () => {
    expect(mirror).toBe(sql);
    expect(sql).toContain('i18n.guard');
    expect(sql).toContain('"enabled":false');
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
describe('RUN-03 execution proof as sham_app', () => {
  it('i18n guard setting executes as sham_app; anon cannot read the registry row', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const cfg = await asApp(async () => (await execDb.query(
        `SELECT public.settings_effective('i18n.guard') AS j`)).rows[0].j);
      expect(cfg).toBeTruthy();
      expect(JSON.stringify(cfg)).toContain('nav_keys');
      expect(JSON.stringify(cfg)).toContain('settings_tab_keys');
      await beginAs(execDb, null, {});
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.settings_registry WHERE key = 'i18n.guard'`)).rows[0].n);
      expect(direct).toBe(0);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
