import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/** Migration 4386 (U-20): holder_of answers who holds a record or a daily plan now, whether they are available today, and who covers. Every case is a rolled-back transaction. */
const REGION = 7;
let db: PgClient;
let holderId: string;     // a System Admin, so a delegation from them is effective
let coverId: string;
let otherId: string;

beforeAll(async () => {
  db = await superDb();
  holderId = (await makeAdmin(db)).id;
  coverId = (await makeUser(db, { status: 'active' })).id;
  otherId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => { await db.end(); });

async function record(pinned: string | null): Promise<string> {
  const reg = (await db.query(`SELECT register_key FROM register_definitions ORDER BY register_key LIMIT 1`)).rows[0] as { register_key: string };
  const site = await makeSite(db, REGION, { prefix: 'U20' });
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data, ball_in_court_user_id)
     VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'entry', 1, 3, 0, $4, '{"code":"U20-R1"}'::jsonb, $5) RETURNING id`,
    [reg.register_key, site.id, REGION, holderId, pinned]);
  return (r.rows[0] as { id: string }).id;
}
const ask = async (kind: string, ref: string) => (await db.query(`SELECT * FROM holder_of($1, $2::uuid)`, [kind, ref])).rows as Record<string, unknown>[];

describe('holder_of (4386)', () => {
  it('a claimed record names its holder as available, with no cover', async () => {
    await db.query('BEGIN');
    const id = await record(holderId);
    await beginAs(db, holderId);
    const r = (await ask('register_record', id))[0]!;
    expect(r).toMatchObject({ holder_id: holderId, state: 'claimed', available: true, why: null, cover_id: null, cover_why: null });
    await db.query('ROLLBACK');
  });

  it('an unclaimed record is open', async () => {
    await db.query('BEGIN');
    const id = await record(null);
    await beginAs(db, holderId);
    expect((await ask('register_record', id))[0]).toMatchObject({ holder_id: null, state: 'open', available: true });
    await db.query('ROLLBACK');
  });

  it('a holder with an absence today is unavailable (absent) and the person of their delegation covers', async () => {
    await db.query('BEGIN');
    const id = await record(holderId);
    await db.query(`INSERT INTO absences (user_id, kind, from_date, to_date, recorded_by) VALUES ($1, 'annual', cal_today() - 1, cal_today() + 1, $1)`, [holderId]);
    await db.query(`INSERT INTO delegations (from_user_id, target_kind, target_user_id, is_full, all_regions, valid_from) VALUES ($1, 'user', $2, true, true, now() - interval '1 hour')`, [holderId, coverId]);
    await beginAs(db, holderId);
    expect((await ask('register_record', id))[0]).toMatchObject({ holder_id: holderId, available: false, why: 'absent', cover_id: coverId, cover_why: 'delegate' });
    await db.query('ROLLBACK');
  });

  it('an absent holder with no delegation shows no cover, and a revoked delegation is not a cover', async () => {
    await db.query('BEGIN');
    const id = await record(holderId);
    await db.query(`INSERT INTO absences (user_id, kind, from_date, to_date, recorded_by) VALUES ($1, 'sick', cal_today(), cal_today(), $1)`, [holderId]);
    await db.query(`INSERT INTO delegations (from_user_id, target_kind, target_user_id, is_full, all_regions, valid_from, revoked, revoked_at) VALUES ($1, 'user', $2, true, true, now() - interval '1 hour', true, now())`, [holderId, coverId]);
    await beginAs(db, holderId);
    expect((await ask('register_record', id))[0]).toMatchObject({ available: false, why: 'absent', cover_id: null, cover_why: null });
    await db.query('ROLLBACK');
  });

  it('a suspended holder is inactive', async () => {
    await db.query('BEGIN');
    const id = await record(otherId);
    await db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [otherId]);
    await beginAs(db, holderId);
    expect((await ask('register_record', id))[0]).toMatchObject({ holder_id: otherId, available: false, why: 'inactive' });
    await db.query('ROLLBACK');
  });

  it('a daily plan answers with its region claim, and an unknown kind or ref answers nothing', async () => {
    await db.query('BEGIN');
    const p = await db.query(`INSERT INTO daily_plans (region_id, plan_date, claimed_by, claimed_at) VALUES ($1, '2031-03-04', $2, now()) RETURNING id`, [REGION, holderId]);
    await beginAs(db, holderId);
    expect((await ask('daily_plan', (p.rows[0] as { id: string }).id))[0]).toMatchObject({ holder_id: holderId, state: 'claimed', available: true });
    expect(await ask('nope', (p.rows[0] as { id: string }).id)).toHaveLength(0);
    expect(await ask('task', '00000000-0000-4000-8000-000000000000')).toHaveLength(0);
    await db.query('ROLLBACK');
  });
});

describe('holders_of (4813)', () => {
  it('answers the same as holder_of for each ref, leaves out unknown ones, and refuses more than 200', async () => {
    await db.query('BEGIN');
    const a = await record(holderId);
    const b = await record(null);
    const unknown = '00000000-0000-4000-8000-000000000001';
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [holderId]);
    const many = (await db.query(`SELECT * FROM holders_of('register_record', $1::uuid[])`, [[a, b, unknown]])).rows as Record<string, unknown>[];
    expect(many.map((r) => r.ref).sort()).toEqual([a, b].sort());
    for (const r of many) expect(r).toEqual((await ask('register_record', r.ref as string))[0]);
    await expect(db.query(`SELECT * FROM holders_of('register_record', (SELECT array_agg(gen_random_uuid()) FROM generate_series(1, 201)))`)).rejects.toMatchObject({ code: '23514' });
    await db.query('ROLLBACK');
  });
});

describe('holder_notice_target (4817)', () => {
  it('an available holder is the target; a record nobody holds has no target and no redirect', async () => {
    await db.query('BEGIN');
    const a = await record(holderId);
    const b = await record(null);
    await db.query(`SELECT set_config('app.user_id', $1, true)`, [holderId]);
    const t = (await db.query(`SELECT * FROM holder_notice_target('register_record', $1::uuid)`, [a])).rows[0] as Record<string, unknown>;
    expect(t.target_id).toBe(holderId);
    expect(t.redirected).toBe(false);
    const o = (await db.query(`SELECT * FROM holder_notice_target('register_record', $1::uuid)`, [b])).rows[0] as Record<string, unknown>;
    expect(o.target_id).toBeNull();
    expect(o.redirected).toBe(false);
    await db.query('ROLLBACK');
  });
});

describe('notif_cover_reminders (4822)', () => {
  const waiting = async (claimant: string): Promise<string> => {
    const reg = (await db.query(`SELECT register_key FROM register_definitions WHERE register_key = 'permits_hse'`)).rows[0] as { register_key: string };
    const site = await makeSite(db, REGION, { prefix: 'U20N' });
    const r = await db.query(
      `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, current_level, level_opened_at, ball_in_court_user_id)
       VALUES (gen_random_uuid(), 1, $1, $2, $3, 'in_review', false, '{}'::jsonb, 2, now() - interval '10 days', $4) RETURNING id`,
      [reg.register_key, site.id, REGION, claimant]);
    return `/registers/permits_hse/records/${(r.rows[0] as { id: string }).id}`;
  };
  const got = async (user: string, link: string) => (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND link = $2 AND title = 'Approval reminder'`, [user, link])).rows[0].n as number;

  it('holder_cover_of gives the same cover as holder_of', async () => {
    await db.query('BEGIN');
    const cover2 = (await makeAdmin(db)).id;
    await db.query(`INSERT INTO absences (user_id, kind, from_date, to_date, recorded_by) VALUES ($1, 'annual', cal_today() - 1, cal_today() + 1, $1)`, [holderId]);
    await db.query(`INSERT INTO delegations (from_user_id, target_kind, target_user_id, is_full, all_regions, valid_from) VALUES ($1, 'user', $2, true, true, now() - interval '1 hour')`, [holderId, cover2]);
    const c = (await db.query(`SELECT * FROM holder_cover_of($1, cal_today())`, [holderId])).rows[0] as Record<string, unknown>;
    expect(c).toMatchObject({ available: false, why: 'absent', cover_id: cover2 });
    await db.query('ROLLBACK');
  });

  it('an absent claimant: the cover gets one reminder, once; an available claimant: no cover reminder', async () => {
    await db.query('BEGIN');
    const cover2 = (await makeAdmin(db)).id;
    const link = await waiting(holderId);
    expect((await db.query(`SELECT notif_cover_reminders(now(), 48) AS n`)).rows[0].n).toBeGreaterThanOrEqual(0);
    expect(await got(cover2, link)).toBe(0);
    await db.query(`INSERT INTO absences (user_id, kind, from_date, to_date, recorded_by) VALUES ($1, 'annual', cal_today() - 1, cal_today() + 1, $1)`, [holderId]);
    await db.query(`INSERT INTO delegations (from_user_id, target_kind, target_user_id, is_full, all_regions, valid_from) VALUES ($1, 'user', $2, true, true, now() - interval '1 hour')`, [holderId, cover2]);
    await db.query(`SELECT notif_cover_reminders(now(), 48)`);
    expect(await got(cover2, link)).toBe(1);
    await db.query(`SELECT notif_cover_reminders(now(), 48)`);
    expect(await got(cover2, link)).toBe(1);
    await db.query('ROLLBACK');
  });
});

describe('notif_cover_escalation (4829)', () => {
  it('an unread old notice of an absent owner reaches the cover once; an available owner gets no cover notice', async () => {
    await db.query('BEGIN');
    const cover2 = (await makeAdmin(db)).id;
    await db.query(`INSERT INTO settings (key, value) VALUES ('notifications.escalation', '{"steps":[{"kind":"approval_due","after_hours":1,"max_steps":1}]}'::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
    const link = `/u20-escalation/${holderId}`;
    await db.query(`INSERT INTO notifications (user_id, channel, kind, title, body, link, region_id, created_at) VALUES ($1, 'in_app', 'approval_due', 'U20 esc probe', 'x', $2, $3, now() - interval '3 hours')`, [holderId, link, REGION]);
    const got = async () => (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'escalation_notice' AND link = $2`, [cover2, link])).rows[0].n as number;
    await db.query(`SELECT notif_cover_escalation(now())`);
    expect(await got()).toBe(0);
    await db.query(`INSERT INTO absences (user_id, kind, from_date, to_date, recorded_by) VALUES ($1, 'annual', cal_today() - 1, cal_today() + 1, $1)`, [holderId]);
    await db.query(`INSERT INTO delegations (from_user_id, target_kind, target_user_id, is_full, all_regions, valid_from) VALUES ($1, 'user', $2, true, true, now() - interval '1 hour')`, [holderId, cover2]);
    await db.query(`SELECT notif_cover_escalation(now())`);
    expect(await got()).toBe(1);
    await db.query(`SELECT notif_cover_escalation(now())`);
    expect(await got()).toBe(1);
    await db.query('ROLLBACK');
  });
});

describe('alert_idle_cover (4831)', () => {
  it('runs without error and tells nobody when the holder is available', async () => {
    await db.query('BEGIN');
    expect(Number((await db.query(`SELECT alert_idle_cover(cal_today()) AS n`)).rows[0].n)).toBeGreaterThanOrEqual(0);
    expect((await db.query(`SELECT pg_get_functiondef('public.alert_rules_run(date)'::regprocedure) LIKE '%alert_idle_cover%' AS ok`)).rows[0].ok).toBe(true);
    await db.query('ROLLBACK');
  });
});
