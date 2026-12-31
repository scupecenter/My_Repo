import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

/** LINK-03: approval queues the open-draft rule; a broken rule never blocks it. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

async function approvedIssue(): Promise<string> {
  const id = (await db.query(
    `INSERT INTO register_records (entity_id, register_key, is_global, is_current, state,
       levels_required, data, created_by)
     VALUES (gen_random_uuid(), 'issues', true, true, 'entry', 1,
       '{"root_cause":"link03","corrective_action":"fix"}'::jsonb, $1) RETURNING id`,
    [admin.user.id])).rows[0].id;
  await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [id]);
  return id;
}

describe('LINK-03 open-draft queue', () => {
  it('approving an issue queues one event; the drain opens one current risk draft', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      await db.query(
        `UPDATE automation_link_rules SET enabled = true
          WHERE register_key = 'issues' AND target_register = 'risks' AND action_kind = 'open_draft'`);
      const src = await approvedIssue();
      const queued = (await db.query(
        `SELECT count(*)::int AS n FROM automation_event_outbox
          WHERE source = 'link_rules' AND event = 'link_rule_approval' AND status = 'pending'`)).rows[0].n;
      expect(queued).toBe(1);
      await db.query('SET LOCAL ROLE sham_app');
      const res = (await db.query(
        `SELECT automation_emit_dispatch('link_rules', 'link_rule_approval',
           jsonb_build_object('source_entity_id',
             (SELECT entity_id FROM register_records WHERE id = $1)), 'link03-test') AS r`,
        [src])).rows[0].r;
      await db.query('RESET ROLE');
      expect(res.errors).toEqual([]);
      expect(res.actions).toBe(1);
      const draft = (await db.query(
        `SELECT is_current, state, levels_required, origin FROM register_records
          WHERE register_key = 'risks' AND origin -> 'link_rule' ->> 'dedupe' LIKE 'link-rule:%'`)).rows;
      expect(draft).toHaveLength(1);
      expect(draft[0].is_current).toBe(true);
      expect(draft[0].state).toBe('entry');
    } finally { await db.query('ROLLBACK'); }
  });

  it('a broken rule leaves the approval intact and one failed run in the log', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      await db.query(
        `INSERT INTO automation_link_rules (register_key, target_register, action_kind, enabled, source)
         VALUES ('issues', 'no_such_register_xyz', 'open_draft', true, 'link03-test')
         ON CONFLICT (register_key, target_register, record_type, action_kind)
         DO UPDATE SET enabled = true`);
      const src = await approvedIssue();
      const state = (await db.query(
        `SELECT state FROM register_records WHERE id = $1`, [src])).rows[0].state;
      expect(state).toBe('approved');
      await db.query('SET LOCAL ROLE sham_app');
      const res = (await db.query(
        `SELECT automation_emit_dispatch('link_rules', 'link_rule_approval',
           jsonb_build_object('source_entity_id',
             (SELECT entity_id FROM register_records WHERE id = $1)), 'link03-broken') AS r`,
        [src])).rows[0].r;
      await db.query('RESET ROLE');
      expect(res.errors.length).toBeGreaterThan(0);
      const skip = (await db.query(
        `SELECT count(*)::int AS n FROM automation_flow_skips WHERE reason = 'link_rule_error'`)).rows[0].n;
      expect(skip).toBeGreaterThan(0);
    } finally { await db.query('ROLLBACK'); }
  });
});
