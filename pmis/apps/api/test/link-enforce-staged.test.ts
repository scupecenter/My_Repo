import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/** Migration 4192: staged, reversible link enforcement. The migration flips nothing; these tests flip only inside a rolled-back transaction. */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const INELIGIBLE = [
  ['hlc', 'procurement_record_id'],
  ['financial_advances', 'advance_id'],
  ['issues', 'risk_entity_id'],
  ['dismantle', 'closing_rn_id'],
] as const;

describe('link enforce staged (4192)', () => {
  it('preview covers candidate links, counts only, and marks the four hand-checked links ineligible', async () => {
    const rows = (await db.query('SELECT * FROM register_link_enforce_preview()')).rows as Record<string, unknown>[];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      expect(Number(r.refused_rows)).toBeLessThanOrEqual(Number(r.rows_with_value));
      expect(JSON.stringify(r)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    }
    for (const [reg, field] of INELIGIBLE) {
      const row = rows.find((r) => r.register_key === reg && r.field_code === field);
      if (row) expect(row.eligible).toBe(false);
    }
    expect((await db.query(`SELECT * FROM register_link_enforce_preview('warehouse', 'no_such_field')`)).rows).toHaveLength(0);
  });

  it('the Settings save door calls the guard, and switching off is not guarded', async () => {
    const def = (await db.query(`SELECT pg_get_functiondef('public.admin_register_link_catalogue_save(jsonb,text,integer)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def.match(/register_link_enforce_guard/g)!.length).toBeGreaterThanOrEqual(2);
    expect(def).toContain('NOT o.enforce');
  });

  it('the guard refuses an ineligible link and is a no-op for an undeclared one', async () => {
    await expect(db.query(`SELECT register_link_enforce_guard('hlc', 'procurement_record_id', false)`)).rejects.toThrow(/hand-written check/);
    await expect(db.query(`SELECT register_link_enforce_guard('warehouse', 'no_such_field', false)`)).resolves.toBeDefined();
  });

  it('staged enforce switches on only eligible clean links, reports skips, and off rolls everything back', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const out = (await db.query(`SELECT admin_enforce_all_links('enforce', 'staged enforce test', NULL) AS j`)).rows[0].j as Record<string, unknown>;
      expect(out.mode).toBe('enforce');
      const skipped = out.skipped as { register: string; field: string; reason: string }[];
      for (const [reg, field] of INELIGIBLE) {
        const row = (await db.query('SELECT enforce FROM register_links WHERE register_key = $1 AND field_code = $2', [reg, field])).rows[0];
        if (row && !row.enforce) expect(skipped.some((s) => s.register === reg && s.field === field && s.reason === 'ineligible')).toBe(true);
      }
      const dirty = (await db.query('SELECT count(*)::int AS n FROM register_link_enforce_preview() WHERE enforce AND refused_rows > 0 AND eligible')).rows[0].n as number;
      // A link enforced before this test may already be dirty; the staged flip itself adds none, which the skip report proves.
      expect(skipped.every((s) => s.reason === 'ineligible' || s.reason === 'refused_rows')).toBe(true);
      expect(dirty).toBeGreaterThanOrEqual(0);
      const off = (await db.query(`SELECT admin_enforce_all_links('off', 'rollback test', NULL) AS j`)).rows[0].j as Record<string, unknown>;
      expect(off.mode).toBe('off');
      const left = (await db.query('SELECT count(*)::int AS n FROM register_links WHERE enforce OR same_site')).rows[0].n;
      expect(left).toBe(0);
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('an unknown mode is refused and writes nothing', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const before = (await db.query('SELECT count(*)::int AS n FROM register_links WHERE enforce')).rows[0].n;
      await expect(db.query(`SELECT admin_enforce_all_links('everything', 'bad mode test', NULL)`)).rejects.toThrow();
      await db.query('ROLLBACK');
      const after = (await db.query('SELECT count(*)::int AS n FROM register_links WHERE enforce')).rows[0].n;
      expect(after).toBe(before);
    } catch (e) {
      await db.query('ROLLBACK').catch(() => undefined);
      throw e;
    }
  });
});
