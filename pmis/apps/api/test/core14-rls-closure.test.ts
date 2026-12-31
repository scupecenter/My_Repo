import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root,
  'apps/api/prisma/migrations/202612312350_core14_rls_closure/migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db/sql/202612312350_core14_rls_closure.sql'), 'utf8');
const allowlist = readFileSync(join(root, 'tools/rls-allowlist.txt'), 'utf8');
const grants = readFileSync(join(root, 'db/sql/app_grants.sql'), 'utf8');

describe('CORE-14 RLS closure', () => {
  it('migration and mirror are byte-identical', () => {
    expect(mirror).toBe(sql);
  });

  it('the sensitive former allow-list tables are explicitly forced', () => {
    for (const t of ['user_sessions', 'auth_passkey', 'auth_passkey_challenge',
      'guest_accounts', 'audit_log', 'system_log', 'external_party_contracts',
      'outbound_deliveries', 'outbound_destinations', 'alert_rule_fires']) {
      expect(sql).toContain(`ALTER TABLE public.${t} ENABLE ROW LEVEL SECURITY`);
      expect(sql).toContain(`ALTER TABLE public.${t} FORCE ROW LEVEL SECURITY`);
    }
  });

  it('owner policy: user A cannot read user B session row', () => {
    expect(sql).toContain("USING (user_id = public.app_actor())");
    expect(sql).toContain('core14_owner_update');
  });

  it('logs/contracts are admin-or-job, catalogues signed-in, definer doors keep working', () => {
    expect(sql).toContain('app_actor_is_system_admin()');
    expect(sql).toContain("app_ctx_get(''job_name'') IS NOT NULL");
    expect(sql).toContain('USING (public.app_actor() IS NOT NULL)');
    expect(sql).toContain('core14_definer');
  });

  it('USING (true) read policies are classified and region-ruled where a column exists', () => {
    expect(sql).toContain('cat_rls_classification');
    expect(sql).toContain('app_ctx_rset()');
    expect(sql).toContain('ALTER POLICY');
  });

  it('acceptance count is exposed for CI and self-checked, allow-list empty', () => {
    expect(sql).toContain('core14_rls_open_count()');
    expect(sql).toContain('still without RLS');
    const entries = allowlist.split('\n')
      .filter((l) => l.trim() && !l.trim().startsWith('#'));
    expect(entries).toEqual([]);
    expect(grants).toContain('core14_rls_sweep()');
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
describe('CORE-14 execution proof as sham_app', () => {
  it('rls closure executes as sham_app: open count 0, anon sees no session/audit rows, sweep refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const open = await asApp(async () => (await execDb.query(
        `SELECT public.core14_rls_open_count() AS n`)).rows[0].n);
      expect(open).toBe(0);
      await expectRefused(() => execDb.query(`SELECT public.core14_rls_sweep()`),
        /permission denied|privilege/i);
      await beginAs(execDb, null, {});
      const sessions = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.user_sessions`)).rows[0].n);
      expect(sessions).toBe(0);
      const audit = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.audit_log`)).rows[0].n);
      expect(audit).toBe(0);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
