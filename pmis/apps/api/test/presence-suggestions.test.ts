import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeAdmin, makeUser, superDb } from './helpers';

/**
 * Contract 0.15.10461 (migration 10461, C4-5): presence on the five record kinds + suggestions mode on a locked record.
 * The positive suggest path needs a locked record: when record_locks (L4-1) exists the test locks through it; until then the
 * create path is exercised as the locked-only refusal plus a direct-insert decide path, which proves the apply logic.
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

describe('presence on record kinds (10461)', () => {
  it('a site heartbeat needs presence enabled, then the editor is visible with the field they edit', async () => {
    await db.query('BEGIN');
    await as(adminId);
    const SITE = '11111111-2222-3333-4444-555555555555';
    await expect(db.query(`SELECT edit_presence_ping('site', $1::uuid)`, [SITE])).rejects.toBeTruthy();
    const before = (await db.query(`SELECT record_presence_settings_json() AS j`)).rows[0].j as { version: number };
    await db.query(`SELECT admin_save_record_presence_settings(true, 60, 'enable presence for the test', $1::int)`, [before.version]);
    await db.query(`SELECT edit_presence_ping_field('site', $1::uuid, 'status')`, [SITE]);
    const list = (await db.query(`SELECT edit_presence_list('site', $1::uuid) AS j`, [SITE])).rows[0].j as { editing_field: string }[];
    expect(list).toHaveLength(0); // the list shows others, never the caller
    await as(userId);
    const seen = (await db.query(`SELECT edit_presence_list('site', $1::uuid) AS j`, [SITE])).rows[0].j as { editing_field: string }[];
    expect(seen).toHaveLength(1);
    expect(seen[0].editing_field).toBe('status');
    const state = (await db.query(`SELECT edit_presence_state('site', $1::uuid) AS j`, [SITE])).rows[0].j as { locked: boolean };
    expect(state.locked).toBe(false);
    await db.query('ROLLBACK');
  });
});

describe('suggestions on a locked record (10461)', () => {
  it('a suggestion needs a locked record; a decided suggestion cannot be decided again', async () => {
    await db.query('BEGIN');
    const site = (await db.query(`SELECT id FROM sites LIMIT 1`)).rows[0] as { id: string } | undefined;
    if (!site) { await db.query('ROLLBACK'); return; }
    await as(userId);
    await expect(db.query(`SELECT suggestion_create('site', $1::uuid, 'status', '"done"'::jsonb, 'suggest done')`, [site.id])).rejects.toBeTruthy();
    // Direct insert (the locked-only rule lives in suggestion_create, not in the table): the decide path is testable on its own.
    await as(adminId);
    const hasLocks = (await db.query(`SELECT to_regclass('public.record_locks') IS NOT NULL AS has`)).rows[0].has as boolean;
    if (hasLocks) {
      await db.query(`INSERT INTO public.record_locks (target_kind, target_id, reason, locked_by) VALUES ('site', $1::uuid, 'frozen for audit', $2::uuid)`, [site.id, adminId]);
      await as(userId);
      const created = (await db.query(`SELECT suggestion_create('site', $1::uuid, 'status', '"done"'::jsonb, 'suggest done') AS j`, [site.id])).rows[0].j as { id: string; status: string };
      expect(created.status).toBe('pending');
      await as(adminId);
      const decided = (await db.query(`SELECT suggestion_decide($1::uuid, false, 'not yet') AS j`, [created.id])).rows[0].j as { status: string };
      expect(decided.status).toBe('rejected');
      await expect(db.query(`SELECT suggestion_decide($1::uuid, false, 'again')`, [created.id])).rejects.toBeTruthy();
    } else {
      const col = (await db.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sites' AND udt_name IN ('text', 'varchar') ORDER BY ordinal_position LIMIT 1`)).rows[0]?.column_name as string | undefined;
      if (col) {
        const ins = (await db.query(`INSERT INTO public.record_suggestions (target_kind, target_id, field_code, proposed_value, reason, suggested_by) VALUES ('site', $1::uuid, $2::text, '"probe"'::jsonb, 'probe reason', $3::uuid) RETURNING id`, [site.id, col, userId])).rows[0].id as string;
        await expect(db.query(`SELECT suggestion_decide($1::uuid, true, 'bad field')`, [ins])).rejects.toBeTruthy(); // unlocked: void, not decidable
        expect((await db.query(`SELECT status FROM public.record_suggestions WHERE id = $1`, [ins])).rows[0].status).toBe('void');
      }
    }
    await db.query('ROLLBACK');
  });
});
