import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** F15 / A5 (migration 5145): a computed date column "later of" feeds one task source row. Readers keep reading one key. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const MIGRATION = join(__dirname, '..', 'prisma', 'migrations', '5145_register_later_of_date', 'migration.sql');
const FIELD = 'a5_later_of_date';

/** Runs fn inside a transaction that is always rolled back; the computed-column trigger fires even under replica mode. */
async function inTx<T>(fn: () => Promise<T>): Promise<T> {
  await db.query('BEGIN');
  try {
    await db.query(`ALTER TABLE register_records ENABLE ALWAYS TRIGGER register_records_computed`);
    await db.query(`SET LOCAL session_replication_role = replica`);
    return await fn();
  } finally {
    await db.query('ROLLBACK');
  }
}

async function rfRecord(siteId: string, data: Record<string, string>): Promise<string> {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, state, data, is_current, version_no, record_type, region_id)
     VALUES (gen_random_uuid(), 'rf_design', $1, 'entry', $2::jsonb, true, 1, NULL, 5) RETURNING id`,
    [siteId, JSON.stringify(data)],
  );
  return r.rows[0].id;
}
const value = async (id: string): Promise<unknown> => (await db.query(`SELECT data -> '${FIELD}' AS v FROM register_records WHERE id = $1`, [id])).rows[0].v;

describe('later-of computed date column', () => {
  it('has the column, protected and hidden, and the A5 source row OFF on it', async () => {
    const f = (await db.query(`SELECT field_type, derived, is_system, in_list, in_template, in_export, options FROM register_fields WHERE register_key = 'rf_design' AND code = $1`, [FIELD])).rows[0];
    expect(f.field_type).toBe('date');
    expect(f.derived).toBe(true);
    expect(f.is_system).toBe(true);
    expect([f.in_list, f.in_template, f.in_export]).toEqual([false, false, false]);
    expect(f.options.later_of).toEqual(['mw_los_survey_date', 'link_budget_date']);
    const s = (await db.query(`SELECT date_field, is_active, data_eq, data_in FROM register_task_sources WHERE register_key = 'rf_design' AND task_code = 'A5'`)).rows[0];
    expect(s).toEqual({ date_field: FIELD, is_active: false, data_eq: {}, data_in: {} });
    expect((await db.query(`SELECT 1 FROM task_definitions WHERE code = 'A5' AND is_active LIMIT 1`)).rowCount).toBe(1);
  });

  it('takes the later date, whichever input is later (HUB)', async () => {
    const site = await makeSite(db, 5);
    await inTx(async () => {
      const a = await rfRecord(site.id, { site_type: 'HUB', mw_los_survey_date: '2026-03-01', link_budget_date: '2026-03-20' });
      expect(await value(a)).toBe('2026-03-20');
      const b = await rfRecord((await makeSite(db, 5)).id, { site_type: 'HUB', mw_los_survey_date: '2026-04-09', link_budget_date: '2026-04-02' });
      expect(await value(b)).toBe('2026-04-09');
    });
  });

  it('has no value unless both dates are present, and drops it when one is removed', async () => {
    const site = await makeSite(db, 5);
    await inTx(async () => {
      const a = await rfRecord(site.id, { site_type: 'HUB', mw_los_survey_date: '2026-03-01' });
      expect(await value(a)).toBeNull();
      await db.query(`UPDATE register_records SET data = data || '{"link_budget_date":"2026-03-05"}'::jsonb WHERE id = $1`, [a]);
      expect(await value(a)).toBe('2026-03-05');
      await db.query(`UPDATE register_records SET data = data - 'mw_los_survey_date' WHERE id = $1`, [a]);
      expect(await value(a)).toBeNull();
    });
  });

  it('applies only to HUB and Terminal sites, in any letter case', async () => {
    await inTx(async () => {
      const both = { mw_los_survey_date: '2026-05-01', link_budget_date: '2026-05-02' };
      expect(await value(await rfRecord((await makeSite(db, 5)).id, { ...both, site_type: 'hub' }))).toBe('2026-05-02');
      expect(await value(await rfRecord((await makeSite(db, 5)).id, { ...both, site_type: 'Terminal' }))).toBe('2026-05-02');
      expect(await value(await rfRecord((await makeSite(db, 5)).id, { ...both, site_type: 'FN' }))).toBeNull();
      expect(await value(await rfRecord((await makeSite(db, 5)).id, both))).toBeNull();
    });
  });

  it('feeds the unchanged reader reg_source_matches once the A5 rule is on', async () => {
    await inTx(async () => {
      const hub = await rfRecord((await makeSite(db, 5)).id, { site_type: 'HUB', mw_los_survey_date: '2026-06-01', link_budget_date: '2026-06-03' });
      const fn = await rfRecord((await makeSite(db, 5)).id, { site_type: 'FN', mw_los_survey_date: '2026-06-01', link_budget_date: '2026-06-03' });
      const m = async (id: string): Promise<boolean> => (await db.query(`SELECT reg_source_matches($1, 'A5') AS m`, [id])).rows[0].m;
      expect(await m(hub)).toBe(false);
      await db.query(`UPDATE register_task_sources SET is_active = true WHERE register_key = 'rf_design' AND task_code = 'A5'`);
      expect(await m(hub)).toBe(true);
      expect(await m(fn)).toBe(false);
    });
  });

  it('keeps the earlier behaviour of reg_computed_apply (auto numbers, number formulas) and patches it once', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.reg_computed_apply()'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain('reg_autonum_next');
    expect(def).toContain('days_between');
    expect(def.split('jsonb_array_length(lo.options -> \'later_of\')').length - 1).toBe(1);
  });

  it('offers the computed date in Settings > Task source rules (the read function)', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.register_task_sources_json()'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain(`jsonb_typeof(f.options -> 'later_of') = 'array'`);
  });

  it('is idempotent: running the migration again changes nothing', async () => {
    const sql = readFileSync(MIGRATION, 'utf8');
    const before = await db.query(`SELECT md5(pg_get_functiondef('public.reg_computed_apply()'::regprocedure)) AS a, md5(pg_get_functiondef('public.register_task_sources_json()'::regprocedure)) AS b, (SELECT count(*)::int FROM register_task_sources) AS n`);
    await db.query('BEGIN');
    try {
      await db.query(sql);
      const after = await db.query(`SELECT md5(pg_get_functiondef('public.reg_computed_apply()'::regprocedure)) AS a, md5(pg_get_functiondef('public.register_task_sources_json()'::regprocedure)) AS b, (SELECT count(*)::int FROM register_task_sources) AS n`);
      expect(after.rows[0]).toEqual(before.rows[0]);
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
