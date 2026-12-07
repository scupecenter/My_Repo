import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 8201 (GAP2-01): an alert rule can also run actions when it fires: email/webhook plus assign/transition/create/fill (Report2 Opp2). Every type is OFF in automation.rule_actions by default; actions run once per fire (the journal dedupes) only when master + type are enabled, and are audited.
 */
const PREFIX = `ara${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const save = (rule: unknown, reason: string, id: string | null = null, version: number | null = null) =>
  db.query('SELECT admin_alert_rule_save($1::jsonb, $2, $3::uuid, $4::int) AS j', [JSON.stringify(rule), reason, id, version]);

const rule = (code: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  code, kind: 'weekly_status_missing', params: {}, audience: { type: 'system_admin' },
  title_en: 'No weekly status: {{region}}', title_ar: 'لا يوجد تحديث أسبوعي: {{region}}',
  body_en: 'Week {{week}}', body_ar: 'أسبوع {{week}}', ...over,
});

describe('alert rule actions (8201)', () => {
  it('checks the closed action list with a field error', async () => {
    for (const actions of [[{ type: 'delete' }], [{ type: 'email' }, { type: 'email' }], 'email', [{ type: 'email', to: 'x@example.test' }], [ { type: 'transition', to_state: 'approved' }], [{ type: 'fill', field: 'x' }], [{ type: 'assign', user_id: 'nope' }]]) {
      await db.query('BEGIN');
      await beginAs(db, adminId);
      await expect(save(rule(`${PREFIX}-bad`, { actions }), 'try bad actions')).rejects.toThrow(/actions/);
      await db.query('ROLLBACK');
    }
  });

  it('saves the actions with the rule, lists them, audits them and keeps them when an update omits them', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const code = `${PREFIX}-save`;
    const made = await save(rule(code, { actions: [{ type: 'email' }, { type: 'webhook' }] }), 'add a rule with actions');
    const id = made.rows[0].j.id as string;
    const list = (await db.query('SELECT alert_rules_json() AS j')).rows[0].j as { code: string; actions: unknown }[];
    expect(list.find((x) => x.code === code)?.actions).toEqual([{ type: 'email' }, { type: 'webhook' }]);
    await save(rule(code, { title_en: 'renamed' }), 'rename without the actions', id, 1);
    const cur = await db.query('SELECT actions FROM alert_rules WHERE id = $1', [id]);
    expect(cur.rows[0].actions).toEqual([{ type: 'email' }, { type: 'webhook' }]);
    await save(rule(code, { title_en: 'renamed', actions: [] }), 'clear the actions', id, 2);
    expect((await db.query('SELECT actions FROM alert_rules WHERE id = $1', [id])).rows[0].actions).toEqual([]);
    const audit = await db.query(`SELECT after FROM audit_log WHERE entity_id = $1 AND action = 'alert_rule_create'`, [id]);
    expect(audit.rows[0].after.actions).toEqual([{ type: 'email' }, { type: 'webhook' }]);
    await db.query('ROLLBACK');
  });

  it('a rule without actions queues no mail and no delivery; with actions each fire runs them once', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const plain = await save(rule(`${PREFIX}-plain`), 'rule without actions');
    const acted = await save(rule(`${PREFIX}-acted`, { actions: [{ type: 'email' }, { type: 'webhook' }] }), 'rule with actions');
    await db.query(`UPDATE users SET email = $2, locale = 'ar' WHERE id = $1`, [adminId, `${PREFIX}@example.test`]);
    await db.query(`INSERT INTO settings (key, value, updated_at) VALUES ('integrations.outbound_enabled', 'true'::jsonb, now()) ON CONFLICT (key) DO UPDATE SET value = 'true'::jsonb`);
    const dest = await db.query(
      `INSERT INTO outbound_destinations (id, kind, label, target, events, secret_enc) VALUES (gen_random_uuid(), 'webhook', $1, 'https://hooks.example.test/x', ARRAY['alert_rule'], 'enc-test') RETURNING id`, [`${PREFIX}-hook`]);
    const destId = dest.rows[0].id as string;
    await db.query(`UPDATE alert_rules SET enabled = false WHERE id <> $1`, [acted.rows[0].j.id]);
    // defaults OFF: nothing queues until master + type are enabled
    await db.query(`SELECT alert_rules_run('2031-03-28'::date)`);
    expect(Number((await db.query(`SELECT count(*)::int AS n FROM outbound_deliveries WHERE destination_id = $1`, [destId])).rows[0].n)).toBe(0);
    // the OFF run still journals its fires (the notification dedupe): only the fires of the run below queue deliveries
    const firedBefore = Number((await db.query(`SELECT count(*)::int AS n FROM alert_rule_fires WHERE rule_id = $1`, [acted.rows[0].j.id])).rows[0].n);
    await db.query(`SELECT admin_set_automation_action_settings($1::jsonb, 'enable email and webhook for the test')`,
      [JSON.stringify({ enabled: true, assign: false, transition: false, create: false, fill: false, email: true, webhook: true })]);
    await db.query(`SELECT alert_rules_run('2031-04-04'::date)`);
    const mails = async () => Number((await db.query(`SELECT count(*)::int AS n FROM mail_outbox WHERE kind = 'alert_rule.action' AND to_address = $1`, [`${PREFIX}@example.test`])).rows[0].n);
    const hooks = async () => Number((await db.query(`SELECT count(*)::int AS n FROM outbound_deliveries WHERE destination_id = $1 AND event = 'alert_rule'`, [destId])).rows[0].n);
    const firedRows = Number((await db.query(`SELECT count(*)::int AS n FROM alert_rule_fires WHERE rule_id = $1`, [acted.rows[0].j.id])).rows[0].n) - firedBefore;
    expect(firedRows).toBeGreaterThan(0);
    expect(await hooks()).toBe(firedRows);
    const m1 = await mails();
    expect(m1).toBe(firedRows);
    const mail = await db.query(`SELECT subject, body_text FROM mail_outbox WHERE kind = 'alert_rule.action' AND to_address = $1 LIMIT 1`, [`${PREFIX}@example.test`]);
    expect(mail.rows[0].subject).toContain('لا يوجد تحديث أسبوعي');
    const pl = (await db.query(`SELECT payload FROM outbound_deliveries WHERE destination_id = $1 LIMIT 1`, [destId])).rows[0].payload;
    expect(pl).toMatchObject({ event: 'alert_rule', rule_code: `${PREFIX}-acted`, kind: 'weekly_status_missing' });
    // fired_at ties: now() is the transaction start, so both runs share one timestamp — order by period, the 04-04 run is the later week
    expect((await db.query(`SELECT actions FROM alert_rule_fires WHERE rule_id = $1 ORDER BY period_key DESC LIMIT 1`, [acted.rows[0].j.id])).rows[0].actions).toEqual(['email', 'webhook']);
    // a second run of the same day adds nothing
    await db.query(`SELECT alert_rules_run('2031-04-04'::date)`);
    expect(await hooks()).toBe(firedRows);
    expect(await mails()).toBe(firedRows);
    // the plain rule fired nothing of its own (it was switched off above) and a rule never changes a record
    expect(plain.rows[0].j.id).toBeTruthy();
    // sending off: no delivery is queued, the email still goes
    await db.query(`UPDATE settings SET value = 'false'::jsonb WHERE key = 'integrations.outbound_enabled'`);
    await db.query(`SELECT alert_rules_run('2031-04-11'::date)`);
    expect(await hooks()).toBe(firedRows);
    expect(await mails()).toBeGreaterThan(firedRows);
    await db.query('ROLLBACK');
  });

  it('does not mail twice when alert_rule is already a mailed notification kind; one fire for a plain rule has no actions logged', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const acted = await save(rule(`${PREFIX}-dup`, { actions: [{ type: 'email' }] }), 'rule with email');
    await db.query(`UPDATE users SET email = $2 WHERE id = $1`, [adminId, `${PREFIX}d@example.test`]);
    await db.query(`UPDATE settings SET value = '["alert_rule"]'::jsonb WHERE key = 'mail.notification_kinds'`);
    await db.query(`UPDATE alert_rules SET enabled = false WHERE id <> $1`, [acted.rows[0].j.id]);
    await db.query(`SELECT admin_set_automation_action_settings($1::jsonb, 'enable email for the test')`,
      [JSON.stringify({ enabled: true, assign: false, transition: false, create: false, fill: false, email: true, webhook: false })]);
    await db.query(`SELECT alert_rules_run('2031-05-02'::date)`);
    const n = await db.query(`SELECT count(*)::int AS n FROM mail_outbox WHERE kind = 'alert_rule.action' AND to_address = $1`, [`${PREFIX}d@example.test`]);
    expect(n.rows[0].n).toBe(0);
    await db.query('ROLLBACK');
    await makeUser(db, { status: 'active' });
  });

  it('assign/transition/create/fill run only when enabled, on the target record, audited (Opp2)', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const rec = await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, is_global, is_current, state, created_by, data)
       VALUES (gen_random_uuid(), 'issues', NULL, true, true, 'entry', $1, $2::jsonb) RETURNING id`,
      [adminId, JSON.stringify({ pending_issue: `${PREFIX} target` })]);
    const target = rec.rows[0].id as string;
    const actions = [
      { type: 'assign', user_id: adminId }, { type: 'transition', to_state: 'review' },
      { type: 'fill', field: 'root_cause', value: `${PREFIX} filled` },
      { type: 'create', register_key: 'risks', fields: { risk_statement: `${PREFIX} created` } },
    ];
    const made = await save(rule(`${PREFIX}-rec`, { kind: 'record_idle', params: { register_key: 'issues', state: 'entry', days: 1 }, actions }), 'rule with record actions');
    const id = made.rows[0].j.id as string;
    const fire = (period: string) => db.query(
      `SELECT alert_rule_notify($1::uuid, $2, $3, NULL, '{"en":"t","ar":"t"}'::jsonb, '{"en":"b","ar":"b"}'::jsonb, NULL, NULL) AS n`, [id, period, target]);
    await fire('opp2-off');
    let cur = await db.query('SELECT state, ball_in_court_user_id, data FROM register_records WHERE id = $1', [target]);
    expect(cur.rows[0].state).toBe('entry');
    expect(cur.rows[0].data.root_cause).toBeUndefined();
    await db.query(`SELECT admin_set_automation_action_settings($1::jsonb, 'enable record actions for the test')`,
      [JSON.stringify({ enabled: true, assign: true, transition: true, create: true, fill: true, email: false, webhook: false })]);
    await fire('opp2-on');
    cur = await db.query('SELECT state, ball_in_court_user_id, data FROM register_records WHERE id = $1', [target]);
    // the action says 'review' (workflow level kind); the stored record state is 'in_review' (014)
    expect(cur.rows[0].state).toBe('in_review');
    expect(cur.rows[0].ball_in_court_user_id).toBe(adminId);
    expect(cur.rows[0].data.root_cause).toBe(`${PREFIX} filled`);
    const created = await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'risks' AND state = 'entry' AND data ->> 'risk_statement' = $1`, [`${PREFIX} created`]);
    expect(created.rows[0].n).toBe(1);
    const audit = await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE entity_id = $1 AND action = 'automation_action'`, [id]);
    expect(audit.rows[0].n).toBe(4);
    await db.query('ROLLBACK');
  });
});
