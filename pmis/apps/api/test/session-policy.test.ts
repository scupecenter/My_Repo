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

it('parallel sign-ins of one user never overrun the cap, and another user is untouched', async () => {
  // Committed rows on separate connections: the advisory lock in session_policy_on_create must serialize the count and the insert.
  const admin = await superDb(true);
  const conns = await Promise.all(Array.from({ length: 8 }, () => superDb(true)));
  const before = (await admin.query(`SELECT value FROM settings WHERE key='ops.limits'`)).rows[0].value;
  try {
    const user = await makeUser(admin, { status: 'active' });
    const other = await makeUser(admin, { status: 'active' });
    await admin.query(`UPDATE settings SET value = coalesce(value, '{}'::jsonb) || jsonb_build_object('session.max_concurrent', 3, 'session.bind_device', 0) WHERE key='ops.limits'`);
    const add = (c: Client, userId: string) => c.query(`INSERT INTO user_sessions (user_id, token_hash, auth_method, csrf_token, expires_at) VALUES ($1,$2,'local',$3,now()+interval '12 hours') RETURNING id`, [userId, randomBytes(32).toString('hex'), randomBytes(32).toString('hex')]);
    await add(admin, other.id);
    await Promise.all(conns.map((c) => add(c, user.id)));
    const live = await admin.query(`SELECT count(*)::int AS n FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [user.id]);
    expect(live.rows[0].n).toBe(3);
    const replaced = await admin.query(`SELECT count(*)::int AS n FROM user_sessions WHERE user_id=$1 AND revoke_reason='session_limit_replaced'`, [user.id]);
    expect(replaced.rows[0].n).toBe(5);
    const audits = await admin.query(`SELECT count(*)::int AS n FROM audit_log WHERE action='session_limit_replaced' AND after->>'user_id'=$1`, [user.id]);
    expect(audits.rows[0].n).toBe(5);
    const untouched = await admin.query(`SELECT count(*)::int AS n FROM user_sessions WHERE user_id=$1 AND revoked_at IS NULL`, [other.id]);
    expect(untouched.rows[0].n).toBe(1);
  } finally {
    await admin.query(`UPDATE settings SET value = $1::jsonb WHERE key='ops.limits'`, [JSON.stringify(before)]);
    await Promise.all(conns.map((c) => c.end()));
    await admin.end();
  }
});

it('IP binding stamps the mode and address at sign-in only while the setting is on (ARCH46-31)', async () => {
  await db.query('BEGIN');
  try {
    const user = await makeUser(db, { status: 'active' });
    const add = async (ip: string | null) => (await db.query(
      `INSERT INTO user_sessions (user_id, token_hash, auth_method, csrf_token, expires_at, ip) VALUES ($1,$2,'local',$3,now()+interval '12 hours',$4::inet) RETURNING ip_bound_mode, bound_ip::text AS bound_ip`,
      [user.id, randomBytes(32).toString('hex'), randomBytes(32).toString('hex'), ip])).rows[0];
    await db.query(`UPDATE settings SET value = jsonb_build_object('session.bind_ip', 0) WHERE key='ops.limits'`);
    expect(await add('203.0.113.7')).toMatchObject({ ip_bound_mode: 0, bound_ip: null });
    await db.query(`UPDATE settings SET value = jsonb_build_object('session.bind_ip', 1) WHERE key='ops.limits'`);
    expect(await add('203.0.113.7')).toMatchObject({ ip_bound_mode: 1, bound_ip: '203.0.113.7' });
    expect(await add(null)).toMatchObject({ ip_bound_mode: 0, bound_ip: null }); // nothing to bind to
    await db.query(`UPDATE settings SET value = jsonb_build_object('session.bind_ip', 2) WHERE key='ops.limits'`);
    expect(await add('2001:db8::5')).toMatchObject({ ip_bound_mode: 2, bound_ip: '2001:db8::5' });
  } finally { await db.query('ROLLBACK'); }
});
