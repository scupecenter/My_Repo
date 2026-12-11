import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 10202 (record lock links, م-10, P4-6): record_lock_notify turns a lock or unlock into a followed_change notice
 * for the record's followers and assignee, gated by locks.records.notify_followers (default ON), and ent_lock_set is patched
 * in place to call it. The notify is called directly here: on main the record kinds do not exist in ent_lock_set yet (L4-1).
 * Rolled-back transactions.
 */
let db: PgClient;
let adminId: string;
let userId: string;
beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  userId = (await makeUser(db, { status: 'active' })).id;
});
afterAll(async () => { await db.end(); });

const as = async (id: string) => { await db.query('SET LOCAL ROLE sham_app'); await db.query(`SELECT set_config('app.user_id', $1, true)`, [id]); };
const notified = async (user: string, link: string) =>
  (await db.query(`SELECT count(*)::int AS n FROM public.notifications WHERE kind = 'followed_change' AND user_id = $1 AND link = $2`, [user, link])).rows[0].n as number;

describe('record_lock_notify (10202)', () => {
  it('notifies a site follower on lock and unlock, never the actor, and nothing for a warehouse kind or a company', async () => {
    await db.query('BEGIN');
    const site = await makeSite(db, 7, { prefix: 'L43' });
    await db.query(`INSERT INTO public.watches (user_id, entity_type, entity_id, site_id) VALUES ($1, 'site', $2, $2) ON CONFLICT DO NOTHING`, [userId, site.id]);
    await db.query(`INSERT INTO public.watches (user_id, entity_type, entity_id, site_id) VALUES ($1, 'site', $2, $2) ON CONFLICT DO NOTHING`, [adminId, site.id]);
    await as(adminId);
    const link = `/sites/${site.id}`;
    expect((await db.query(`SELECT record_lock_notify('site', $1::uuid, true, 'audit freeze') AS n`, [site.id])).rows[0].n).toBe(1);
    expect(await notified(userId, link)).toBe(1);
    expect(await notified(adminId, link)).toBe(0);
    expect((await db.query(`SELECT record_lock_notify('site', $1::uuid, false, 'audit done') AS n`, [site.id])).rows[0].n).toBe(1);
    expect(await notified(userId, link)).toBe(2);
    expect((await db.query(`SELECT record_lock_notify('wh_item', gen_random_uuid(), true, 'x') AS n`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT record_lock_notify('company', gen_random_uuid(), true, 'x') AS n`)).rows[0].n).toBe(0);
    await db.query('ROLLBACK');
  });

  it('notifies a task through its site followers, with the task link', async () => {
    await db.query('BEGIN');
    const task = (await db.query(`SELECT id, site_id FROM public.task_instances LIMIT 1`)).rows[0] as { id: string; site_id: string } | undefined;
    if (task) {
      await db.query(`INSERT INTO public.watches (user_id, entity_type, entity_id, site_id) VALUES ($1, 'site', $2, $2) ON CONFLICT DO NOTHING`, [userId, task.site_id]);
      await as(adminId);
      const link = `/sites/${task.site_id}?task=${task.id}`;
      expect((await db.query(`SELECT record_lock_notify('task', $1::uuid, true, 'task freeze') AS n`, [task.id])).rows[0].n).toBe(1);
      expect(await notified(userId, link)).toBe(1);
    }
    await db.query('ROLLBACK');
  });

  it('notifies a snag through its people, with the snag link', async () => {
    await db.query('BEGIN');
    const snag = (await db.query(`SELECT id, site_id, found_by, fixed_by, approved_by FROM public.snags WHERE found_by IS NOT NULL OR fixed_by IS NOT NULL OR approved_by IS NOT NULL LIMIT 1`)).rows[0] as { id: string; site_id: string; found_by: string | null; fixed_by: string | null; approved_by: string | null } | undefined;
    if (snag) {
      await as(adminId);
      const link = `/sites/${snag.site_id}?tab=snags&snag=${snag.id}`;
      const people = [snag.found_by, snag.fixed_by, snag.approved_by].filter((x): x is string => !!x && x !== adminId);
      const n = (await db.query(`SELECT record_lock_notify('snag', $1::uuid, true, 'snag freeze') AS n`, [snag.id])).rows[0].n as number;
      expect(n).toBe(new Set(people).size);
      for (const p of new Set(people)) expect(await notified(p, link)).toBe(1);
    }
    await db.query('ROLLBACK');
  });

  it('stays silent when the notify gate is off, and answers nothing for a missing target', async () => {
    await db.query('BEGIN');
    const site = await makeSite(db, 7, { prefix: 'L43' });
    await db.query(`INSERT INTO public.watches (user_id, entity_type, entity_id, site_id) VALUES ($1, 'site', $2, $2) ON CONFLICT DO NOTHING`, [userId, site.id]);
    await db.query(`INSERT INTO public.settings (key, value, description, updated_at) VALUES ('locks.records', '{"notify_followers": false}'::jsonb, 'test gate', now())`);
    await as(adminId);
    expect((await db.query(`SELECT record_lock_notify('site', $1::uuid, true, 'audit freeze') AS n`, [site.id])).rows[0].n).toBe(0);
    expect(await notified(userId, `/sites/${site.id}`)).toBe(0);
    await db.query(`DELETE FROM public.settings WHERE key = 'locks.records'`);
    expect((await db.query(`SELECT record_lock_notify('site', gen_random_uuid(), true, 'x') AS n`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT record_lock_notify('task', gen_random_uuid(), true, 'x') AS n`)).rows[0].n).toBe(0);
    await db.query('ROLLBACK');
  });
});

describe('ent_lock_set patch (10202)', () => {
  it('the patched writer still locks and unlocks a warehouse item, and its definition calls record_lock_notify', async () => {
    await db.query('BEGIN');
    const item = (await db.query(`SELECT id FROM public.warehouse_items LIMIT 1`)).rows[0] as { id: string } | undefined;
    const def = (await db.query(`SELECT pg_get_functiondef('public.ent_lock_set(text,uuid,boolean,text)'::regprocedure) AS d`)).rows[0].d as string;
    expect(def).toContain('record_lock_notify');
    if (item) {
      await as(adminId);
      await db.query(`SELECT ent_lock_set('wh_item', $1::uuid, true, 'patch probe')`, [item.id]);
      expect((await db.query(`SELECT count(*)::int AS n FROM public.entity_locks WHERE target_kind = 'wh_item' AND target_id = $1 AND unlocked_at IS NULL`, [item.id])).rows[0].n).toBe(1);
      await db.query(`SELECT ent_lock_set('wh_item', $1::uuid, false, 'patch probe done')`, [item.id]);
      expect((await db.query(`SELECT count(*)::int AS n FROM public.entity_locks WHERE target_kind = 'wh_item' AND target_id = $1 AND unlocked_at IS NULL`, [item.id])).rows[0].n).toBe(0);
    }
    await db.query('ROLLBACK');
  });
});
