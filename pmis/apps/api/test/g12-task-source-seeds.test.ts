import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** G12 and F15 (migration 4275): six task source rules are seeded OFF, each pointing at a date field of its register and at an existing task. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const ROWS: Array<[string, string, string]> = [
  ['rf_design', 'A2', 'tssr_approved'],
  ['rf_design', 'A4', 'lld_approved_date'],
  ['acquisition', 'A1', 'candidate_submitted_date'],
  ['as_built', 'D15', 'as_built_date'],
  ['rf_design', 'A5', 'mw_los_survey_date'],
  ['dismantle', 'E1', 'rfd_date'],
];

describe('G12 task source seeds (4275)', () => {
  for (const [register, task, field] of ROWS) {
    it(`${register} -> ${task}: seeded off, date field ${field}, task and field exist`, async () => {
      const r = await db.query(`SELECT date_field, data_eq, data_in FROM register_task_sources WHERE register_key = $1 AND task_code = $2`, [register, task]);
      expect(r.rows).toHaveLength(1);
      expect(r.rows[0].date_field).toBe(field);
      expect(r.rows[0].data_eq).toEqual({});
      expect(r.rows[0].data_in).toEqual({});
      const f = await db.query(`SELECT field_type FROM register_fields WHERE register_key = $1 AND code = $2`, [register, field]);
      expect(f.rows[0].field_type).toBe('date');
      const t = await db.query(`SELECT 1 FROM task_definitions WHERE code = $1 AND is_active LIMIT 1`, [task]);
      expect(t.rowCount).toBe(1);
    });

    it(`${register} -> ${task}: fires only when the owner turns it on`, async () => {
      const site = await makeSite(db, 5);
      await db.query('BEGIN');
      try {
        await db.query(`SET LOCAL session_replication_role = replica`);
        const rec = await db.query(
          `INSERT INTO register_records (entity_id, register_key, site_id, state, data, is_current, version_no, record_type, region_id)
           VALUES (gen_random_uuid(), $1, $2, 'entry', $3::jsonb, true, 1, NULL, 5) RETURNING id`,
          [register, site.id, JSON.stringify({ [field]: '2026-01-05' })],
        );
        const id = rec.rows[0].id;
        const was = (await db.query(`SELECT is_active FROM register_task_sources WHERE register_key = $1 AND task_code = $2`, [register, task])).rows[0].is_active;
        expect(was).toBe(false);
        expect((await db.query(`SELECT reg_source_matches($1, $2) AS m`, [id, task])).rows[0].m).toBe(false);
        await db.query(`UPDATE register_task_sources SET is_active = true WHERE register_key = $1 AND task_code = $2`, [register, task]);
        expect((await db.query(`SELECT reg_source_matches($1, $2) AS m`, [id, task])).rows[0].m).toBe(true);
        await db.query(`UPDATE register_records SET data = '{}'::jsonb WHERE id = $1`, [id]);
        expect((await db.query(`SELECT reg_source_matches($1, $2) AS m`, [id, task])).rows[0].m).toBe(false);
      } finally {
        await db.query('ROLLBACK');
      }
    });
  }

  it('seeds exactly these six rows as off', async () => {
    const r = await db.query(
      `SELECT count(*)::int AS n FROM register_task_sources WHERE NOT is_active AND (register_key, task_code) IN (('rf_design','A2'),('rf_design','A4'),('rf_design','A5'),('acquisition','A1'),('as_built','D15'),('dismantle','E1'))`,
    );
    expect(r.rows[0].n).toBe(6);
  });

  it('leaves the existing active rows alone', async () => {
    const r = await db.query(`SELECT count(*)::int AS n FROM register_task_sources WHERE is_active AND register_key IN ('procurement','permits_hse','gecol','hlc')`);
    expect(r.rows[0].n).toBeGreaterThanOrEqual(11);
  });
});
