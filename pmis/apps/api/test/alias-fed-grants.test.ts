import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/**
 * Alias-fed grants (EXC-GRANTS-CATCHALL, 2026-12-09). The blanket table rights in db/sql/app_grants.sql go to the
 * NOLOGIN alias pmis_app and reach sham_app through the 8853 membership (INHERIT); a preamble first clears every
 * direct right of sham_app, so a REVOKE that names pmis_app alone is effective for sham_app too and a forgotten
 * dual line can no longer leave a silent direct grant. These tests run against the migrated test database, after
 * app_grants.sql: the only direct table rights sham_app may hold are the explicit re-grants after the preamble (0151 library_form_templates SELECT and the 9636 pmo contract tables).
 */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('alias-fed grants', () => {
  it('the blanket table rights belong to pmis_app, not sham_app', async () => {
    const sham = await db.query(
      `SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee = 'sham_app' ORDER BY 1, 2`,
    );
    expect(sham.rows).toEqual([
      { table_name: 'library_form_templates', privilege_type: 'SELECT' },
      { table_name: 'pmo_contract_amendments', privilege_type: 'DELETE' },
      { table_name: 'pmo_contract_amendments', privilege_type: 'INSERT' },
      { table_name: 'pmo_contract_amendments', privilege_type: 'SELECT' },
      { table_name: 'pmo_contract_amendments', privilege_type: 'UPDATE' },
      { table_name: 'pmo_contract_events', privilege_type: 'INSERT' },
      { table_name: 'pmo_contract_events', privilege_type: 'SELECT' },
      { table_name: 'pmo_contracts', privilege_type: 'DELETE' },
      { table_name: 'pmo_contracts', privilege_type: 'INSERT' },
      { table_name: 'pmo_contracts', privilege_type: 'SELECT' },
      { table_name: 'pmo_contracts', privilege_type: 'UPDATE' },
    ]);
    const pmis = await db.query(
      `SELECT privilege_type, count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee = 'pmis_app' GROUP BY 1 ORDER BY 1`,
    );
    const kinds = Object.fromEntries(pmis.rows.map((r) => [r.privilege_type, r.n]));
    // The blanket re-grants everything to pmis_app; the narrowing REVOKEs below it then close the write kinds on
    // most tables by design, so an absolute write-count threshold drifts every time main narrows another table
    // (CI red at 25 writes while SELECT stays wide). Assert the shape instead: SELECT wide, the three write kinds
    // narrowed symmetrically (dual lines revoke them together), and the open/closed spot checks.
    expect(kinds.SELECT).toBeGreaterThan(100);
    expect(kinds.INSERT).toBeGreaterThan(0);
    expect(kinds.INSERT).toBe(kinds.UPDATE);
    expect(kinds.UPDATE).toBe(kinds.DELETE);
    const open = await db.query(
      `SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee = 'pmis_app' AND table_name = 'settings' AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')`,
    );
    expect(open.rows[0].n).toBe(3);
    const closed = await db.query(
      `SELECT count(*)::int AS n FROM information_schema.role_table_grants WHERE grantee = 'pmis_app' AND table_name = 'audit_log' AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE')`,
    );
    expect(closed.rows[0].n).toBe(0);
  });

  it('a dual-narrowed table stays closed to sham_app (audit_log)', async () => {
    await db.query('SET ROLE sham_app');
    try {
      await expect(db.query(`INSERT INTO audit_log (action) VALUES ('x')`)).rejects.toThrow(/permission denied/i);
    } finally {
      await db.query('RESET ROLE');
    }
  });

  it('a REVOKE that names only pmis_app is effective for sham_app (the catch-all), with a positive control', async () => {
    await db.query('BEGIN');
    try {
      await db.query(`REVOKE INSERT, UPDATE, DELETE ON settings FROM pmis_app`);
      await db.query('SET ROLE sham_app');
      const read = await db.query(`SELECT count(*)::int AS n FROM sites`);
      expect(read.rows[0].n).toBeGreaterThanOrEqual(0); // positive control: the inherited SELECT still works
      await expect(db.query(`INSERT INTO settings (key, value) VALUES ('x', '{}'::jsonb)`)).rejects.toThrow(/permission denied/i);
    } finally {
      await db.query('ROLLBACK');
      await db.query('RESET ROLE');
    }
  });
});
