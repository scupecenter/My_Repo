import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeUser, superDb } from './helpers';
import { addAssignment, makeSite, newRole, taskDef, type Site } from './wf-helpers';

// 9518: the scheduled-producer doors refuse a session without their signed job context; run the call as that job, then clear it.
const jobQuery = async (job: string, sql: string, params?: unknown[]) => {
  await db.query(`SELECT set_config('app.job_name', $1, false)`, [job]);
  try {
    return await db.query(sql, params);
  } finally {
    await db.query(`SELECT set_config('app.job_name', '', false)`);
  }
};


/**
 * Migration 0714 (data-entry item 12): daily_digest_notify(), the daily digest of what changed for me (IN-APP ONLY, plan
 * docs/plans/2026-11-28-daily-digest.md). One notification per person per day for every active user with something new in
 * the last 24 hours or with the ball in their court; it changes nothing else. The digest kinds themselves are excluded,
 * deleted and break-glass users never get one, and a repeat run of the same day writes nothing twice. The kind
 * daily_digest joins mail_kind_catalogue() (still not mailed until an admin lists it in mail.notification_kinds).
 */
const REGION = 7;
const PREFIX = `DDG${randomBytes(3).toString('hex').toUpperCase()}`;
const DAY = '2031-03-04';
let db: PgClient;

beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

async function ballInCourt(s: Site, code: string, userId: string): Promise<void> {
  const td = await taskDef(db, code);
  await db.query(
    `INSERT INTO task_instances (site_id, region_id, task_def_id, state, current_level, levels_required, level_round, updated_at, ball_in_court_user_id)
     VALUES ($1, $2, $3, 'in_approval', 3, 3, 1, now(), $4)`,
    [s.id, s.region, td.id, userId],
  );
}

const note = (u: string, kind: string) =>
  db.query(`INSERT INTO notifications (user_id, channel, kind, title, body, link) VALUES ($1, 'in_app', $2, 't', 'b', '/x')`, [u, kind]);

const digest = async (u: string): Promise<{ title: string; body: string; link: string; channel: string }[]> =>
  (await db.query(`SELECT title, body, link, channel::text AS channel FROM notifications WHERE kind = 'daily_digest' AND user_id = $1`, [u])).rows;

describe('daily_digest_notify (item 12)', () => {
  it('writes one in-app digest per active person with new activity or the ball in their court; idempotent per day', async () => {
    const roleId = await newRole(db);
    const site = await makeSite(db, REGION, { prefix: PREFIX });
    const busy = await makeUser(db, { status: 'active' });
    const quiet = await makeUser(db, { status: 'active' });
    const deleted = await makeUser(db, { status: 'active' });
    const breakGlass = await makeUser(db, { status: 'active' });
    await addAssignment(db, busy.id, { roleId, regions: [REGION], modules: ['sites'] });
    await note(busy.id, 'mention');
    await note(busy.id, 'mention');
    await note(busy.id, 'task_assigned');
    await note(busy.id, 'approval_due');
    await note(busy.id, 'followed_change');
    await note(busy.id, 'weekly_digest'); // digest kinds are excluded from the counts
    await ballInCourt(site, 'D6', busy.id);
    await note(deleted.id, 'mention');
    await note(breakGlass.id, 'mention');
    await db.query("UPDATE users SET deleted_at = now(), status = 'disabled' WHERE id = $1", [deleted.id]);
    await db.query('UPDATE users SET is_break_glass = true WHERE id = $1', [breakGlass.id]);

    const n = (await jobQuery('daily_digest', 'SELECT daily_digest_notify($1::date) AS n', [DAY])).rows[0].n as number;
    expect(n).toBeGreaterThanOrEqual(1);
    const mine = await digest(busy.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: `Daily digest for ${DAY}`, link: '/notifications', channel: 'in_app' });
    expect(mine[0]!.body).toContain('5 new since the last digest: 2 mention(s), 1 assignment(s), 1 approval notice(s), 1 other.');
    expect(mine[0]!.body).toContain('1 item(s) have the ball in your court right now.');
    for (const u of [quiet, deleted, breakGlass]) expect(await digest(u.id)).toEqual([]);

    // safe to repeat: one per person per day
    // The count is database-wide and the test files share one database, so a person another file just created can get a first digest on the repeat: assert on this test's own people.
    await jobQuery('daily_digest', 'SELECT daily_digest_notify($1::date) AS n', [DAY]);
    expect(await digest(busy.id)).toHaveLength(1);
    for (const u of [quiet, deleted, breakGlass]) expect(await digest(u.id)).toEqual([]);
  });

  it('adds daily_digest to the mail kind catalogue', async () => {
    const r = await db.query(`SELECT count(*)::int AS n FROM jsonb_array_elements(mail_kind_catalogue()) el WHERE el ->> 'kind' = 'daily_digest'`);
    expect(r.rows[0].n).toBe(1);
  });
});
