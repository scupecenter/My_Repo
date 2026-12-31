import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('CORE-13 operations screens', () => {
  const root = join(__dirname, '..', '..', '..');
  const read = (p: string) => readFileSync(join(root, p), 'utf8');

  it('migration+mirror identical; stale alert after 3 beats, takeover after 5 minutes', () => {
    const mig = read('apps/api/prisma/migrations/202612312402_core13_worker_stale_takeover/migration.sql');
    expect(read('db/sql/202612312402_core13_worker_stale_takeover.sql')).toBe(mig);
    expect(mig).toContain('worker_stale_check');
    expect(mig).toContain("interval '90 seconds'");
    expect(mig).toContain("sec_alert_raise('worker_stale'");
    expect(mig).toContain('worker_takeover_claim');
    expect(mig).toContain('pg_try_advisory_xact_lock');
    expect(mig).toContain("interval '5 minutes'");
    expect(mig).toContain('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC');
  });

  it('System health cards call the six doors; SIEM and Privacy pages linked', () => {
    const page = read('apps/web/src/pages/settings/SystemHealth.tsx');
    expect(page).toContain('ops-processes');
    expect(page).toContain('ops-queues');
    expect(page).toContain('ops-standby');
    expect(page).toContain('ops_worker_stale');
    const client = read('apps/web/src/api/systemHealthOps.ts');
    for (const route of ['/settings/system-health/processes', '/settings/system-health/replication',
      '/settings/system-health/governance-dispatch', '/settings/system-health/partition-maintain']) {
      expect(client).toContain(route);
    }
    const settings = read('apps/web/src/pages/settings/Settings.tsx');
    expect(settings).toContain('PrivacyRequestsPage');
    expect(settings).toContain('SiemExportSettings');
  });

  it('compose worker healthcheck reads its heartbeat row, never dummy exit 0', () => {
    const compose = read('infra/docker/docker-compose.yml');
    expect(compose).toContain('FROM worker_instances WHERE host=$1');
    expect(compose).not.toContain('process.exit(0)');
  });

  it('the six routes are out of the api-only list', () => {
    const fates = JSON.parse(read('tools/checks/settings-route-fates.json')) as
      { routes?: Record<string, { fate: string }> } & Record<string, { fate: string }>;
    const routes = fates.routes ?? fates;
    for (const k of ['GET /settings/system-health/processes', 'GET /settings/system-health/replication',
      'POST /settings/system-health/governance-dispatch', 'POST /settings/system-health/partition-maintain',
      'GET /settings/privacy/requests']) {
      expect(routes[k]?.fate).toBe('ui');
    }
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
describe('CORE-13 execution proof as sham_app', () => {
  it('worker stale/takeover doors execute as sham_app admin; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const stale = await asApp(async () => (await execDb.query(
        `SELECT public.worker_stale_check() AS j`)).rows[0].j);
      expect(typeof stale.worker_alive).toBe('boolean');
      const claim = await asApp(async () => (await execDb.query(
        `SELECT public.worker_takeover_claim() AS j`)).rows[0].j);
      expect(typeof claim.claimed).toBe('boolean');
      expect(claim.takeover_after_seconds).toBe(300);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(`SELECT public.worker_stale_check()`),
        /permission denied|privilege/i);
      await expectRefused(() => execDb.query(`SELECT public.worker_takeover_claim()`),
        /permission denied|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
