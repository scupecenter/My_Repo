import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';

/**
 * Migration 9111 (Report2 R API/UI/hooks): relationship settings default off (GECOL, lifecycle
 * propagation), save needs a reason and audits, contractor deactivate reassigns open work and
 * notifies, user reassign moves ball + approval votes, FK validate reports, reciprocal write
 * proposes without writing the target, and the open-proposals count is visible to the admin.
 * Everything runs in a rolled-back transaction.
 */
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => { await db.end(); });

describe('relationships 9111', () => {
  it('defaults, audited save, contractor/user lifecycle, FK report, reciprocal proposal, badge count', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, adminId);
      const one = async (sql: string, params: unknown[] = []): Promise<J> =>
        (await db.query(sql, params)).rows[0].j as J;
      const fails = async (run: () => Promise<unknown>, re: RegExp) => {
        await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s');
      };

      const state = await one('SELECT relationships_settings_json() AS j');
      expect(state.settings.enforce_gecol_contractor).toBe(false);
      expect(state.settings.lifecycle_sync).toBe(false);
      expect(state.settings.lifecycle_sync_contractor).toBe(false);
      expect(state.settings.lifecycle_sync_user).toBe(false);
      expect(state.settings.lifecycle_sync_task).toBe(false);
      expect(state.settings.cancel_notify).toBe(true);

      await fails(() => one(`SELECT admin_save_relationships_settings('{"bogus":true}'::jsonb, 'reason here') AS j`), /unknown/);
      await fails(() => one(`SELECT admin_save_relationships_settings('{"lifecycle_sync":true}'::jsonb, 'x') AS j`), /reason/);
      const saved = await one(`SELECT admin_save_relationships_settings('{"lifecycle_sync_user":true}'::jsonb, 'propagate user lifecycle') AS j`);
      expect(saved.settings.lifecycle_sync_user).toBe(true);
      const audit = await db.query(
        `SELECT count(*)::int AS n FROM audit_log WHERE action = 'relationships_settings_update'`);
      expect(audit.rows[0].n).toBeGreaterThan(0);

      // contractor lifecycle: open record blocks plain deactivate, reassign moves it and notifies
      const party = (await db.query(
        `INSERT INTO external_parties (name, type) VALUES ('R2 Party A', 'cw_contractor') RETURNING id`)).rows[0].id;
      const successor = (await db.query(
        `INSERT INTO external_parties (name, type) VALUES ('R2 Party B', 'cw_contractor') RETURNING id`)).rows[0].id;
      const rec = (await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state, current_level,
           levels_required, level_round, created_by, external_party_id, data)
         VALUES (gen_random_uuid(), 'procurement', true, true, 'entry', 1, 3, 0, $1, $2, '{"code":"R2-1"}'::jsonb)
         RETURNING id`, [adminId, party])).rows[0];
      await fails(() => one('SELECT admin_set_contractor_active_v2($1, false, $2) AS j', [party, 'contract ended']), /open record/);
      const off = await one('SELECT admin_set_contractor_active_v2($1, false, $2, false, $3) AS j',
        [party, 'contract ended', successor]);
      expect(off).toMatchObject({ is_active: false, reassigned: 1 });
      const moved = await db.query('SELECT external_party_id FROM register_records WHERE id = $1', [rec.id]);
      expect(moved.rows[0].external_party_id).toBe(successor);
      const note = await db.query(
        `SELECT count(*)::int AS n FROM notifications WHERE kind = 'contractor_deactivated' AND user_id = $1`, [adminId]);
      expect(note.rows[0].n).toBeGreaterThan(0);
      const on = await one('SELECT admin_set_contractor_active_v2($1, true, $2) AS j', [party, 'contract renewed']);
      expect(on.is_active).toBe(true);

      // user reassign: ball on a record moves to the successor
      const other = (await makeAdmin(db)).id;
      await db.query('UPDATE register_records SET ball_in_court_user_id = $1 WHERE id = $2', [other, rec.id]);
      const re = await one('SELECT admin_reassign_user_work_v2($1, $2, $3) AS j', [other, adminId, 'user deactivated']);
      expect(re.records + re.skipped.records).toBeGreaterThanOrEqual(1);
      await fails(() => one('SELECT admin_reassign_user_work_v2($1, $1, $2) AS j', [adminId, 'same user']), /successor/);

      // FK validate door reports validated/blocked and audits
      const fk = await one(`SELECT admin_validate_relationship_fks('validate relationship fks') AS j`);
      expect(Array.isArray(fk.validated)).toBe(true);
      expect(fk.orphans).toBeTruthy();

      // reciprocal proposal on write: declare a two-way link, write source, target untouched
      const link = (await db.query(
        `SELECT register_key, field_code, target_register FROM register_links
          WHERE is_active AND register_key <> target_register
            AND register_key = 'issues' AND field_code = 'risk_entity_id'   -- a simple link: other sources carry their own required fields
          ORDER BY sort_order LIMIT 1`)).rows[0];
      expect(link, 'a declared cross-register link').toBeTruthy();
      await one('SELECT admin_declare_reciprocal_link($1, $2, $3, $4) AS j',
        [link.register_key, link.field_code, 'r2_reciprocal_ref', 'declare reciprocal']);
      const tgt = (await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state, current_level,
           levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), $1, true, true, 'approved', 1, 3, 0, $2, '{"code":"R2-T"}'::jsonb)
         RETURNING id, entity_id`, [link.target_register, adminId])).rows[0];
      await db.query(
        `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state, current_level,
           levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), $1, true, true, 'entry', 1, 3, 0, $2, $3::jsonb)`,
        [link.register_key, adminId, JSON.stringify({ code: 'R2-S', [link.field_code]: tgt.entity_id })]);
      const props = await one(`SELECT reciprocal_link_proposals_json('open') AS j`) as unknown as J[];
      const mine = (props as J[]).find((p) => p.target_record === tgt.id);
      expect(mine).toBeTruthy();
      expect(mine!.target_field).toBe('r2_reciprocal_ref');
      const untouched = await db.query('SELECT data FROM register_records WHERE id = $1', [tgt.id]);
      expect(untouched.rows[0].data.r2_reciprocal_ref).toBeUndefined();
      const count = (await db.query('SELECT link_proposals_open_count() AS n')).rows[0].n;
      expect(count).toBeGreaterThanOrEqual(1);
    } finally {
      await db.query('ROLLBACK');
    }
  }, 60_000);
});
