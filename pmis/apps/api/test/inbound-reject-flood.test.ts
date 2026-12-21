import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, superDb } from './helpers';

/** Migration 9750 (L-8, renumbered from 9141): after 2000 rejected rows a day the rest is counted in one aggregate row instead of being dropped silently. */
let db: PgClient;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

describe('inbound_reject flood guard', () => {
  it('keeps 2000 rows, then counts the rest in one aggregate row with the last address and reason', async () => {
    await db.query('BEGIN');
    try {
    const reg = (await db.query(`SELECT register_key FROM register_definitions LIMIT 1`)).rows[0].register_key as string;
    const code = `flood_${Date.now()}`;
    const src = (await db.query(
      `INSERT INTO inbound_sources (id, code, label, register_key) VALUES (gen_random_uuid(), $1, 'flood', $2) RETURNING id`, [code, reg])).rows[0].id as string;
    await db.query(
      `INSERT INTO inbound_requests (source_id, ip, status, reason) SELECT $1::uuid, '198.51.100.1', 'rejected', 'bad_nonce' FROM generate_series(1, 2000)`, [src]);
    // 9421: the door needs the verified signed job context, a plain app.job_name setting does not pass
    await beginAs(db, null, { via: 'job', jobName: 'inbound_receive' });
    await db.query(`SELECT inbound_reject($1::uuid, 'ik_0123456789abcdef', '203.0.113.9', 'replay')`, [src]);
    await db.query(`SELECT inbound_reject($1::uuid, 'ik_0123456789abcdef', '203.0.113.10', 'rate_limited')`, [src]);
    const rows = (await db.query(`SELECT count(*)::int AS n FROM inbound_requests WHERE source_id = $1 AND reason <> 'flood_aggregate'`, [src])).rows[0].n;
    expect(rows).toBe(2000);
    const agg = (await db.query(`SELECT reason, status, mapped FROM inbound_requests WHERE source_id = $1 AND reason = 'flood_aggregate'`, [src])).rows;
    expect(agg).toHaveLength(1);
    expect(agg[0].status).toBe('rejected');
    expect(agg[0].mapped).toMatchObject({ count: 2, last_ip: '203.0.113.10', last_reason: 'rate_limited' });
    } finally {
      await db.query('ROLLBACK');
    }
  });
});
