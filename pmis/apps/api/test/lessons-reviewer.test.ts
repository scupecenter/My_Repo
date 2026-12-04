import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 7112: "who reviews" is an optional user field of the Lessons Learned register, information only. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('lessons reviewer field', () => {
  it('is one optional user field, not required, in the Follow-up section', async () => {
    const r = await db.query(`SELECT field_type, required, section FROM register_fields WHERE register_key = 'lessons_learned' AND code = 'reviewer_user_id'`);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0].field_type).toBe('user');
    expect(r.rows[0].required).toBe(false);
    expect(r.rows[0].section).toBe('Follow-up');
  });
  it('does not change the approval levels of the register', async () => {
    const r = await db.query(`SELECT approval_levels FROM register_definitions WHERE register_key = 'lessons_learned'`);
    expect(r.rows[0].approval_levels).toBe(2);
  });
});
