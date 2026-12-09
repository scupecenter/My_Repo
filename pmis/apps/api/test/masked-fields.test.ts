import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 1843: the masking list (setting privacy.masked_fields). masked_fields_for is the one read door for both consumers;
 * admin_set_masked_fields is the only writer (admin.settings edit, a reason, If-Match, closed scopes, one audit row).
 */
let db: PgClient;
let adminId: string;
let plainId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  plainId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => {
  await db.end();
});

const set = (fields: unknown, reason: string, version: number | null) =>
  db.query('SELECT admin_set_masked_fields($1::jsonb, $2, $3::int) AS j', [JSON.stringify(fields), reason, version]);
const forScope = async (scope: string) => (await db.query('SELECT masked_fields_for($1) AS f', [scope])).rows[0].f as string[];
const entry = (field: string, scope: string) => ({ field, scope, note_en: '', note_ar: '' });
const SEED = ['address', 'email', 'iban', 'national_id', 'phone', 'salary'];

describe('masked fields (1843)', () => {
  it('is a reader door: no session is refused, a signed job or a signed-in person reads', async () => {
    await db.query('BEGIN');
    await db.query('SAVEPOINT a');
    await expect(forScope('feed')).rejects.toThrow(/permission denied/);
    await db.query('ROLLBACK TO a');
    await beginAs(db, null, { via: 'job', jobName: 'bi_feed' });
    expect(Array.isArray(await forScope('feed'))).toBe(true);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await beginAs(db, plainId);
    expect(Array.isArray(await forScope('ai'))).toBe(true);
    await db.query('ROLLBACK');
  });
  it('seeds six sensitive fields masked for both consumers', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT masked_fields_state() AS j')).rows[0].j;
    expect(st.can_edit).toBe(true);
    expect(st.fields.map((f: { field: string }) => f.field).sort()).toEqual(SEED);
    expect(st.fields.every((f: { scope: string }) => f.scope === 'both')).toBe(true);
    expect(await forScope('ai')).toEqual(SEED);
    expect(await forScope('feed')).toEqual(SEED);
    await db.query('SAVEPOINT a');
    await expect(forScope('other')).rejects.toThrow();
    await db.query('ROLLBACK');
  });

  it('applies a scope to its own consumer and both, saves with one audit row, and drops the whole list', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT masked_fields_state() AS j')).rows[0].j;
    const saved = (await set([entry('salary', 'ai'), entry('phone', 'feed'), entry('email', 'both')], 'narrow the list', st.version)).rows[0].j;
    expect(saved.fields.map((f: { field: string }) => f.field)).toEqual(['salary', 'phone', 'email']);
    expect(await forScope('ai')).toEqual(['email', 'salary']);
    expect(await forScope('feed')).toEqual(['email', 'phone']);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'masked_fields_update' AND entity_id = 'privacy.masked_fields'`);
    expect(audit.rows[0].n).toBe(1);
    await set([], 'unmask everything', saved.version);
    expect(await forScope('ai')).toEqual([]);
    expect(await forScope('feed')).toEqual([]);
    await db.query('ROLLBACK');
  });

  it('refuses a stale version, an unchanged list, a missing reason, a bad field or scope, a duplicate pair and more than 200 entries', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query('SELECT masked_fields_state() AS j')).rows[0].j;
    const same = st.fields;
    const refuse = async (p: Promise<unknown>) => {
      await db.query('SAVEPOINT a');
      await expect(p).rejects.toThrow();
      await db.query('ROLLBACK TO a');
    };
    await refuse(set([entry('salary', 'ai')], 'stale', st.version + 1));
    await refuse(set(same, 'unchanged', st.version));
    await refuse(set([entry('salary', 'ai')], '  ', st.version));
    await refuse(set([entry('Bad Field', 'ai')], 'bad field', st.version));
    await refuse(set([entry('salary', 'everyone')], 'bad scope', st.version));
    await refuse(set([entry('salary', 'ai'), entry('salary', 'ai')], 'duplicate', st.version));
    await refuse(set(Array.from({ length: 201 }, (_, i) => entry(`f${i}`, 'ai')), 'too many', st.version));
    await refuse(set({ field: 'salary' }, 'not a list', st.version));
    // the same field under two different scopes is not a duplicate
    const ok = (await set([entry('salary', 'ai'), entry('salary', 'feed')], 'two scopes', st.version)).rows[0].j;
    expect(ok.fields).toHaveLength(2);
    await db.query('ROLLBACK');
  });

  it('refuses a caller who is not a System Admin, for the state and for the write', async () => {
    await db.query('BEGIN');
    await beginAs(db, plainId);
    await db.query('SAVEPOINT a');
    await expect(db.query('SELECT masked_fields_state()')).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(set([entry('salary', 'ai')], 'not allowed', null)).rejects.toThrow();
    await db.query('ROLLBACK');
  });
});
