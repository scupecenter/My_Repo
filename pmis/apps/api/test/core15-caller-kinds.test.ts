import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('CORE-15 caller kinds', () => {
  const root = join(__dirname, '..', '..', '..');
  const mig = readFileSync(join(root, 'apps/api/prisma/migrations/202612312404_core15_caller_kinds/migration.sql'), 'utf8');

  it('migration+mirror identical', () => {
    expect(readFileSync(join(root, 'db/sql/202612312404_core15_caller_kinds.sql'), 'utf8')).toBe(mig);
  });

  it('declared kinds replace the app-role blanket branch', () => {
    expect(mig).toContain('definer_caller_kinds');
    expect(mig).toContain("CHECK (kind IN ('admin','signed','job'))");
    expect(mig).toContain("('dsr_transition','admin'");
    expect(mig).toContain("('siem_cursor_advance','job'");
    expect(mig).toContain("('retention_run_record','job'");
    expect(mig).toContain('app_user_is_system_admin');
    expect(mig).toContain('System Admin caller required');
    expect(mig).toContain('signed job caller required');
    // The old blanket branch is gone: no sham_*/pmis_* membership pass.
    expect(mig).not.toContain("pg_has_role(session_user");
  });

  it('PUBLIC execute revoked except RLS helpers with explicit app grant', () => {
    expect(mig).toContain("has_function_privilege('public', p.oid, 'EXECUTE')");
    expect(mig).toContain('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC');
    expect(mig).toContain("f.proname LIKE 'app\\_%'");
    expect(mig).toContain('definer_public_execute_count');
    expect(mig).toContain('definer_caller_kind_missing');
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
describe('CORE-15 execution proof as sham_app', () => {
  it('caller kinds execute as sham_app: zero PUBLIC definer, admin passes, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const pub = await asApp(async () => (await execDb.query(
        `SELECT public.definer_public_execute_count() AS n`)).rows[0].n);
      expect(pub).toBe(0);
      const missing = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.definer_caller_kind_missing()`)).rows[0].n);
      expect(missing).toBe(0);
      await asApp(async () => execDb.query(`SELECT public.arc19_caller_check('dsr_transition')`));
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.definer_caller_kinds`)).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.arc19_caller_check('dsr_transition')`), /System Admin caller required/i);
      await expectRefused(() => execDb.query(
        `SELECT public.arc19_caller_check('siem_cursor_advance')`), /signed job caller required/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
