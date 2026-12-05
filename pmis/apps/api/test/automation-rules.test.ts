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
    await db.query('ROLLBACK');
  });

  it('a non-admin cannot save a rule', async () => {
    const plain = await makeUser(db, { status: 'active' });
    await db.query('BEGIN');
    await beginAs(db, plain.id);
    await expect(save(rule(`${PREFIX}-nope`), 'not an admin')).rejects.toThrow(/insufficient_privilege|admin path/);
    await db.query('ROLLBACK');
  });
});
