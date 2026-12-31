import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** LINK-14: one owner for each automation job, shadow mode first.
 * Static shape here; live proof is the unification report (one list),
 * one register save = one outbox insert, and the kill switch on the
 * seeded database in CI Phase B. */
const root = join(__dirname, '..', '..', '..', '..');
const mig = '202612312240_link14_automation_unification';
const sql = readFileSync(
  join(root, 'apps/api/prisma/migrations', mig, 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db/sql', `${mig}.sql`), 'utf8');
const svc = readFileSync(
  join(root, 'apps/api/src/jobs/automation-flows.service.ts'), 'utf8');
const page = readFileSync(
  join(root, 'apps/web/src/pages/settings/AutomationFlows.tsx'), 'utf8');

describe('LINK-14 automation unification', () => {
  it('migration mirror is byte-identical', () => {
    expect(mirror).toBe(sql);
  });

  it('shadow mode first with compare window and kill switch', () => {
    expect(sql).toContain("'automation.unification'");
    expect(sql).toContain("'shadow'");
    expect(sql).toContain('automation_shadow_compare');
    expect(sql).toContain('kill_switch');
    expect(sql).toContain('automation_unification_switch');
  });

  it('converts legacy rules to locked system flows', () => {
    for (const t of ['alert_rules', 'link_triggers', 'register_link_fills',
      'automation_link_rules']) {
      expect(sql).toContain(`'${t}'`);
    }
    expect(sql).toContain('automation_system_flow_map');
    expect(sql).toContain('site_hub_source_event_trg');
    expect(sql).toContain('reg_lifecycle_event_trg');
  });

  it('job registry, ticket ladder, PM import, integration source', () => {
    expect(sql).toContain('automation_event_bus');
    expect(sql).toContain('ticket_escalation');
    expect(sql).toContain('escalation_ticket_ladder_tick');
    expect(sql).toContain('automation_pm_schedules_import');
    expect(sql).toContain('om_pm_plans');
    expect(sql).toContain('integration_outbox_source');
  });

  it('one list in API and screen', () => {
    expect(svc).toContain('automation_unification_report_json()');
    expect(page).toContain('unification-panel');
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
describe('LINK-14 execution proof as sham_app', () => {
  it('unification report/shadow/switch doors execute as sham_app admin; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const matched = await asApp(async () => (await execDb.query(
        `SELECT public.automation_shadow_record('exec-occ-1', '{"a":1}'::jsonb, '{"a":1}'::jsonb) AS j`)).rows[0].j);
      expect(matched).toBe(true);
      const report = await asApp(async () => (await execDb.query(
        `SELECT public.automation_unification_report_json() AS j`)).rows[0].j);
      expect(report.emit_door).toBe(true);
      expect(report.shadow_compared).toBeGreaterThan(0);
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.automation_shadow_compare WHERE occurrence_key = 'exec-occ-1'`)).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.automation_unification_report_json()`), /admin|actor|privilege/i);
      await expectRefused(() => execDb.query(
        `SELECT public.automation_shadow_record('exec-occ-2', '{}'::jsonb, '{}'::jsonb)`), /permission denied|privilege/i);
      await expectRefused(() => execDb.query(
        `SELECT public.automation_unification_switch('kill', 'link14 anon')`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
