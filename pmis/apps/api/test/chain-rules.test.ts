import { randomBytes } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { Actor, makeSite, plainAdmin } from './wf-helpers';

/** REG-PROP-8 (migration 4116): on-approval chain rules in Settings. Shipped empty and inactive; the test rule is removed at the end. */
type J = Record<string, any>;
const REGION = 7;
const PREFIX = `cr${randomBytes(3).toString('hex')}`;
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;
let adminId: string;
beforeAll(async () => {
  app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db);
  adminId = admin.user.id;
});
afterAll(async () => {
  await db.query(`DELETE FROM register_chain_rules WHERE register_key = 'issues' AND target_register = 'risks'`);
  await db.end();
});

const read = async () => (await admin.api.call('get', '/settings/chain-rules')).body as J;

describe('on-approval chain rules (4116)', () => {
  it('is seeded empty, lists the registers with their fields, and defaults a new rule to inactive', async () => {
    const r = await read();
    expect(typeof r.version).toBe('number');
    expect((r.registers as J[]).length).toBeGreaterThan(0);
    const put = await admin.api.call('put', '/settings/chain-rules', {
      reason: 'Test chain 4116',
      rows: [{ register_key: 'issues', target_register: 'risks', prefill: { risk_id: 'issue_no', risk_statement: 'root_cause' } }],
    });
    expect(put.status).toBe(200);
    const row = (put.body.rows as J[]).find((x) => x.register_key === 'issues' && x.target_register === 'risks');
    expect(row?.is_active).toBe(false);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'register_chain_rules_update'`)).rows[0].n).toBeGreaterThan(0);
  });

  it('an active rule opens one prefilled draft on approval, audited and idempotent', async () => {
    await db.query(`UPDATE register_chain_rules SET is_active = true WHERE register_key = 'issues' AND target_register = 'risks'`);
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}C`.toUpperCase() });
    const issue = await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'issues', NULL, $1, $2, false, true, 'entry', 1, 3, 0, $3, $4::jsonb) RETURNING id, entity_id`,
      [site.id, REGION, adminId, JSON.stringify({ issue_no: `${PREFIX}-I1`, root_cause: `${PREFIX} chain source` })]);
    await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [issue.rows[0].id]);
    const drafts = await db.query(
      `SELECT r.state, r.data FROM register_records r JOIN register_chain_log g ON g.target_record_id = r.id
        WHERE g.register_key = 'issues' AND g.target_register = 'risks' AND g.source_entity_id = $1`, [issue.rows[0].entity_id]);
    expect(drafts.rows.length).toBe(1);
    expect(drafts.rows[0].state).toBe('entry');
    expect(drafts.rows[0].data.risk_statement).toBe(`${PREFIX} chain source`);
    expect(drafts.rows[0].data.risk_id).toBe(`${PREFIX}-I1`);
    // a second approval event of the same source opens no second draft
    await db.query(`UPDATE register_records SET state = 'review' WHERE id = $1`, [issue.rows[0].id]);
    await db.query(`UPDATE register_records SET state = 'approved' WHERE id = $1`, [issue.rows[0].id]);
    const again = await db.query(`SELECT count(*)::int AS n FROM register_chain_log WHERE register_key = 'issues' AND target_register = 'risks' AND source_entity_id = $1`, [issue.rows[0].entity_id]);
    expect(again.rows[0].n).toBe(1);
    await db.query('ROLLBACK');
    await db.query(`UPDATE register_chain_rules SET is_active = false WHERE register_key = 'issues' AND target_register = 'risks'`);
  });

  it('refuses a stale version, a missing reason, an unknown register, an unknown field and a duplicate', async () => {
    const r = await read();
    const bad = async (row: J, reason = 'Check refusal') => admin.api.call('put', '/settings/chain-rules', { reason, rows: [row] });
    expect((await admin.api.call('put', '/settings/chain-rules', { reason: 'Stale', rows: [] }).set('If-Match', `"${Number(r.version) + 50}"`)).status).toBe(412);
    expect((await bad({ register_key: 'issues', target_register: 'risks' }, '')).status).toBe(422);
    expect((await bad({ register_key: 'no_such_register', target_register: 'risks' })).status).toBe(422);
    expect((await bad({ register_key: 'issues', target_register: 'risks', prefill: { no_such_field: 'issue_no' } })).status).toBe(422);
    expect((await bad({ register_key: 'issues', target_register: 'risks', prefill: { risk_id: 'no_such_field' } })).status).toBe(422);
    const dup = { register_key: 'issues', target_register: 'risks' };
    expect((await admin.api.call('put', '/settings/chain-rules', { reason: 'Dup', rows: [dup, dup] })).status).toBe(422);
  });
});
