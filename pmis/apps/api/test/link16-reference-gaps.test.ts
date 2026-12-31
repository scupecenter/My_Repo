import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** LINK-16: remaining reference gaps. The migration closes the typed
 * columns 999626 could not name, validates NOT VALID FKs with zero
 * orphans, records the audit/archive exemption in writing, converts
 * CASCADE to RESTRICT on the three history tables, and feeds
 * Settings > Links health. Static shape here; the live proof is
 * link_column_gaps() returning only exempted columns and a refused
 * project delete on the seeded database in CI. */
const root = join(__dirname, '..', '..', '..', '..');
const mig = '202612312230_link16_reference_gaps';
const sql = readFileSync(
  join(root, 'apps/api/prisma/migrations', mig, 'migration.sql'), 'utf8');
const mirror = readFileSync(join(root, 'db/sql', `${mig}.sql`), 'utf8');
const engines = readFileSync(
  join(root, 'apps/api/src/engines/engines.service.ts'), 'utf8');
const panel = readFileSync(
  join(root, 'apps/web/src/pages/settings/LinkHealthPanel.tsx'), 'utf8');

describe('LINK-16 reference gaps', () => {
  it('migration mirror is byte-identical', () => {
    expect(mirror).toBe(sql);
  });

  it('closes every typed column the definition names', () => {
    for (const col of ['portfolio_id', 'register_record_id',
      'ball_in_court_user_id', 'contractor_record_id',
      'procurement_record_id']) {
      expect(sql).toContain(`'${col}'`);
    }
    expect(sql).toContain('NOT VALID');
    expect(sql).toContain('VALIDATE CONSTRAINT');
    // entity_id-valued references are classified, never guessed into an FK.
    expect(sql).toContain('entity_id');
    expect(sql).toContain('registry_guarded');
  });

  it('records the audit/archive exemption in writing', () => {
    expect(sql).toContain('LINK-16 exemption:');
    expect(sql).toContain("plan_freeze_rows");
  });

  it('converts CASCADE to RESTRICT on the three history tables', () => {
    for (const t of ['handover_batches', 'custody_transfers', 'steering_events']) {
      expect(sql).toContain(`'${t}'`);
    }
    expect(sql).toContain("con.confdeltype = 'c'");
    expect(sql).toContain('ON DELETE RESTRICT');
  });

  it('feeds Settings > Links health through the engines door', () => {
    expect(sql).toContain('link_reference_health_json');
    expect(engines).toContain('link_reference_health_json()');
    expect(panel).toContain('reference-health');
    expect(panel).toContain('useLinkReferenceHealth');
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
describe('LINK-16 execution proof as sham_app', () => {
  it('link reference health executes as sham_app admin; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const health = await asApp(async () => (await execDb.query(
        `SELECT public.link_reference_health_json() AS j`)).rows[0].j);
      expect(Array.isArray(health.gaps)).toBe(true);
      expect(Array.isArray(health.not_valid)).toBe(true);
      expect(Array.isArray(health.delete_rules)).toBe(true);
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.link_reference_health_json()`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
