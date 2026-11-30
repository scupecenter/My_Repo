import { randomBytes } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { makeUser, superDb } from './helpers';

let db: Client;
beforeAll(async () => { db = await superDb(); });
afterAll(async () => { await db.end(); });

it('unlimited stays unbound; cap replaces oldest live sessions and audits each replacement', async () => {
  await db.query('BEGIN');
  try {
    const user = await makeUser(db, { status: 'active' });
    await db.query(`UPDATE settings SET value = jsonb_build_object('session.max_concurrent', 0, 'session.bind_device', 0) WHERE key='ops.limits'`);
    const add = async () => (await db.query(`INSERT INTO user_sessions (user_id, token_hash, auth_method, csrf_token, expires_at) VALUES ($1,$2,'local',$3,now()+interval '12 hours') RETURNING id,device_bound`, [user.id, randomBytes(32).toString('hex'), randomBytes(32).toString('hex')])).rows[0];
    const first = await add();
    expect(first.device_bound).toBe(false);
    await db.query(`UPDATE user_sessions SET created_at=now()-interval '2 hours' WHERE id=$1`, [first.id]);
    await add();
    await db.query(`UPDATE settings SET value = jsonb_build_object('session.max_concurrent', 1, 'session.bind_device', 1) WHERE key='ops.limits'`);
    const newest = await add();
    expect(newest.device_bound).toBe(true);
    const open = await db.query(`SELECT id FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [user.id]);
    expect(open.rows.map(r => r.id)).toEqual([newest.id]);
    const ended = await db.query(`SELECT count(*)::int AS n FROM user_sessions WHERE user_id=$1 AND revoke_reason='session_limit_replaced'`, [user.id]);
    expect(ended.rows[0].n).toBe(2);
    const audits = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action='session_limit_replaced' AND after->>'user_id'=$1`, [user.id]);
    expect(audits.rows[0].n).toBe(2);
  } finally { await db.query('ROLLBACK'); }
});
