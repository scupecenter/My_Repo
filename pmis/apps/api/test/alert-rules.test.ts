import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { addAssignment, makeSite, newRole } from './wf-helpers';

/**
 * Migration 0342: the generic if/then alert rules, NOTIFICATIONS ONLY. admin_alert_rule_save manages a rule (admin.settings edit for all regions, a
 * reason, one audit row); alert_rules_run / alert_rule_notify write one in-app notification per recipient per rule per period and target, in the
 * recipient's language, deduped by alert_rule_fires. They change no record, state, owner or permission.
 */
const REGION = 7;
const PREFIX = `alr${randomBytes(3).toString('hex')}`;   // rule codes are lowercase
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

const fires = async (code: string): Promise<number> =>
  Number((await db.query('SELECT count(*)::int AS n FROM alert_rule_fires f JOIN alert_rules r ON r.id = f.rule_id WHERE r.code = $1', [code])).rows[0].n);

// CI runs every suite against one shared database: never assert on the global return of alert_rules_run (other suites' rows
// match a broad rule too). Scope every run assertion to this rule's fire rows.
const targetFires = async (ruleId: string, period: string, target: string): Promise<number> =>
  Number((await db.query('SELECT count(*)::int AS n FROM alert_rule_fires WHERE rule_id = $1 AND period_key = $2 AND target = $3', [ruleId, period, target])).rows[0].n);

describe('alert rules (0342)', () => {
  it('validates the closed kinds, params, audience and templates with field errors', async () => {
    const fails = async (r: Record<string, unknown>, re: RegExp): Promise<void> => {
      await db.query('BEGIN');
      await beginAs(db, adminId);
      await expect(save(r, 'try an invalid rule')).rejects.toThrow(re);
      await db.query('ROLLBACK');
    };
    await fails(rule(`${PREFIX}-bad-kind`, { kind: 'nope' }), /validation_failed/);
    await fails(rule(`${PREFIX}-bad-aud`, { audience: { type: 'everyone' } }), /audience/);
    await fails(rule(`${PREFIX}-bad-adv`, { kind: 'advance_unsettled', params: { days: 0 } }), /days/);
    await fails(rule(`${PREFIX}-bad-inv`, { kind: 'invoice_due_soon', params: { when: 'soon' } }), /params/);
    await fails(rule(`${PREFIX}-bad-idle`, { kind: 'record_idle', params: { register_key: 'issues', state: 'entry', days: 'soon' } }), /days/);
    await fails(rule(`${PREFIX}-short`, { title_en: '  ' }), /title_en/);
  });

  it('creates and updates a rule with a reason and an audit row; the update needs the version', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const code = `${PREFIX}-crud`;
    const made = await save(rule(code), 'add the rule');
    const id = made.rows[0].j.id as string;
    expect(made.rows[0].j.version).toBe(1);
    const upd = await save(rule(code, { title_en: 'changed', enabled: false }), 'rename it', id, 1);
    expect(upd.rows[0].j.version).toBe(2);
    const list = (await db.query('SELECT alert_rules_json() AS j')).rows[0].j as { code: string; enabled: boolean; version: number }[];
    const row = list.find((x) => x.code === code);
    expect(row).toMatchObject({ enabled: false, version: 2 });
    const audit = await db.query(`SELECT action, entity_type, entity_id FROM audit_log WHERE entity_id = $1 AND action LIKE 'alert_rule%' ORDER BY id`, [id]);
    expect(audit.rows.map((r) => r.action)).toEqual(['alert_rule_create', 'alert_rule_update']);
    // the rejecting call comes last: the error aborts the transaction, which the ROLLBACK then ends
    await expect(save(rule(code, { title_en: 'changed again' }), 'update without the version', id, null)).rejects.toThrow(/precondition_failed/);
    await db.query('ROLLBACK');
  });

  it('weekly_status_missing notifies the System Admins once per region and week, in the recipient language, and a second run adds nothing', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const code = `${PREFIX}-weekly`;
    const made = await save(rule(code), 'add the weekly rule');
    const ruleId = made.rows[0].j.id as string;
    // a Sunday week in the far past: no region has an update of that week
    const n1 = (await db.query(`SELECT alert_rules_run('2031-03-07'::date) AS n`)).rows[0].n as number;
    expect(n1).toBeGreaterThan(0);
    const adminNote = await db.query(`SELECT title, body, link, channel::text AS channel FROM notifications WHERE kind = 'alert_rule' AND user_id = $1 ORDER BY title`, [adminId]);
    expect(adminNote.rows.length).toBeGreaterThan(0);
    expect(adminNote.rows[0]).toMatchObject({ channel: 'in_app', link: '/status-updates' });
    expect(adminNote.rows[0].title).not.toContain('{{');
    const arab = await makeUser(db, { status: 'active' });
    await db.query(`UPDATE users SET locale = 'ar' WHERE id = $1`, [arab.id]);
    await db.query(`INSERT INTO group_members (group_id, user_id) SELECT g.id, $1 FROM groups g WHERE g.is_system_admins AND g.is_active LIMIT 1`, [arab.id]);
    const weeklyBefore = await fires(code);
    await db.query(`SELECT alert_rules_run('2031-03-07'::date) AS n`);
    expect(await fires(code)).toBe(weeklyBefore);
    // a later week fires again and the Arabic recipient gets the Arabic template
    const n2 = (await db.query(`SELECT alert_rules_run('2031-03-14'::date) AS n`)).rows[0].n as number;
    expect(n2).toBeGreaterThan(0);
    const arabNote = await db.query(`SELECT title FROM notifications WHERE kind = 'alert_rule' AND user_id = $1`, [arab.id]);
    expect(arabNote.rows[0].title).toContain('لا يوجد تحديث أسبوعي');
    expect(await fires(code)).toBeGreaterThan(0);
    // disabled rule stops firing
    await db.query('UPDATE alert_rules SET enabled = false WHERE id = $1', [ruleId]);
    const before = await fires(code);
    await db.query(`SELECT alert_rules_run('2031-03-21'::date) AS n`);
    expect(await fires(code)).toBe(before);
    await db.query('ROLLBACK');
  });

  it('record_idle fires for a record in the state at least `days` days, and the module audience reaches the module holders of the record region', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const code = `${PREFIX}-idle`;
    const made = await save(rule(code, {
      kind: 'record_idle', params: { register_key: 'issues', state: 'entry', days: 10 },
      audience: { type: 'module', module: 'issues' },
      title_en: 'Idle record {{record}}', body_en: 'In state {{state}} for {{days}} days',
    }), 'add the idle rule');
    const ruleId = made.rows[0].j.id as string;
    const roleId = await newRole(db);
    const holder = await makeUser(db, { status: 'active' });
    const wrongModule = await makeUser(db, { status: 'active' });
    await addAssignment(db, holder.id, { roleId, regions: [REGION], modules: ['issues'] });
    await addAssignment(db, wrongModule.id, { roleId, regions: [REGION], modules: ['sites'] });
    // an idle current record (in the state for 20 days) and a fresh one
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const idle = await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, updated_at)
       VALUES (gen_random_uuid(), 'issues', $3, $1, false, true, 'entry', 1, 3, 0, $2, now() - interval '20 days') RETURNING id`,
      [REGION, adminId, site.id],
    );
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, updated_at)
       VALUES (gen_random_uuid(), 'issues', $3, $1, false, true, 'entry', 1, 3, 0, $2, now())`,
      [REGION, adminId, site.id],
    );
    await db.query(`SELECT alert_rules_run('2031-03-07'::date) AS n`);
    const idleId = idle.rows[0].id as string;
    expect(await targetFires(ruleId, 'day:2031-03-07', idleId)).toBe(1);
    const notes = await db.query(`SELECT user_id, title, body, link FROM notifications WHERE kind = 'alert_rule' AND link = '/registers/issues' AND user_id = $1`, [holder.id]);
    expect(notes.rows.length).toBeGreaterThanOrEqual(1);
    expect(notes.rows[0].body).toContain('entry');
    const wrongNotes = await db.query(`SELECT 1 FROM notifications WHERE kind = 'alert_rule' AND user_id = $1`, [wrongModule.id]);
    expect(wrongNotes.rows.length).toBe(0);
    // the dedupe: a second run of the same day writes nothing, a later day fires again
    await db.query(`SELECT alert_rules_run('2031-03-07'::date) AS n`);
    expect(await targetFires(ruleId, 'day:2031-03-07', idleId)).toBe(1);
    await db.query(`SELECT alert_rules_run('2031-03-08'::date) AS n`);
    expect(await targetFires(ruleId, 'day:2031-03-08', idleId)).toBe(1);
    await db.query('DELETE FROM register_records WHERE id = $1', [idle.rows[0].id]);
    await db.query('UPDATE alert_rules SET enabled = false WHERE id = $1', [ruleId]);
    await db.query('ROLLBACK');
  });

  it('a non-admin cannot read or save the rules (403-style privilege error)', async () => {
    const plain = await makeUser(db, { status: 'active' });
    await db.query('BEGIN');
    await beginAs(db, plain.id);
    await expect(db.query('SELECT alert_rules_json()')).rejects.toThrow(/insufficient_privilege|admin path/);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await beginAs(db, plain.id);
    await expect(save(rule(`${PREFIX}-noauth`), 'try without rights')).rejects.toThrow(/insufficient_privilege|admin path/);
    await db.query('ROLLBACK');
  });

  it('advance_unsettled and invoice_due_soon fire once per advance and week and once per invoice and due date', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const adv = await save(rule(`${PREFIX}-adv`, { kind: 'advance_unsettled', params: { days: 10 }, title_en: 'Advance {{record}}', body_en: '{{state}} for {{days}} days' }), 'add the advance rule');
    const inv = await save(rule(`${PREFIX}-inv`, { kind: 'invoice_due_soon', params: { days: 5 }, title_en: 'Invoice {{record}}', body_en: 'Due {{due}} in {{days}} days' }), 'add the invoice rule');
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const ins = (key: string, type: string | null, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, false, true, 'approved', 1, 3, 0, $5, $6::jsonb) RETURNING id`,
      [key, type, site.id, REGION, adminId, JSON.stringify(data)]);
    const oldAdv = await ins('financial_advances', 'advance', { advance_state: 'disbursed', disbursed_date: '2031-03-01' });
    await ins('financial_advances', 'advance', { advance_state: 'disbursed', disbursed_date: '2031-03-18' });
    await ins('financial_advances', 'advance', { advance_state: 'settled', disbursed_date: '2031-03-01' });
    const dueInv = await ins('invoices', null, { invoice_no: 'INV-T1', invoice_state: 'Approved', due_date: '2031-03-23' });
    await ins('invoices', null, { invoice_no: 'INV-T2', invoice_state: 'Paid', due_date: '2031-03-23' });
    await ins('invoices', null, { invoice_no: 'INV-T3', invoice_state: 'Approved', due_date: '2031-04-30' });
    await db.query(`SELECT alert_rules_run('2031-03-21'::date) AS n`);
    expect(await targetFires(adv.rows[0].j.id, 'week:2031-03-16', oldAdv.rows[0].id)).toBe(1);
    expect(await targetFires(inv.rows[0].j.id, 'due:2031-03-23', dueInv.rows[0].id)).toBe(1);
    const advFires = await db.query('SELECT count(*)::int AS c FROM alert_rule_fires WHERE rule_id = $1', [adv.rows[0].j.id]);
    const invFires = await db.query('SELECT count(*)::int AS c FROM alert_rule_fires WHERE rule_id = $1', [inv.rows[0].j.id]);
    expect(advFires.rows[0].c).toBeGreaterThanOrEqual(1);
    expect(invFires.rows[0].c).toBeGreaterThanOrEqual(1);
    await db.query(`SELECT alert_rules_run('2031-03-22'::date) AS n`);
    expect((await db.query('SELECT count(*)::int AS c FROM alert_rule_fires WHERE rule_id = $1', [adv.rows[0].j.id])).rows[0].c).toBe(advFires.rows[0].c);
    await db.query('ROLLBACK');
  });

  it('link_orphans (0650) checks its params, fires once per link and week for dangling links and reports example ids', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    await db.query(`INSERT INTO register_links (register_key, field_code, target_register, same_site, label_fields, enforce, sort_order)
                    VALUES ('issues', 'orph_test_id', 'risks', false, ARRAY['title'], false, 901)`);
    await fails(() => save(rule(`${PREFIX}-bo1`, { kind: 'link_orphans', params: { register_key: 'nope' } }), 'bad'), /register_key/);
    await fails(() => save(rule(`${PREFIX}-bo2`, { kind: 'link_orphans', params: { field_code: 'orph_test_id' } }), 'bad'), /field_code/);
    await fails(() => save(rule(`${PREFIX}-bo3`, { kind: 'link_orphans', params: { min_rows: 0 } }), 'bad'), /min_rows/);
    await fails(() => save(rule(`${PREFIX}-bo4`, { kind: 'link_orphans', params: { days: 3 } }), 'bad'), /params/);
    const r = await save(rule(`${PREFIX}-orph`, { kind: 'link_orphans', params: { register_key: 'issues', field_code: 'orph_test_id', min_rows: 1 }, title_en: 'Dangling {{register}}.{{field}}', body_en: '{{count}} rows' }), 'add the orphans rule');
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'issues', NULL, $1, $2, false, true, 'entry', 1, 3, 0, $3, $4::jsonb)`,
      [site.id, REGION, adminId, JSON.stringify({ orph_test_id: '11111111-1111-4111-8111-111111111111' })]);
    await db.query(`SELECT alert_rules_run('2031-03-21'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'week:2031-03-16', 'issues.orph_test_id')).toBe(1);
    await db.query(`SELECT alert_rules_run('2031-03-22'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'week:2031-03-16', 'issues.orph_test_id')).toBe(1);
    const rep = await db.query(`SELECT register_link_orphans_json(5) AS j`);
    const row = (rep.rows[0].j as { field_code: string; orphan_rows: number; examples: string[] }[]).find((x) => x.field_code === 'orph_test_id');
    expect(row?.orphan_rows).toBe(1);
    expect(row?.examples).toHaveLength(1);
    await db.query('ROLLBACK');
  });

  it('company_doc_expiry (8035) checks its params, fires once per document and expiry date, honours days and type, skips a renewed document', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    await fails(() => save(rule(`${PREFIX}-cd1`, { kind: 'company_doc_expiry', params: { type_code: 'nope' } }), 'bad'), /type_code/);
    await fails(() => save(rule(`${PREFIX}-cd2`, { kind: 'company_doc_expiry', params: { days: 366 } }), 'bad'), /days/);
    await fails(() => save(rule(`${PREFIX}-cd3`, { kind: 'company_doc_expiry', params: { region: 1 } }), 'bad'), /params/);
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor'::"ExternalPartyType", true) RETURNING id`, [`CD ${PREFIX}`])).rows[0].id as string;
    const doc = async (type: string, exp: string) => (await db.query(`INSERT INTO company_documents (party_id, type_code, expires_on) VALUES ($1, $2, $3::date) RETURNING id`, [party, type, exp])).rows[0].id as string;
    const soon = await doc('insurance', '2031-04-10');       // 20 days after the run day, inside the 30 lead days of the type
    const late = await doc('tax', '2031-06-30');             // far outside the window
    const old = await doc('safety', '2031-03-01');           // already expired
    const renewedOld = await doc('iso', '2031-04-05');       // renewed by the later copy below
    await doc('iso', '2032-04-05');
    const r = await save(rule(`${PREFIX}-cd`, { kind: 'company_doc_expiry', params: {}, title_en: '{{company}} {{type}} {{date}} {{days}}', body_en: 'x' }), 'add the company document rule');
    const id = r.rows[0].j.id as string;
    await db.query(`SELECT alert_rules_run('2031-03-21'::date) AS n`);
    expect(await targetFires(id, 'exp:2031-04-10', soon)).toBe(1);
    expect(await targetFires(id, 'exp:2031-03-01', old)).toBe(1);
    expect(await targetFires(id, 'exp:2031-06-30', late)).toBe(0);
    expect(await targetFires(id, 'exp:2031-04-05', renewedOld)).toBe(0);
    await db.query(`SELECT alert_rules_run('2031-03-22'::date) AS n`);
    expect(await targetFires(id, 'exp:2031-04-10', soon)).toBe(1);
    // a rule of its own days and type: 110 days reaches the tax certificate, the type filter drops the others
    const r2 = await save(rule(`${PREFIX}-cd-t`, { kind: 'company_doc_expiry', params: { type_code: 'tax', days: 110 } }), 'add the typed rule');
    await db.query(`SELECT alert_rules_run('2031-03-21'::date) AS n`);
    expect(await targetFires(r2.rows[0].j.id, 'exp:2031-06-30', late)).toBe(1);
    expect(await targetFires(r2.rows[0].j.id, 'exp:2031-04-10', soon)).toBe(0);
    await db.query('ROLLBACK');
  });

  it('company_doc_expiry repeat_weekly (8855) re-fires an expired document once per full week, never before expiry, and is off by default', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    await fails(() => save(rule(`${PREFIX}-cw1`, { kind: 'company_doc_expiry', params: { repeat_weekly: 'yes' } }), 'bad'), /repeat_weekly/);
    await fails(() => save(rule(`${PREFIX}-cw2`, { kind: 'company_doc_expiry', params: { repeat: true } }), 'bad'), /params/);
    // 8855 patched only the company_doc_expiry branch: invoice_due_soon and advance_unsettled still take only days, and keep their own messages
    const errs = async (kind: string, params: Record<string, unknown>) => (await db.query('SELECT alert_rule_params_errs($1, $2::jsonb) AS e', [kind, JSON.stringify(params)])).rows[0].e as Array<{ path: string; message: string }>;
    expect(await errs('invoice_due_soon', { days: 5 })).toEqual([]);
    expect((await errs('invoice_due_soon', { repeat_weekly: true })).map((e) => e.path)).toEqual(['/params']);
    expect((await errs('invoice_due_soon', { repeat_weekly: true }))[0]?.message).toBe('This kind takes only days.');
    expect((await errs('invoice_due_soon', { days: 366 })).map((e) => e.path)).toEqual(['/params/days']);
    expect((await errs('company_doc_expiry', { repeat_weekly: true, days: 366 })).map((e) => e.path)).toEqual(['/params/days']);
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor'::"ExternalPartyType", true) RETURNING id`, [`CW ${PREFIX}`])).rows[0].id as string;
    const doc = async (type: string, exp: string) => (await db.query(`INSERT INTO company_documents (party_id, type_code, expires_on) VALUES ($1, $2, $3::date) RETURNING id`, [party, type, exp])).rows[0].id as string;
    const expired = await doc('safety', '2031-03-01');
    const soon = await doc('insurance', '2031-04-10');
    const renewedOld = await doc('iso', '2031-03-02');
    await doc('iso', '2032-04-05');
    const weekly = (await save(rule(`${PREFIX}-cw`, { kind: 'company_doc_expiry', params: { repeat_weekly: true } }), 'weekly rule')).rows[0].j.id as string;
    const once = (await save(rule(`${PREFIX}-co`, { kind: 'company_doc_expiry', params: {} }), 'default rule')).rows[0].j.id as string;
    const fires = async (rid: string, did: string) => Number((await db.query(`SELECT count(*) AS n FROM alert_rule_fires WHERE rule_id = $1 AND target = $2`, [rid, did])).rows[0].n);
    await db.query(`SELECT alert_rules_run('2031-03-05'::date)`);     // 4 days past expiry: the first fire only
    expect(await fires(weekly, expired)).toBe(1);
    await db.query(`SELECT alert_rules_run('2031-03-07'::date)`);     // still the first week
    expect(await fires(weekly, expired)).toBe(1);
    await db.query(`SELECT alert_rules_run('2031-03-08'::date)`);     // 7 days past: week 1
    expect(await targetFires(weekly, 'exp:2031-03-01:w1', expired)).toBe(1);
    await db.query(`SELECT alert_rules_run('2031-03-09'::date)`);     // same week, no repeat
    expect(await fires(weekly, expired)).toBe(2);
    await db.query(`SELECT alert_rules_run('2031-03-15'::date)`);     // 14 days past: week 2
    expect(await targetFires(weekly, 'exp:2031-03-01:w2', expired)).toBe(1);
    expect(await fires(weekly, expired)).toBe(3);
    // not yet expired: one fire, nothing repeats; a renewed document never fires
    expect(await fires(weekly, soon)).toBe(1);
    expect(await fires(weekly, renewedOld)).toBe(0);
    // the default rule keeps one fire per document and expiry date
    expect(await fires(once, expired)).toBe(1);
    expect(await targetFires(once, 'exp:2031-03-01', expired)).toBe(1);
    await db.query('ROLLBACK');
  });
});

describe('link_empty alert rule (1083)', () => {
  it('checks its params and fires once per link and week for records whose link field is empty', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    await db.query(`INSERT INTO register_links (register_key, field_code, target_register, same_site, label_fields, enforce, sort_order)
                    VALUES ('issues', 'empty_test_id', 'risks', false, ARRAY['title'], false, 902)`);
    await fails(() => save(rule(`${PREFIX}-be1`, { kind: 'link_empty', params: { register_key: 'nope' } }), 'bad'), /register_key/);
    await fails(() => save(rule(`${PREFIX}-be2`, { kind: 'link_empty', params: { min_rows: 0 } }), 'bad'), /min_rows/);
    await fails(() => save(rule(`${PREFIX}-be3`, { kind: 'link_empty', params: { days: 3 } }), 'bad'), /params/);
    const r = await save(rule(`${PREFIX}-empty`, { kind: 'link_empty', params: { register_key: 'issues', field_code: 'empty_test_id', min_rows: 1 }, title_en: 'Unlinked {{register}}.{{field}}', body_en: '{{count}} rows' }), 'add the empty link rule');
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'issues', NULL, $1, $2, false, true, 'entry', 1, 3, 0, $3, '{}'::jsonb)`,
      [site.id, REGION, adminId]);
    await db.query(`SELECT alert_rules_run('2031-03-21'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'week:2031-03-16', 'issues.empty_test_id')).toBe(1);
    await db.query(`SELECT alert_rules_run('2031-03-22'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'week:2031-03-16', 'issues.empty_test_id')).toBe(1);
    await db.query('ROLLBACK');
  });
});

describe('dlp_ending and result_failed alert rules (1086)', () => {
  it('check their params, and result_failed fires once per record with a failing value and no snag linked', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    await fails(() => save(rule(`${PREFIX}-bd1`, { kind: 'dlp_ending', params: { days_before: 400 } }), 'bad'), /days_before/);
    await fails(() => save(rule(`${PREFIX}-bd2`, { kind: 'dlp_ending', params: { days: 3 } }), 'bad'), /params/);
    await fails(() => save(rule(`${PREFIX}-bf1`, { kind: 'result_failed', params: { register_key: 'nope', field_code: 'x', fail_values: ['Fail'] } }), 'bad'), /register_key/);
    await fails(() => save(rule(`${PREFIX}-bf2`, { kind: 'result_failed', params: { register_key: 'issues', field_code: 'nope_field', fail_values: ['Fail'] } }), 'bad'), /field_code/);
    await fails(() => save(rule(`${PREFIX}-bf3`, { kind: 'result_failed', params: { register_key: 'issues', field_code: 'issue_status', fail_values: [] } }), 'bad'), /fail_values/);
    await save(rule(`${PREFIX}-dlp`, { kind: 'dlp_ending', params: { days_before: 30 } }), 'add the dlp rule');
    const r = await save(rule(`${PREFIX}-res`, { kind: 'result_failed', params: { register_key: 'issues', field_code: 'issue_status', fail_values: ['FAILED-TEST'], snag_field: 'remark' }, title_en: 'Raise a snag for {{record}} ({{result}})', body_en: '{{register}}' }), 'add the result rule');
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const ins = async (data: Record<string, string>) => (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'issues', NULL, $1, $2, false, true, 'entry', 1, 3, 0, $3, $4::jsonb) RETURNING id`, [site.id, REGION, adminId, JSON.stringify(data)])).rows[0].id as string;
    const bad = await ins({ issue_status: 'FAILED-TEST' });
    const linked = await ins({ issue_status: 'FAILED-TEST', remark: 'snag raised' });
    const fine = await ins({ issue_status: 'ok' });
    await db.query(`SELECT alert_rules_run('2031-03-21'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'once', bad)).toBe(1);
    expect(await targetFires(r.rows[0].j.id, 'once', linked)).toBe(0);
    expect(await targetFires(r.rows[0].j.id, 'once', fine)).toBe(0);
    await db.query(`SELECT alert_rules_run('2031-03-28'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'once', bad)).toBe(1);
    await db.query('ROLLBACK');
  });
});

describe('result_failed auto_snag (1368, FINAL-T4 part 2)', () => {
  it('checks the auto_snag param, and raises one snag per record only when it is switched on, as the System actor, audited with the reason', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const st = (await db.query(`SELECT code, stream FROM snag_types WHERE is_active ORDER BY code LIMIT 1`)).rows[0] as { code: string; stream: string | null };
    const sev = (await db.query(`SELECT code FROM snag_severities WHERE is_active ORDER BY code LIMIT 1`)).rows[0].code as string;
    const scope = st.stream ?? 'CW';
    const base = { register_key: 'issues', field_code: 'issue_status', fail_values: ['AUTO-FAIL'] };
    await fails(() => save(rule(`${PREFIX}-as1`, { kind: 'result_failed', params: { ...base, auto_snag: { snag_type: 'NOPE-TYPE', severity: sev, scope } } }), 'bad'), /snag_type/);
    await fails(() => save(rule(`${PREFIX}-as2`, { kind: 'result_failed', params: { ...base, auto_snag: { snag_type: st.code, severity: 'nope-sev', scope } } }), 'bad'), /severity/);
    await fails(() => save(rule(`${PREFIX}-as3`, { kind: 'result_failed', params: { ...base, auto_snag: { snag_type: st.code, severity: sev, scope: 'XX' } } }), 'bad'), /scope/);
    await fails(() => save(rule(`${PREFIX}-as4`, { kind: 'result_failed', params: { ...base, auto_snag: { snag_type: st.code, severity: sev, scope, more: 1 } } }), 'bad'), /auto_snag/);
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const ins = async (data: Record<string, string>) => (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'issues', NULL, $1, $2, false, true, 'entry', 1, 3, 0, $3, $4::jsonb) RETURNING id`, [site.id, REGION, adminId, JSON.stringify(data)])).rows[0].id as string;
    const bad = await ins({ issue_status: 'AUTO-FAIL' });
    const linked = await ins({ issue_status: 'AUTO-FAIL', remark: 'snag raised' });
    const snagsOfSite = async (): Promise<{ raised_by: string; found_by: string; severity: string; scope: string; title: string }[]> =>
      (await db.query(`SELECT raised_by, found_by, severity, scope, title FROM snags WHERE site_id = $1 ORDER BY raised_at`, [site.id])).rows;

    // off by default: a rule without auto_snag only notifies
    const off = await save(rule(`${PREFIX}-asoff`, { kind: 'result_failed', params: base }), 'add the rule without auto snag');
    await db.query(`SELECT alert_rules_run('2031-04-21'::date) AS n`);
    expect(await snagsOfSite()).toEqual([]);
    await db.query('UPDATE alert_rules SET enabled = false WHERE id = $1', [off.rows[0].j.id]);

    // switched on: one snag for the failing record, none for the one that has a snag link, and none again on the next run
    const on = await save(rule(`${PREFIX}-ason`, { kind: 'result_failed', params: { ...base, snag_field: 'remark', auto_snag: { snag_type: st.code, severity: sev, scope } } }), 'add the rule with auto snag');
    await db.query(`SELECT alert_rules_run('2031-04-21'::date) AS n`);
    const first = await snagsOfSite();
    expect(first).toHaveLength(1);
    const sys = (await db.query('SELECT system_user_id() AS id')).rows[0].id as string;
    expect(first[0]!).toMatchObject({ raised_by: sys, found_by: sys, scope });
    expect(first[0]!.title).toContain('Failed result');
    expect(await targetFires(on.rows[0].j.id, 'autosnag', bad)).toBe(1);
    expect(await targetFires(on.rows[0].j.id, 'autosnag', linked)).toBe(0);
    await db.query(`SELECT alert_rules_run('2031-04-22'::date) AS n`);
    expect(await snagsOfSite()).toHaveLength(1);
    const audit = (await db.query(`SELECT actor_id, reason FROM audit_log WHERE action = 'snag_raise' AND site_id = $1`, [site.id])).rows;
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_id: sys, reason: `automatic, rule ${PREFIX}-ason` });
    // the rule does not write to the record: the result is kept and the snag link field stays empty (a trigger may add its own number)
    const kept = (await db.query(`SELECT data FROM register_records WHERE id = $1`, [bad])).rows[0].data as Record<string, unknown>;
    expect(kept).toMatchObject({ issue_status: 'AUTO-FAIL' });
    expect(kept['remark']).toBeUndefined();
    await db.query('ROLLBACK');
  });
});

describe('warranty_dlp preset: result_failed with auto_snag on a rejected claim', () => {
  it('the documented payload passes the params check, is off until saved, and raises one snag per rejected claim', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const st = (await db.query(`SELECT code, stream FROM snag_types WHERE is_active ORDER BY code LIMIT 1`)).rows[0] as { code: string; stream: string | null };
    const sev = (await db.query(`SELECT code FROM snag_severities WHERE is_active ORDER BY code LIMIT 1`)).rows[0].code as string;
    const scope = st.stream ?? 'CW';
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const ins = async (data: Record<string, string>) => (await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'warranty_dlp', NULL, $1, $2, false, true, 'entry', 1, 2, 0, $3, $4::jsonb) RETURNING id`, [site.id, REGION, adminId, JSON.stringify(data)])).rows[0].id as string;
    await ins({ warranty_kind: 'Defects', start_basis: 'PAC', start_date: '2031-01-01', months: '12', claim_status: 'Rejected' });
    await ins({ warranty_kind: 'Defects', start_basis: 'PAC', start_date: '2031-01-01', months: '12', claim_status: 'Raised' });
    const count = async (): Promise<number> => (await db.query(`SELECT count(*)::int AS n FROM snags WHERE site_id = $1`, [site.id])).rows[0].n as number;
    await db.query(`SELECT alert_rules_run('2031-04-21'::date) AS n`);
    expect(await count()).toBe(0);                                          // nothing is seeded: no rule, no snag
    // the payload documented in docs/ops/warranty-dlp.md
    const preset = { kind: 'result_failed', params: { register_key: 'warranty_dlp', field_code: 'claim_status', fail_values: ['Rejected'], snag_field: 'snag_record_id', auto_snag: { snag_type: st.code, severity: sev, scope } } };
    await save(rule(`${PREFIX}-wdlp`, preset), 'add the warranty claim rule');
    await db.query(`SELECT alert_rules_run('2031-04-21'::date) AS n`);
    expect(await count()).toBe(1);                                          // only the rejected claim
    await db.query(`SELECT alert_rules_run('2031-04-22'::date) AS n`);
    expect(await count()).toBe(1);                                          // once per record
    await db.query('ROLLBACK');
  });
});

describe('sla_breach alert rules (0672)', () => {
  it('checks its params and fires once per party and week for late snags, with no amount in the text', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    await fails(() => save(rule(`${PREFIX}-sb1`, { kind: 'sla_breach', params: { party_type: 'nope_type' } }), 'bad'), /party_type/);
    await fails(() => save(rule(`${PREFIX}-sb2`, { kind: 'sla_breach', params: { min_late_days: 0 } }), 'bad'), /min_late_days/);
    await fails(() => save(rule(`${PREFIX}-sb3`, { kind: 'sla_breach', params: { min_snags: 'x' } }), 'bad'), /min_snags/);
    await fails(() => save(rule(`${PREFIX}-sb4`, { kind: 'sla_breach', params: { days: 3 } }), 'bad'), /params/);
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [`${PREFIX} late party`])).rows[0].id as string;
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const type = (await db.query('SELECT id FROM snag_types WHERE is_active ORDER BY code LIMIT 1')).rows[0].id as string;
    await db.query(
      `INSERT INTO snags (site_id, region_id, snag_type_id, scope, description, raised_by, responsible_party_id, target_date)
       VALUES ($1, $2, $3, 'TE', 'late one', $4, $5, CURRENT_DATE - 5)`, [site.id, REGION, type, adminId, party]);
    const r = await save(rule(`${PREFIX}-sla`, { kind: 'sla_breach', params: { party_type: 'cw_contractor', min_late_days: 3, min_snags: 1 }, title_en: 'Late: {{party}}', body_en: '{{snags}} snags, {{days}} days' }), 'add the rule');
    await db.query(`SELECT alert_rules_run('2031-03-21'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'week:2031-03-16', party)).toBe(1);
    await db.query(`SELECT alert_rules_run('2031-03-22'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'week:2031-03-16', party)).toBe(1);
    await db.query('ROLLBACK');
  });
});

describe('stock_below_reorder alert rule (0475)', () => {
  it('fires once per item and week for an active item at or under its reorder level, and not for an item without a limit', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const r = await save(rule(`${PREFIX}-stock`, { kind: 'stock_below_reorder', params: {}, title_en: 'Low {{item}}', body_en: '{{available}} of {{level}}' }), 'add the stock rule');
    await db.query('SAVEPOINT s1');
    await expect(save(rule(`${PREFIX}-stock-bad`, { kind: 'stock_below_reorder', params: { days: 3 } }), 'bad params')).rejects.toThrow(/params/);
    await db.query('ROLLBACK TO s1');
    const item = async (code: string) => (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name) VALUES ($1, 'WL', $1) RETURNING id`, [code])).rows[0].id as string;
    const low = await item(`${PREFIX.toUpperCase()}-LOW`);
    const none = await item(`${PREFIX.toUpperCase()}-NONE`);
    await db.query(`INSERT INTO warehouse_reorder_limits (item_id, reorder_level) VALUES ($1, 5)`, [low]);
    await db.query(`SELECT alert_rules_run('2031-03-21'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'week:2031-03-16', low)).toBe(1);
    expect(await targetFires(r.rows[0].j.id, 'week:2031-03-16', none)).toBe(0);
    await db.query(`SELECT alert_rules_run('2031-03-22'::date) AS n`);
    expect(await targetFires(r.rows[0].j.id, 'week:2031-03-16', low)).toBe(1);
    await db.query('ROLLBACK');
  });
});

describe('kpi_threshold alert rules (0348)', () => {
  const kpiRule = (code: string, over: Record<string, unknown> = {}): Record<string, unknown> => rule(code, {
    kind: 'kpi_threshold', params: { kpi: 'sla_breach', op: 'above', value: 5 },
    title_en: '{{kpi}} above {{threshold}}', title_ar: '{{kpi}} فوق {{threshold}}',
    body_en: 'The value is {{value}}.', body_ar: 'القيمة {{value}}.', ...over,
  });

  it('validates the kpi_threshold params: a catalogue KPI, above or below, the own threshold a number 0..100000', async () => {
    const fails = async (r: Record<string, unknown>, re: RegExp): Promise<void> => {
      await db.query('BEGIN');
      await beginAs(db, adminId);
      await expect(save(r, 'try an invalid kpi rule')).rejects.toThrow(re);
      await db.query('ROLLBACK');
    };
    await fails(kpiRule(`${PREFIX}-kpi-bad`, { params: { kpi: 'not_a_kpi', op: 'above', value: 5 } }), /\/params\/kpi/);
    await fails(kpiRule(`${PREFIX}-kpi-op`, { params: { kpi: 'sla_breach', op: 'equals', value: 5 } }), /\/params\/op/);
    await fails(kpiRule(`${PREFIX}-kpi-val`, { params: { kpi: 'sla_breach', op: 'above', value: 'high' } }), /\/params\/value/);
    await fails(kpiRule(`${PREFIX}-kpi-neg`, { params: { kpi: 'sla_breach', op: 'above', value: -1 } }), /\/params\/value/);
  });

  it('refuses alert_rules_kpi_run to a plain user who only sets the plain app.job_name setting (the gate reads the signed context)', async () => {
    const u = await makeUser(db, { status: 'active' });
    await db.query('BEGIN');
    try {
      await beginAs(db, u.id);
      await db.query(`SELECT set_config('app.job_name', 'forged_job', true)`);
      await expect(db.query(`SELECT alert_rules_kpi_run('{"sla_breach": 9}'::jsonb, '2031-03-09'::date)`)).rejects.toMatchObject({ code: '42501' });
    } finally {
      await db.query('ROLLBACK');
    }
  });

  it('fires when the live value crosses the own threshold, fills kpi, value and threshold, links the dashboard, and dedupes per day', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const code = `${PREFIX}-kpi`;
    const made = await save(kpiRule(code), 'add the kpi rule');
    const ruleId = made.rows[0].j.id as string;
    // below the threshold: no fire; a null (pending) value: no fire
    expect((await db.query(`SELECT alert_rules_kpi_run('{"sla_breach": 3}'::jsonb, '2031-03-07'::date) AS n`)).rows[0].n).toBe(0);
    expect((await db.query(`SELECT alert_rules_kpi_run('{"sla_breach": null}'::jsonb, '2031-03-07'::date) AS n`)).rows[0].n).toBe(0);
    // above the threshold: one fire, the placeholders of the notification are filled
    const n = (await db.query(`SELECT alert_rules_kpi_run('{"sla_breach": 7.5}'::jsonb, '2031-03-07'::date) AS n`)).rows[0].n as number;
    expect(n).toBeGreaterThan(0);
    expect(await targetFires(ruleId, 'day:2031-03-07', 'sla_breach')).toBe(1);
    const note = await db.query(`SELECT title, body, link FROM notifications WHERE kind = 'alert_rule' AND user_id = $1 AND link = '/dashboard' ORDER BY id DESC LIMIT 1`, [adminId]);
    expect(note.rows[0].title).toContain('SLA breaches');
    expect(note.rows[0].title).toContain('5');
    expect(note.rows[0].body).toContain('7.5');
    expect(note.rows[0].title).not.toContain('{{');
    // a second run of the same day adds nothing; the next day fires again
    await db.query(`SELECT alert_rules_kpi_run('{"sla_breach": 9}'::jsonb, '2031-03-07'::date) AS n`);
    expect(await targetFires(ruleId, 'day:2031-03-07', 'sla_breach')).toBe(1);
    await db.query(`SELECT alert_rules_kpi_run('{"sla_breach": 9}'::jsonb, '2031-03-08'::date) AS n`);
    expect(await targetFires(ruleId, 'day:2031-03-08', 'sla_breach')).toBe(1);
    await db.query('ROLLBACK');
  });

  it('a locked rule takes no edit and cannot be disabled until the unlock alone, and a locked rule still fires', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const code = `${PREFIX}-lock`;
    const made = await save(kpiRule(code, { locked: true }), 'add the locked rule');
    const ruleId = made.rows[0].j.id as string;
    const row = (await db.query('SELECT locked FROM alert_rules WHERE id = $1', [ruleId])).rows[0];
    expect(row.locked).toBe(true);
    // a locked rule still fires
    await db.query(`SELECT alert_rules_kpi_run('{"sla_breach": 9}'::jsonb, '2031-03-09'::date) AS n`);
    expect(await targetFires(ruleId, 'day:2031-03-09', 'sla_breach')).toBe(1);
    // an edit and a disable are both refused rule_locked (each rejection aborts to the savepoint, the transaction goes on)
    await db.query('SAVEPOINT sp1');
    await expect(save(kpiRule(code, { title_en: 'changed', locked: true }), 'edit a locked rule', ruleId, 1)).rejects.toThrow(/rule_locked/);
    await db.query('ROLLBACK TO SAVEPOINT sp1');
    await expect(save(kpiRule(code, { enabled: false, locked: true }), 'disable a locked rule', ruleId, 1)).rejects.toThrow(/rule_locked/);
    await db.query('ROLLBACK TO SAVEPOINT sp1');
    // the unlock must change nothing else
    await expect(save(kpiRule(code, { title_en: 'changed', locked: false }), 'unlock with an edit', ruleId, 1)).rejects.toThrow(/rule_locked/);
    await db.query('ROLLBACK TO SAVEPOINT sp1');
    // the unlock alone goes through, then edits are free again
    const un = await save(kpiRule(code, { locked: false }), 'unlock the rule', ruleId, 1);
    expect(un.rows[0].j.version).toBe(2);
    const upd = await save(kpiRule(code, { title_en: 'now it changes' }), 'edit after unlock', ruleId, 2);
    expect(upd.rows[0].j.version).toBe(3);
    await db.query('ROLLBACK');
  });
});

describe('date_approaching alert rules (0700)', () => {
  const dateRule = (code: string, over: Record<string, unknown> = {}): Record<string, unknown> => rule(code, {
    kind: 'date_approaching', params: { register_key: 'permits_hse', date_field: 'valid_to', days_before: 10 },
    title_en: 'Permit {{record}} ends {{due}}', title_ar: 'ينتهي التصريح {{record}} في {{due}}',
    body_en: '{{days}} days left on {{field}} of {{register}}', body_ar: 'بقي {{days}} يوما', ...over,
  });

  it('validates the params: an active register, one of its date fields, days_before 0..365, nothing else', async () => {
    const fails = async (r: Record<string, unknown>, re: RegExp): Promise<void> => {
      await db.query('BEGIN');
      await beginAs(db, adminId);
      await expect(save(r, 'try an invalid date rule')).rejects.toThrow(re);
      await db.query('ROLLBACK');
    };
    await fails(dateRule(`${PREFIX}-da-reg`, { params: { register_key: 'nope', date_field: 'valid_to', days_before: 5 } }), /\/params\/register_key/);
    await fails(dateRule(`${PREFIX}-da-fld`, { params: { register_key: 'permits_hse', date_field: 'nope', days_before: 5 } }), /\/params\/date_field/);
    await fails(dateRule(`${PREFIX}-da-txt`, { params: { register_key: 'permits_hse', date_field: 'permit_no', days_before: 5 } }), /\/params\/date_field/);
    await fails(dateRule(`${PREFIX}-da-days`, { params: { register_key: 'permits_hse', date_field: 'valid_to', days_before: 400 } }), /\/params\/days_before/);
    await fails(dateRule(`${PREFIX}-da-extra`, { params: { register_key: 'permits_hse', date_field: 'valid_to', days_before: 5, more: 1 } }), /\/params/);
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await save(dateRule(`${PREFIX}-da-ok`), 'add a valid date rule');
    await save(dateRule(`${PREFIX}-da-c`, { params: { register_key: 'contractors', date_field: 'safety_cert_expiry', days_before: 30 } }), 'the contractor certificate rule');
    await save(dateRule(`${PREFIX}-da-i`, { params: { register_key: 'invoices', date_field: 'due_date', days_before: 0 } }), 'the invoice due rule');
    await db.query('ROLLBACK');
  });

  it('fires once per record and date for approved records from today to days_before ahead, never for past, far, other-state or malformed dates', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const r = await save(dateRule(`${PREFIX}-da-run`), 'add the rule');
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const ins = (state: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'permits_hse', NULL, $1, $2, false, true, $3, 1, 3, 0, $4, $5::jsonb) RETURNING id`,
      [site.id, REGION, state, adminId, JSON.stringify(data)]);
    const soon = await ins('approved', { valid_to: '2031-03-28' });
    const today = await ins('approved', { valid_to: '2031-03-21' });
    const far = await ins('approved', { valid_to: '2031-04-30' });
    const past = await ins('approved', { valid_to: '2031-03-20' });
    const draft = await ins('in_review', { valid_to: '2031-03-25' });
    const bad = await ins('approved', { valid_to: 'soon' });
    await db.query(`SELECT alert_rules_run('2031-03-21'::date)`);
    expect(await targetFires(r.rows[0].j.id, 'due:2031-03-28', soon.rows[0].id)).toBe(1);
    expect(await targetFires(r.rows[0].j.id, 'due:2031-03-21', today.rows[0].id)).toBe(1);
    for (const x of [far, past, draft, bad]) {
      expect((await db.query('SELECT count(*)::int AS c FROM alert_rule_fires WHERE rule_id = $1 AND target = $2', [r.rows[0].j.id, x.rows[0].id])).rows[0].c).toBe(0);
    }
    await db.query(`SELECT alert_rules_run('2031-03-22'::date)`);
    expect(await targetFires(r.rows[0].j.id, 'due:2031-03-28', soon.rows[0].id)).toBe(1);
    await db.query('ROLLBACK');
  });
});

describe('date_approaching overdue_days (2000)', () => {
  const dateRule = (code: string, over: Record<string, unknown> = {}): Record<string, unknown> => rule(code, {
    kind: 'date_approaching', params: { register_key: 'permits_hse', date_field: 'valid_to', days_before: 3, overdue_days: 5 },
    title_en: 'Permit {{record}} due {{due}}', title_ar: 'التصريح {{record}} في {{due}}',
    body_en: '{{days}} days', body_ar: '{{days}} يوما', ...over,
  });

  it('validates overdue_days 0..365', async () => {
    for (const bad of [400, -1, 'x']) {
      await db.query('BEGIN');
      await beginAs(db, adminId);
      await expect(save(dateRule(`${PREFIX}-od-bad`, { params: { register_key: 'permits_hse', date_field: 'valid_to', days_before: 3, overdue_days: bad } }), 'bad overdue')).rejects.toThrow(/\/params\/overdue_days/);
      await db.query('ROLLBACK');
    }
  });

  it('fires once for dates up to overdue_days in the past, not for older or later-than-days_before dates, and a rule without it still skips past dates', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const r = await save(dateRule(`${PREFIX}-od-run`), 'add the overdue rule');
    const plain = await save(dateRule(`${PREFIX}-od-plain`, { params: { register_key: 'permits_hse', date_field: 'valid_to', days_before: 3 } }), 'add the plain rule');
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    const ins = (data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), 'permits_hse', NULL, $1, $2, false, true, 'approved', 1, 3, 0, $3, $4::jsonb) RETURNING id`,
      [site.id, REGION, adminId, JSON.stringify(data)]);
    const late = await ins({ valid_to: '2031-03-17' });
    const tooOld = await ins({ valid_to: '2031-03-10' });
    const soon = await ins({ valid_to: '2031-03-23' });
    await db.query(`SELECT alert_rules_run('2031-03-21'::date)`);
    expect(await targetFires(r.rows[0].j.id, 'due:2031-03-17', late.rows[0].id)).toBe(1);
    expect(await targetFires(r.rows[0].j.id, 'due:2031-03-23', soon.rows[0].id)).toBe(1);
    expect((await db.query('SELECT count(*)::int AS c FROM alert_rule_fires WHERE rule_id = $1 AND target = $2', [r.rows[0].j.id, tooOld.rows[0].id])).rows[0].c).toBe(0);
    expect((await db.query('SELECT count(*)::int AS c FROM alert_rule_fires WHERE rule_id = $1 AND target = $2', [plain.rows[0].j.id, late.rows[0].id])).rows[0].c).toBe(0);
    await db.query(`SELECT alert_rules_run('2031-03-22'::date)`);
    expect(await targetFires(r.rows[0].j.id, 'due:2031-03-17', late.rows[0].id)).toBe(1);
    await db.query('ROLLBACK');
  });
});

describe('stock_below_reorder draft_pr param (0631)', () => {
  it('accepts draft_pr only as a boolean and links the notification to the prefilled Procurement form', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query('SAVEPOINT s1');
    await expect(save(rule(`${PREFIX}-dpr-bad`, { kind: 'stock_below_reorder', params: { draft_pr: 'yes' } }), 'bad param')).rejects.toThrow(/params/);
    await db.query('ROLLBACK TO s1');
    const r = await save(rule(`${PREFIX}-dpr`, { kind: 'stock_below_reorder', params: { draft_pr: true }, title_en: 'Low {{item}}', body_en: '{{available}} of {{level}}' }), 'add the draft rule');
    const item = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name) VALUES ($1, 'WL', $1) RETURNING id`, [`${PREFIX.toUpperCase()}-DPR`])).rows[0].id as string;
    await db.query(`INSERT INTO warehouse_reorder_limits (item_id, reorder_level, reorder_qty) VALUES ($1, 5, 20)`, [item]);
    await db.query(`SELECT alert_rules_run('2031-04-21'::date) AS n`);
    const link = (await db.query(`SELECT n.link FROM notifications n WHERE n.link LIKE '/registers/procurement?record=new&from=reorder&remark=%' AND n.link LIKE $1 ORDER BY n.created_at DESC LIMIT 1`, [`%${PREFIX.toUpperCase()}-DPR%`])).rows[0]?.link as string | undefined;
    expect(link).toContain('suggested%20quantity%2020');
    expect(r.rows[0].j.id).toBeTruthy();
    await db.query('ROLLBACK');
  });
});

describe('stock_below_reorder vendor_line param (1598)', () => {
  it('accepts vendor_line only as a boolean and names the preferred supplier in the prefilled remark only when it is on', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query('SAVEPOINT s1');
    await expect(save(rule(`${PREFIX}-vl-bad`, { kind: 'stock_below_reorder', params: { draft_pr: true, vendor_line: 'yes' } }), 'bad param')).rejects.toThrow(/params/);
    await db.query('ROLLBACK TO s1');
    await save(rule(`${PREFIX}-vl`, { kind: 'stock_below_reorder', params: { draft_pr: true, vendor_line: true }, title_en: 'Low {{item}}', body_en: '{{available}} of {{level}}' }), 'add the vendor rule');
    const code = `${PREFIX.toUpperCase()}-VL`;
    const item = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name) VALUES ($1, 'WL', $1) RETURNING id`, [code])).rows[0].id as string;
    await db.query(`INSERT INTO warehouse_reorder_limits (item_id, reorder_level, reorder_qty) VALUES ($1, 5, 20)`, [item]);
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'supplier', true) RETURNING id`, [`${PREFIX} Vendor Co`])).rows[0].id as string;
    await db.query(`SELECT admin_save_item_supplier($1::uuid, $2::uuid, 'preferred', 'Sourcing') AS r`, [item, party]);
    await db.query(`SELECT alert_rules_run('2031-04-21'::date) AS n`);
    const link = (await db.query(`SELECT n.link FROM notifications n WHERE n.link LIKE '/registers/procurement?record=new&from=reorder&remark=%' AND n.link LIKE $1 ORDER BY n.created_at DESC LIMIT 1`, [`%${code}%`])).rows[0]?.link as string | undefined;
    expect(link).toContain('suggested%20quantity%2020');
    expect(link).toContain('preferred%20supplier%20');
    expect(decodeURIComponent(link!)).toContain(`${PREFIX} Vendor Co`);
    await db.query('ROLLBACK');
  });

  it('names the vendor per region: the region vendor when the region has one, the preferred supplier otherwise, each with its source', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await save(rule(`${PREFIX}-vr`, { kind: 'stock_below_reorder', params: { draft_pr: true, vendor_line: true }, title_en: 'Low {{item}}', body_en: '{{available}} of {{level}}' }), 'add the vendor rule');
    const code = `${PREFIX.toUpperCase()}-VR`;
    const item = (await db.query(`INSERT INTO warehouse_items (item_code, item_group, name) VALUES ($1, 'WL', $1) RETURNING id`, [code])).rows[0].id as string;
    await db.query(`INSERT INTO warehouse_reorder_limits (item_id, reorder_level, reorder_qty) VALUES ($1, 5, 20)`, [item]);
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'supplier', true) RETURNING id`, [`${PREFIX} Region Vendor Co`])).rows[0].id as string;
    await db.query(`SELECT admin_save_item_supplier($1::uuid, $2::uuid, 'preferred', 'Sourcing') AS r`, [item, party]);
    const withVendor = await makeSite(db, 1, { prefix: PREFIX.toUpperCase() });
    const without = await makeSite(db, 2, { prefix: PREFIX.toUpperCase() });
    await db.query(`INSERT INTO warehouse_site_qty (site_id, region_id, item_id, dispatched) VALUES ($1, 1, $3, 1), ($2, 2, $3, 1)`, [withVendor.id, without.id, item]);
    await db.query(`DELETE FROM warehouse_region_vendors WHERE region_id IN (1, 2)`);
    await db.query(`INSERT INTO warehouse_region_vendors (region_id, wl_vendor) VALUES (1, 'Cambium')`);
    const codes = (await db.query(`SELECT id, code FROM regions WHERE id IN (1, 2) ORDER BY id`)).rows as { id: number; code: string }[];
    await db.query(`SELECT alert_rules_run('2031-04-22'::date) AS n`);
    const link = (await db.query(`SELECT n.link FROM notifications n WHERE n.link LIKE '/registers/procurement?record=new&from=reorder&remark=%' AND n.link LIKE $1 ORDER BY n.created_at DESC LIMIT 1`, [`%${code}%`])).rows[0]?.link as string | undefined;
    const remark = decodeURIComponent(link!);
    expect(remark).toContain(`, ${codes[0]!.code}: region vendor Cambium`);
    expect(remark).toContain(`, ${codes[1]!.code}: preferred supplier ${PREFIX} Region Vendor Co`);
    expect(remark.indexOf(`${codes[0]!.code}: region vendor`)).toBeLessThan(remark.indexOf(`${codes[1]!.code}: preferred supplier`));
    await db.query('ROLLBACK');
  });
});
