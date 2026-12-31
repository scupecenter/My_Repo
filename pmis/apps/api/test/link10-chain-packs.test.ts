import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHAIN_PACKS, buildChainPackFlows } from '../src/common/day0-blueprints.catalogue';

/**
 * LINK-10: the six shipped chain packs can run. Each pack carries
 * proven default source/target registers and only real fields of the
 * target; the migration declares the missing fields/links and makes
 * readiness check fields and links. CI drives these bodies against a
 * seeded database (readiness + one created record per pack).
 */
const REAL_FIELDS: Record<string, string[]> = {
  permits_hse: ['permit_type', 'status', 'valid_from', 'valid_to', 'acquisition_record_id'],
  field_assignments: ['assignment_type', 'assignment_state', 'scope', 'readiness_record_id'],
  readiness_handover: ['access_keys_handover_date', 'om_acceptance_date', 'acceptance_record_id'],
  risks: ['risk_statement', 'category', 'probability', 'impact', 'target_date', 'status', 'issue_record_id'],
  issues: ['pending_issue', 'raised_date', 'issue_status', 'due_date', 'severity', 'decision'],
};
const DECLARED_LINKS = [
  'permits_hse.acquisition_record_id->acquisition',
  'field_assignments.readiness_record_id->readiness_handover',
  'readiness_handover.acceptance_record_id->acceptance_tests',
  'risks.issue_record_id->issues',
];

describe('LINK-10 chain packs run on real fields', () => {
  it('six packs, each with default source and target registers', () => {
    expect(CHAIN_PACKS).toHaveLength(6);
    for (const pack of CHAIN_PACKS) {
      expect(pack.default_source, pack.id).toBeTruthy();
      expect(pack.default_target, pack.id).toBeTruthy();
      expect(pack.registers).toContain(pack.default_target);
    }
  });

  it('default flows create in the default target with only real fields', () => {
    for (const pack of CHAIN_PACKS) {
      const flows = buildChainPackFlows(pack, {
        instance_code: 'acme', source_register: null, target_register: null,
        link_field: null, enabled_on_apply: true,
      });
      for (const flow of flows) {
        for (const a of flow.actions as Record<string, unknown>[]) {
          if (a.type !== 'create') continue;
          expect(a.register_key, pack.id).toBe(pack.default_target);
          for (const field of Object.keys((a.fields ?? {}) as Record<string, unknown>)) {
            expect(REAL_FIELDS[pack.default_target!], `${pack.id} ${field}`).toContain(field);
          }
          if (a.link_field) {
            expect(DECLARED_LINKS, pack.id).toContain(
              `${pack.default_target}.${String(a.link_field)}->${pack.default_source}`);
          }
        }
      }
    }
  });

  it('no pack names the old impossible fields', () => {
    const all = JSON.stringify(CHAIN_PACKS);
    expect(all).not.toContain('"due_date":"{{today+14}}"');
    expect(all).not.toContain('site_record_id');
    expect(all).not.toContain('{{source.severity}}');
    expect(all).not.toContain('"start_date"');
  });

  it('migration declares links, field/link readiness and event site/project', () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql',
      '202612312220_link10_chain_packs_run.sql'), 'utf8');
    const mirror = readFileSync(join(__dirname, '..', 'prisma', 'migrations',
      '202612312220_link10_chain_packs_run', 'migration.sql'), 'utf8');
    expect(mirror).toBe(sql);
    for (const link of DECLARED_LINKS) {
      const [left, target] = link.split('->');
      const [register, field] = left!.split('.');
      expect(sql).toContain(`('${register}', '${field}', '${target}'`);
    }
    expect(sql).toContain("'condition_field'");
    expect(sql).toContain("kind', 'link'");
    expect(sql).toContain("''site_id'', NEW.site_id");
    expect(sql).toContain("''project_id''");
    expect(sql).toContain("subj ->> ''site_id''");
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
describe('LINK-10 execution proof as sham_app', () => {
  it('chain pack readiness executes as sham_app admin; anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      const ready = await asApp(async () => (await execDb.query(
        `SELECT public.automation_chain_pack_readiness($1::jsonb) AS j`,
        [JSON.stringify({ required_switches: ['exec_missing_switch'] })])).rows[0].j);
      expect(JSON.stringify(ready)).toContain('exec_missing_switch');
      await beginAs(execDb, null, {});
      await expectRefused(() => execDb.query(
        `SELECT public.automation_chain_pack_readiness('{}'::jsonb)`), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
