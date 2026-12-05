import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Migration 2945 (ENG-20): reg_autonum_next now runs on numbering_core. It must return exactly what the 0955 body (kept as reg_autonum_next_legacy) returns.
 * Rows are inserted in a transaction that is rolled back.
 */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

const OPTS: Record<string, unknown>[] = [
  {}, { prefix: 'T-' }, { prefix: 'T-', pad: 3, start: 7 }, { prefix: 'A/', pad: 1 }, { prefix: 'Y', yearly: true, pad: 5 },
  { prefix: 'Z', pad: 2, start: 99 }, { pad: 10, start: 999999999 }, { prefix: 'T-', pad: 3, start: 1 },
];
const both = async (code: string, o: Record<string, unknown>) => {
  const a = await db.query('SELECT reg_autonum_next($1, $2, $3::jsonb) AS v', ['gecol', code, JSON.stringify(o)]);
  const b = await db.query('SELECT reg_autonum_next_legacy($1, $2, $3::jsonb) AS v', ['gecol', code, JSON.stringify(o)]);
  return [a.rows[0].v, b.rows[0].v];
};

describe('reg_autonum_next over numbering_core', () => {
  it('matches the 0955 body on an empty column, with gaps, truncation and non-numeric neighbours', async () => {
    await db.query('BEGIN');
    // the helper rows only need data: skip the triggers of register_records for this transaction (rolled back below)
    await db.query("SET LOCAL session_replication_role = 'replica'");
    try {
      for (const o of OPTS) { const [n, l] = await both('an_eq', o); expect(n).toBe(l); }
      const year = new Date().getFullYear();
      const vals = ['T-005', 'T-009', 'T-x1', 'T-12345', 'T-0000000000000000007', 'A/3', `Y${year}-00041`, `Y${year - 1}-00099`, 'Z98', 'Z', '999999999'];
      for (const v of vals) {
        await db.query(`INSERT INTO register_records (entity_id, register_key, state, data) VALUES (gen_random_uuid(), 'gecol', 'voided', jsonb_build_object('an_eq', $1::text))`, [v]);
      }
      for (const o of OPTS) { const [n, l] = await both('an_eq', o); expect(n).toBe(l); }
      expect((await both('an_eq', { prefix: 'T-', pad: 3, start: 7 }))[0]).toBe('T-12346');
      expect((await both('an_eq', { prefix: 'Y', yearly: true, pad: 5 }))[0]).toBe(`Y${year}-00042`);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('keeps the legacy body and the new body owned by the definer and closed to the public', async () => {
    const r = await db.query(`SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, has_function_privilege('public', p.oid, 'EXECUTE') AS pub
                                FROM pg_proc p WHERE p.proname IN ('reg_autonum_next', 'reg_autonum_next_legacy')`);
    expect(r.rows.length).toBe(2);
    for (const x of r.rows) { expect(x.owner).toBe('pmis_definer'); expect(x.pub).toBe(false); }
  });
});
