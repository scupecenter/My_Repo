import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { Actor, makeSite, plainAdmin } from './wf-helpers';

/** G5 (migration 8040): the first on-approval chain rule, seeded OFF by default (Report2 Opp3), seeded by the migration (issues -> risks).
 *  The seed applies after #2694 (migration 4116) merges. On a branch without 4116 the chain tables are absent
 *  and the tests return early (vacuous pass); after #2694 merges (rebase), they must exercise the seeded
 *  rule for real. The seeded rule is never deleted here: it is the migration's row, not a test row. */
const REGION = 7;
const PREFIX = `cs${randomBytes(3).toString('hex')}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let adminId: string;
let hasChainTables = false;
beforeAll(async () => {
  app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db);
  adminId = admin.user.id;
  const r = await db.query(`SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('register_chain_rules', 'register_chain_log')`);
  hasChainTables = r.rows[0].n === 2;
});
afterAll(async () => { await db.end(); });

describe('seeded on-approval chain rule (8040)', () => {
  it('is seeded OFF with the documented prefill', async () => {
    if (!hasChainTables) return;
    const r = await db.query(`SELECT register_key, target_register, record_type, prefill, is_active FROM register_chain_rules WHERE register_key = 'issues' AND target_register = 'risks'`);
    expect(r.rows.length).toBe(1);
    expect(r.rows[0].is_active).toBe(false);
    expect(r.rows[0].prefill).toEqual({ risk_statement: 'root_cause', mitigation_action: 'corrective_action' });
  });

  it('opens nothing while OFF, then one prefilled risks draft once enabled, audited and idempotent', async () => {
    if (!hasChainTables) return;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}C`.toUpperCase() });
    const issue = await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'issues', NULL, $1, $2, false, true, 'entry', 1, 3, 0, $3, $4::jsonb) RETURNING id, entity_id`,
      [site.id, REGION, adminId, JSON.stringify({ pending_issue: `${PREFIX} seed source`, root_cause: `${PREFIX} seed cause`, corrective_action: `${PREFIX} seed fix` })]);
    await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [issue.rows[0].id]);
    const whileOff = await db.query(`SELECT count(*)::int AS n FROM register_chain_log WHERE register_key = 'issues' AND target_register = 'risks' AND source_entity_id = $1`, [issue.rows[0].entity_id]);
    expect(whileOff.rows[0].n).toBe(0);
    await db.query(`UPDATE register_chain_rules SET is_active = true WHERE register_key = 'issues' AND target_register = 'risks'`);
    await db.query(`UPDATE register_records SET state = 'review' WHERE id = $1`, [issue.rows[0].id]);
    await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [issue.rows[0].id]);
    const drafts = await db.query(
      `SELECT r.state, r.data FROM register_records r JOIN register_chain_log g ON g.target_record_id = r.id
        WHERE g.register_key = 'issues' AND g.target_register = 'risks' AND g.source_entity_id = $1`, [issue.rows[0].entity_id]);
    expect(drafts.rows.length).toBe(1);
    expect(drafts.rows[0].state).toBe('entry');
    expect(drafts.rows[0].data.risk_statement).toBe(`${PREFIX} seed cause`);
    expect(drafts.rows[0].data.mitigation_action).toBe(`${PREFIX} seed fix`);
    // a second approval event of the same source opens no second draft
    await db.query(`UPDATE register_records SET state = 'review' WHERE id = $1`, [issue.rows[0].id]);
    await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [issue.rows[0].id]);
    const again = await db.query(`SELECT count(*)::int AS n FROM register_chain_log WHERE register_key = 'issues' AND target_register = 'risks' AND source_entity_id = $1`, [issue.rows[0].entity_id]);
    expect(again.rows[0].n).toBe(1);
    await db.query('ROLLBACK');
  });
});
