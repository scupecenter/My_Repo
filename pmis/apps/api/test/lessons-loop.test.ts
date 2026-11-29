import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { superDb } from './helpers';

/** Migration 1145: GR-10, Lessons loop. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('lessons_loop', () => {
  it('adds the lessons loop fields and links to Lessons Learned', async () => {
    const f = await db.query(`SELECT count(*)::int AS n FROM register_fields WHERE register_key = 'lessons_learned' AND code IN ('risk_record_id', 'ncr_record_id', 'applied_status', 'reviewer', 'contractor_record_id')`);
    expect(f.rows[0].n).toBe(5);
    const l = await db.query(`SELECT count(*)::int AS n FROM register_links WHERE register_key = 'lessons_learned' AND field_code IN ('risk_record_id', 'contractor_record_id')`);
    expect(l.rows[0].n).toBe(2);
  });
});
