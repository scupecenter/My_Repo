import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 10212 (DI-10, #952): the cap on names pasted at once in the data intake review queue.
 * admin_set_imports_paste_names_max is the only writer (admin.settings edit for all regions, a reason, If-Match,
 * whole number 10 to 2000, one audit row); imports_paste_names_max_json reads. There is no on/off switch: pasting
 * is an explicit user action, so the only setting is the cap.
 */
let db: PgClient;
let adminId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const set = (value: number, reason: string, version: number | null) =>
  db.query('SELECT admin_set_imports_paste_names_max($1::int, $2, $3::int) AS j', [value, reason, version]);

describe('paste-names limit settings (10212)', () => {
  it('reads the default 500, saves a valid change with one audit row, and refuses a stale version and an out-of-range value', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT imports_paste_names_max_json() AS j')).rows[0].j;
    expect(st.max_names).toBe(500);
    expect(st.default_max_names).toBe(500);
    expect(st.min).toBe(10);
    expect(st.max).toBe(2000);
    expect(st.can_edit).toBe(true);
    const saved = (await set(250, 'smaller pastes for review', st.version)).rows[0].j;
    expect(saved.max_names).toBe(250);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'imports_paste_names_max_update' AND entity_id = 'imports.paste_names_max'`);
    expect(audit.rows[0].n).toBeGreaterThanOrEqual(1);
    await db.query('SAVEPOINT a');
    await expect(set(300, 'stale', st.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(9, 'too small', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(2001, 'too big', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set(250, 'same value', saved.version)).rejects.toThrow();
    await db.query('ROLLBACK');
  });
});
