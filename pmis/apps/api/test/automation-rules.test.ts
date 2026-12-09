import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 8024 (I-1, G-C10): the automation builder, NOTIFICATIONS ONLY. admin_automation_rule_save manages a rule (admin.settings, a reason, If-Match
 * version, one audit row); automation_rules_run writes one in-app notification per recipient per rule, period and target, deduped by automation_fires.
 * The four starter rules ship OFF. Nothing here changes a record.
 */
const PREFIX = `aut${randomBytes(3).toString('hex')}`;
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
  db.query('SELECT admin_automation_rule_save($1::jsonb, $2, $3::uuid, $4::int) AS j', [JSON.stringify(rule), reason, id, version]);

const rule = (code: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
  code, label_en: 'Weekly', label_ar: 'أسبوعي', trigger_kind: 'weekly_status_missing', trigger_params: {}, conditions: {}, audience: { type: 'system_admin' },
  title_en: 'No weekly status: {{region}}', title_ar: 'لا يوجد تحديث أسبوعي: {{region}}', body_en: 'Week {{week}}', body_ar: 'أسبوع {{week}}', ...over,
});

const fires = async (id: string): Promise<number> => Number((await db.query('SELECT count(*)::int AS n FROM automation_fires WHERE rule_id = $1', [id])).rows[0].n);

describe('automation rules (8024)', () => {
  it('seeds the four starter rules OFF', async () => {
    const r = await db.query(`SELECT code, enabled, is_starter FROM automation_rules WHERE is_starter ORDER BY code`);
    expect(r.rows.length).toBe(4);
    expect(r.rows.every((x) => x.enabled === false)).toBe(true);
  });

  it('validates the closed triggers, params and audience with field errors', async () => {
    const fails = async (r: Record<string, unknown>, re: RegExp): Promise<void> => {
      await db.query('BEGIN');
      await beginAs(db, adminId);
      await expect(save(r, 'try an invalid rule')).rejects.toThrow(re);
      await db.query('ROLLBACK');
    };
    await fails(rule(`${PREFIX}-bad-trg`, { trigger_kind: 'nope' }), /validation_failed/);
    await fails(rule(`${PREFIX}-bad-aud`, { audience: { type: 'everyone' } }), /audience/);
    await fails(rule('Bad Code'), /code/);
    await fails(rule(`${PREFIX}-short`, { title_en: '  ' }), /title_en/);
  });

  it('creates OFF, updates with the version, audits both, and refuses an update without the version', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const code = `${PREFIX}-crud`;
    const made = await save(rule(code), 'add the rule');
    const id = made.rows[0].j.id as string;
    expect(made.rows[0].j.version).toBe(1);
    expect((await db.query('SELECT enabled FROM automation_rules WHERE id = $1', [id])).rows[0].enabled).toBe(false);
    const upd = await save(rule(code, { title_en: 'changed' }), 'rename it', id, 1);
    expect(upd.rows[0].j.version).toBe(2);
    const audit = await db.query(`SELECT action FROM audit_log WHERE entity_id = $1 AND action LIKE 'automation_rule%' ORDER BY id`, [id]);
    expect(audit.rows.map((r) => r.action)).toEqual(['automation_rule_create', 'automation_rule_update']);
    await expect(save(rule(code), 'update without the version', id, null)).rejects.toThrow(/precondition_failed/);
    await db.query('ROLLBACK');
  });

  it('guards the job runner: pmis_app has EXECUTE on the run but the body needs the signed job context', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query('SELECT automation_rules_run()')).rejects.toThrow(/job context required/);
    } finally {
      await db.query('RESET ROLE');
    }
  });

  it('a disabled rule fires nothing, preview writes nothing, an enabled rule fires once per target and a second run adds nothing', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const made = await save(rule(`${PREFIX}-weekly`), 'add the weekly rule');
    const id = made.rows[0].j.id as string;
    await db.query(`SELECT automation_rules_run('2031-03-07'::date)`);
    expect(await fires(id)).toBe(0);
    const prev = (await db.query('SELECT automation_rule_preview($1::uuid) AS j', [id])).rows[0].j as { would_fire: number };
    expect(typeof prev.would_fire).toBe('number');
    expect(await fires(id)).toBe(0);
    await save(rule(`${PREFIX}-weekly`, { enabled: true }), 'switch it on', id, 1);
    await db.query(`SELECT automation_rules_run('2031-03-07'::date)`);
    const first = await fires(id);
    await db.query(`SELECT automation_rules_run('2031-03-07'::date)`);
    expect(await fires(id)).toBe(first);
    const log = (await db.query('SELECT automation_rule_log($1::uuid) AS j', [id])).rows[0].j as { fires: unknown[] };
    expect(log.fires.length).toBe(Math.min(first, 50));
    // one audit row per rule batch, written by the job (no actor), with the counts; a second run with nothing new adds none
    const runs = async (): Promise<number> => Number((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'automation_rule_run' AND entity_id = $1`, [id])).rows[0].n);
    const audit = await db.query(`SELECT via, job_name, actor_id, after FROM audit_log WHERE action = 'automation_rule_run' AND entity_id = $1`, [id]);
    expect(await runs()).toBe(first > 0 ? 1 : 0);
    if (first > 0) {
      expect(audit.rows[0]).toMatchObject({ via: 'job', job_name: 'automation_rules', actor_id: null });
      expect(audit.rows[0].after.fires).toBe(first);
    }
    await db.query(`SELECT automation_rules_run('2031-03-07'::date)`);
    expect(await runs()).toBe(first > 0 ? 1 : 0);
    await db.query('ROLLBACK');
  });

  it('the four starter rules are OFF after a run of the job as well', async () => {
    await db.query(`SELECT automation_rules_run('2031-03-07'::date)`);
    const r = await db.query(`SELECT count(*)::int AS n, count(*) FILTER (WHERE enabled)::int AS on_n FROM automation_rules WHERE is_starter`);
    expect(r.rows[0]).toMatchObject({ n: 4, on_n: 0 });
  });

  it('a non-admin cannot save a rule', async () => {
    const plain = await makeUser(db, { status: 'active' });
    await db.query('BEGIN');
    await beginAs(db, plain.id);
    await expect(save(rule(`${PREFIX}-nope`), 'not an admin')).rejects.toThrow(/insufficient_privilege|admin path/);
    await db.query('ROLLBACK');
  });

  it('the app role has no table access to the rules or the fire log, and only the API functions are executable by it', async () => {
    const role = (await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'`)).rowCount;
    if (!role) return;
    for (const t of ['automation_rules', 'automation_fires']) {
      for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
        expect((await db.query(`SELECT has_table_privilege('pmis_app', $1, $2) AS ok`, [t, priv])).rows[0].ok).toBe(false);
      }
    }
    const fn = async (sig: string): Promise<boolean> => (await db.query(`SELECT has_function_privilege('pmis_app', $1, 'EXECUTE') AS ok`, [sig])).rows[0].ok as boolean;
    expect(await fn('automation_rules_json()')).toBe(true);
    expect(await fn('record_automations_json(uuid)')).toBe(true);
    expect((await db.query(`SELECT p.prosecdef FROM pg_proc p WHERE p.proname = 'record_automations_json'`)).rows[0].prosecdef).toBe(true);
    expect(await fn('automation_render(text, automation_rules, jsonb, text)')).toBe(false);
    expect(await fn('automation_targets(uuid, date, integer)')).toBe(false);
    expect(await fn('automation_rule_errs(jsonb)')).toBe(false);
  });

  it('the record tab answers NULL for a missing record and the rules list stays admin-only', async () => {
    const plain = await makeUser(db, { status: 'active' });
    await db.query('BEGIN');
    await beginAs(db, plain.id);
    expect((await db.query(`SELECT record_automations_json('00000000-0000-4000-8000-00000000beef'::uuid) AS j`)).rows[0].j).toBeNull();
    await expect(db.query('SELECT automation_rules_json()')).rejects.toThrow(/insufficient_privilege|admin path/);
    await db.query('ROLLBACK');
  });

  it('the record tab needs a signed-in actor', async () => {
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query(`SELECT record_automations_json('00000000-0000-4000-8000-00000000beef'::uuid)`)).rejects.toThrow(/no signed-in actor/);
    } finally {
      await db.query('RESET ROLE');
    }
  });
});

describe('automation rules: the pm_draft action (9494)', () => {
  const draftRule = (code: string, over: Record<string, unknown> = {}): Record<string, unknown> => ({
    code, label_en: 'Draft', label_ar: 'مسودة', trigger_kind: 'state_reached', trigger_params: { state: 'approved' }, conditions: { register_key: 'warehouse' },
    action_kind: 'pm_draft', action_params: { schedule_id: 'none', create_as: '00000000-0000-4000-8000-00000000beef' }, ...over,
  });
  const fails = async (r: Record<string, unknown>, re: RegExp): Promise<void> => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await expect(save(r, 'try an invalid rule')).rejects.toThrow(re);
    await db.query('ROLLBACK');
  };

  it('refuses a draft rule without a known schedule or an active person, a weekly trigger, no register, and params on a notify rule', async () => {
    await fails(draftRule(`${PREFIX}-d1`), /action_params\/schedule_id/);
    await fails(draftRule(`${PREFIX}-d2`), /action_params\/create_as/);
    await fails(draftRule(`${PREFIX}-d3`, { trigger_kind: 'weekly_status_missing', trigger_params: {} }), /trigger_kind/);
    await fails(draftRule(`${PREFIX}-d4`, { conditions: {} }), /conditions\/register_key/);
    await fails(draftRule(`${PREFIX}-d5`, { action_params: { schedule_id: 'x', create_as: 'x', more: 1 } }), /action_params/);
    await fails(rule(`${PREFIX}-d6`, { action_params: { schedule_id: 'x' } }), /action_params/);
    await fails(rule(`${PREFIX}-d7`, { action_kind: 'mail' }), /action_kind/);
  });

  it('the action of an existing rule does not change', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const made = await save(rule(`${PREFIX}-d8`), 'add the rule');
    const id = made.rows[0].j.id as string;
    await expect(save(draftRule(`${PREFIX}-d8`), 'try to change the action', id, 1)).rejects.toThrow(/action_kind|action_params/);
    await db.query('ROLLBACK');
  });

  it('the new daily step is a definer function the app may run; the definer may delete a fire row (the failure retry) and the app may not touch the table', async () => {
    expect((await db.query(`SELECT has_table_privilege('pmis_definer', 'automation_fires', 'DELETE') AS ok`)).rows[0].ok).toBe(true);
    expect((await db.query(`SELECT p.prosecdef FROM pg_proc p WHERE p.proname = 'automation_pm_drafts_run'`)).rows[0].prosecdef).toBe(true);
    if (!(await db.query(`SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app'`)).rowCount) return;
    expect((await db.query(`SELECT has_function_privilege('pmis_app', 'automation_pm_drafts_run(date)', 'EXECUTE') AS ok`)).rows[0].ok).toBe(true);
    for (const priv of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
      expect((await db.query(`SELECT has_table_privilege('pmis_app', 'automation_rules', $1) AS ok`, [priv])).rows[0].ok).toBe(false);
    }
  });
});
