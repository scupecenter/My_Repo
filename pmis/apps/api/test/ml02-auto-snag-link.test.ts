import { randomBytes } from 'node:crypto';
import { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Migration 5069 (ML-02): the snag that alert_auto_snag (1368) raises now links back to the register record that raised it
 * (register_entity_id = rec.entity_id, the logical record id), so the link mechanism that already exists (SNAG_SELECT in
 * snags.service.ts, entity-related.service.ts) can find the source record. A second rule — or a hand-raised snag — that already
 * links the record makes the call return NULL instead of raising a unique violation into the daily run.
 *
 * NOTE: this test uses pg directly instead of test/helpers.ts: helpers imports the app, whose @prisma/client import is broken
 * on main (fixed by open PR #2957). The test only needs the superuser connection that global-setup publishes as TEST_SUPER_URL.
 */
let db: PgClient;
beforeAll(async () => {
  db = new PgClient({ connectionString: process.env.TEST_SUPER_URL });
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

const SYSTEM = '00000000-0000-4000-a000-000000000001';
const uniq = (): string => `${process.pid}${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
const ruleParams = JSON.stringify({
  register_key: 'grid_power',
  field_code: 'result',
  fail_values: ['fail'],
  auto_snag: { snag_type: 'QC_GENERAL', severity: 'major', scope: 'CW' },
});

async function makeRule(code: string): Promise<string> {
  const r = await db.query(
    `INSERT INTO alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, created_by, updated_by)
     VALUES ($1, 'result_failed', $2::jsonb, '{}'::jsonb, 't', 't', 'b', 'b', $3, $3) RETURNING id`,
    [code, ruleParams, SYSTEM],
  );
  return r.rows[0].id as string;
}

describe('alert_auto_snag links the snag to its source record (5069)', () => {
  it('writes register_entity_id, resolves back to the record, and raises nothing twice', async () => {
    const code = `ML02-${uniq().toUpperCase()}`;
    const wf = await db.query('SELECT id FROM workflow_definitions WHERE version = 1');
    const site = (
      await db.query(
        `INSERT INTO sites (site_code, name, region_id, workflow_version_id, delivery_scenario, overall_status, updated_at)
         VALUES ($1, $2, 1, $3, 'new_build', 'in_progress', now()) RETURNING id`,
        [code, `Site ${code}`, wf.rows[0].id],
      )
    ).rows[0].id as string;
    await db.query('BEGIN');
    try {
      const rec = (
        await db.query(
          `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_current, state, data)
           VALUES (gen_random_uuid(), 'grid_power', $1, 1, true, 'entry', '{"result": "fail"}'::jsonb)
           RETURNING id, entity_id`,
          [site],
        )
      ).rows[0] as { id: string; entity_id: string };
      const rule1 = await makeRule('ml02-test');
      const snagId = (await db.query('SELECT alert_auto_snag($1, $2) AS id', [rule1, rec.id])).rows[0].id as string | null;
      expect(snagId).not.toBeNull();
      const snag = (
        await db.query('SELECT register_entity_id, severity, status FROM snags WHERE id = $1', [snagId])
      ).rows[0] as { register_entity_id: string; severity: string; status: string };
      expect(snag.register_entity_id).toBe(rec.entity_id);
      expect(snag.severity).toBe('MAJOR');
      expect(snag.status).toBe('open');
      // The link mechanism the services already use resolves the record from the snag.
      const found = (
        await db.query('SELECT r.id FROM register_records r WHERE r.entity_id = (SELECT register_entity_id FROM snags WHERE id = $1)', [snagId])
      ).rows[0] as { id: string };
      expect(found.id).toBe(rec.id);
      // The same rule again raises nothing (the autosnag memory row, pre-existing behaviour).
      const again = (await db.query('SELECT alert_auto_snag($1, $2) AS id', [rule1, rec.id])).rows[0].id as string | null;
      expect(again).toBeNull();
      // A second rule on the same record raises nothing either (the already-linked guard), instead of a unique violation.
      const rule2 = await makeRule('ml02-test-2');
      const second = (await db.query('SELECT alert_auto_snag($1, $2) AS id', [rule2, rec.id])).rows[0].id as string | null;
      expect(second).toBeNull();
      const linked = (await db.query('SELECT count(*)::int AS n FROM snags WHERE register_entity_id = $1', [rec.entity_id])).rows[0].n as number;
      expect(linked).toBe(1);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
