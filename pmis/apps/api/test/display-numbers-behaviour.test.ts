import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 3914 (settings deep review item 22): the organization number format, saved and read back against a real database. Cases run inside
 * a transaction that is rolled back, so no setting or audit row stays in the shared database.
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

const get = () => db.query(`SELECT display_numbers_json() AS j`);
const save = (numbers: unknown, reason = 'test', version: number | null = null) =>
  db.query(`SELECT admin_save_display_numbers($1::jsonb, $2, $3) AS j`, [JSON.stringify(numbers), reason, version]);
const FULL = { grouping: false, arabic_digits: true, na_label: 'n/a' };

describe('display numbers against the database (3914)', () => {
  it('the defaults are the former code behavior and every signed-in user reads them', async () => {
    await db.query('BEGIN');
    await db.query(`DELETE FROM settings WHERE key = 'display.numbers'`);
    const plain = await makeUser(db);
    await beginAs(db, plain.id);
    const j = (await get()).rows[0].j as Record<string, unknown>;
    expect(j).toMatchObject({ grouping: true, arabic_digits: false, na_label: '', version: 0, can_edit: false });
    await db.query('ROLLBACK');
  });

  it('a save is read back and audited', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const j = (await save(FULL, 'one format')).rows[0].j as Record<string, unknown>;
    expect(j).toMatchObject({ grouping: false, arabic_digits: true, na_label: 'n/a', can_edit: true });
    expect((j.version as number) > 0).toBe(true);
    const v = await db.query(`SELECT value FROM settings WHERE key = 'display.numbers'`);
    expect(v.rows[0].value).toEqual(FULL);
    const audit = await db.query(`SELECT action, entity_id, reason FROM audit_log WHERE action = 'display_numbers_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]).toMatchObject({ entity_id: 'display.numbers', reason: 'one format' });
    await db.query('ROLLBACK');
  });

  it('bad values are refused and change nothing', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await save(FULL);
    for (const bad of [
      { ...FULL, grouping: 'yes' },
      { ...FULL, arabic_digits: 1 },
      { ...FULL, na_label: 'this label is far too long to keep' },
      { ...FULL, other_key: true },
      { grouping: false, arabic_digits: true },
    ]) {
      await expect(save(bad)).rejects.toThrow();
    }
    const j = (await get()).rows[0].j as Record<string, unknown>;
    expect(j).toMatchObject(FULL);
    await db.query('ROLLBACK');
  });

  it('a stale version is refused and only an admin saves', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const j = (await save(FULL)).rows[0].j as { version: number };
    await expect(save(FULL, 'stale', j.version + 5)).rejects.toThrow();
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    const plain = await makeUser(db);
    await beginAs(db, plain.id);
    await expect(save(FULL)).rejects.toThrow();
    await db.query('ROLLBACK');
  });
});
