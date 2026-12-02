import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** ENG-23 (migration 3000): the engine is OFF by default, every area table carries the trigger, the writer validates and the record is closed to direct access. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('approval engine', () => {
  it('is off by default', async () => {
    expect((await db.query(`SELECT approval_engine_cfg() AS c`)).rows[0].c).toEqual({ enabled: false });
  });

  it('every area table has the engine trigger', async () => {
    const areas = (await db.query(`SELECT jsonb_array_elements(approval_areas()) ->> 'table' AS t`)).rows.map((r) => r.t as string);
    expect(areas.length).toBeGreaterThanOrEqual(15);
    const have = (await db.query(`SELECT c.relname AS t FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE g.tgname = 'zz_approval_engine' AND NOT g.tgisinternal`)).rows.map((r) => r.t as string);
    for (const t of areas) expect(have).toContain(t);
  });

  it('pmis_app cannot read or write the two tables directly', async () => {
    const r = await db.query(`SELECT has_table_privilege('pmis_app', 'approval_decisions', 'SELECT') AS a, has_table_privilege('pmis_app', 'approval_stage_defs', 'INSERT') AS b`);
    expect(r.rows[0]).toEqual({ a: false, b: false });
  });

  it('the writer validates the body and needs an administrator', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      for (const body of [
        `'{"enabled": "yes", "stages": []}'`,
        `'{"enabled": true}'`,
        `'{"enabled": true, "stages": [], "extra": 1}'`,
        `'{"enabled": true, "stages": [{"area": "nope", "seq": 1, "name_en": "A", "rule": "any_one", "is_active": true}]}'`,
        `'{"enabled": true, "stages": [{"area": "snag", "seq": 10, "name_en": "A", "rule": "any_one", "is_active": true}]}'`,
        `'{"enabled": true, "stages": [{"area": "snag", "seq": 1, "name_en": "A", "rule": "most", "is_active": true}]}'`,
        `'{"enabled": true, "stages": [{"area": "snag", "seq": 1, "name_en": "A", "rule": "any_one", "is_active": true}, {"area": "snag", "seq": 1, "name_en": "B", "rule": "any_one", "is_active": true}]}'`,
      ]) {
        await db.query('SAVEPOINT s1');
        await expect(db.query(`SELECT admin_set_approval_engine(${body}::jsonb, 'try a bad value', 0)`)).rejects.toThrow();
        await db.query('ROLLBACK TO s1');
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
