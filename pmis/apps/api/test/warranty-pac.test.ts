import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** G-13 (migration 3610): off by default, the writer validates, the derived counters are empty while off and follow the PAC task while on. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

/** Door rule: the reader proves a signed job inside the database, so this test signs one (beginAs) in a transaction that is rolled back. */
const asJob = async <T>(run: () => Promise<T>): Promise<T> => {
  await db.query('BEGIN');
  try {
    await beginAs(db, null, { jobName: 'door_test' });
    return await run();
  } finally {
    await db.query('ROLLBACK');
  }
};


describe('warranty start on PAC', () => {
  it('is off by default with the default task map', async () => {
    const c = (await asJob(() => db.query(`SELECT warranty_pac_cfg() AS c`))).rows[0].c;
    expect(c.enabled).toBe(false);
    expect(c.lead_days).toBe(30);
    expect(c.tasks.SiteDlp).toEqual({ pac: 'B13', fac: 'B15' });
    expect(c.tasks.Equipment).toEqual({ pac: 'D16', fac: 'D18' });
  });

  it('the writer validates the body', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      for (const body of [`'{"enabled": true, "lead_days": 30}'`, `'{"enabled": 1, "lead_days": 30, "tasks": {"SiteDlp": {"pac": "B13"}}}'`, `'{"enabled": true, "lead_days": -1, "tasks": {"SiteDlp": {"pac": "B13"}}}'`,
        `'{"enabled": true, "lead_days": 30, "tasks": {"Nope": {"pac": "B13"}}}'`, `'{"enabled": true, "lead_days": 30, "tasks": {"SiteDlp": {"pac": "ZZZ"}}}'`, `'{"enabled": true, "lead_days": 30, "tasks": {"SiteDlp": {"pac": "B13", "x": 1}}}'`]) {
        await db.query('SAVEPOINT s1');
        await expect(db.query(`SELECT admin_save_warranty_pac_auto(${body}::jsonb, 'try a bad value', 0)`)).rejects.toThrow();
        await db.query('ROLLBACK TO s1');
      }
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('derives nothing while off, and a switched-on reader returns a list', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`SELECT set_config('app.region_ids', '*', true)`);
      expect((await db.query(`SELECT warranty_pac_counters(NULL, 10) AS c`)).rows[0].c).toMatchObject({ enabled: false, items: [] });
      await db.query(`UPDATE settings SET value = jsonb_set(value, '{enabled}', 'true') WHERE key = 'warranty.pac_auto'`);
      const c = (await db.query(`SELECT warranty_pac_counters(NULL, 10) AS c`)).rows[0].c;
      expect(c.enabled).toBe(true);
      expect(Array.isArray(c.items)).toBe(true);
      const s = (await db.query(`SELECT * FROM warranty_pac_strip()`)).rows[0];
      expect(s.lead_days).toBe(30);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('pmis_app can run the reader and the writer', async () => {
    const r = await db.query(`SELECT has_function_privilege('pmis_app', 'warranty_pac_counters(uuid, integer)', 'EXECUTE') AS a, has_function_privilege('pmis_app', 'admin_save_warranty_pac_auto(jsonb, text, integer)', 'EXECUTE') AS b`);
    expect(r.rows[0]).toEqual({ a: true, b: true });
  });
});
