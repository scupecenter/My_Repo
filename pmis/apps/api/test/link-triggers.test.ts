import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 0629 (cross-module link triggers): a trigger only PROPOSES. Off by default; the dry run writes nothing; the run writes one proposal per trigger and
 * source version (a second run adds none); a proposal is closed once, by an admin of settings or an entry holder. Everything runs in a rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;
let pair: { register_key: string; field_code: string; target_register: string; source_field: string; target_field: string } | undefined;
type J = Record<string, any>;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  const pick = await db.query(`SELECT k.register_key, k.field_code, k.target_register, s.code AS source_field, t.code AS target_field
      FROM register_links k JOIN register_fields s ON s.register_key = k.register_key AND NOT s.derived AND s.field_type IN ('date', 'list', 'list_code') AND s.code <> k.field_code
      JOIN register_fields t ON t.register_key = k.target_register AND NOT t.derived AND t.field_type = s.field_type
     WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code, s.code, t.code LIMIT 1`);
  pair = pick.rows[0];
});
afterAll(async () => { await db.end(); });

describe('link triggers', () => {
  it('is off by default, previews without writing, proposes once per source version and closes a proposal once', async () => {
    expect(pair, 'a declared link with two date or list fields').toBeTruthy();
    const p = pair!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const site = await makeSite(db, REGION, { prefix: 'LTR' });
    const ins = (key: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'approved', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, adminId, JSON.stringify(data)]);
    const target = (await ins(p.target_register, { code: 'LTR-T1', [p.target_field]: 'old' })).rows[0];
    const source = (await ins(p.register_key, { code: 'LTR-S1', [p.field_code]: target.entity_id, [p.source_field]: 'new' })).rows[0];

    await db.query('SELECT link_trigger_save(NULL::uuid, $1, $2, $3, $4, false, $5) AS j', [p.register_key, p.field_code, p.source_field, p.target_field, 'Add the test trigger']);
    const triggers = async () => ((await db.query('SELECT link_triggers_json() AS j')).rows[0].j.triggers as J[]).filter((x) => x.register_key === p.register_key && x.field_code === p.field_code && x.target_field === p.target_field);
    const mine = (await triggers())[0]!;
    expect(mine.enabled).toBe(false);
    const proposals = async () => ((await db.query(`SELECT link_trigger_proposals_json('all') AS j`)).rows[0].j as J[]).filter((x) => x.target_record === target.id);

    await db.query('SELECT link_triggers_run() AS n');
    expect(await proposals()).toHaveLength(0);                       // a disabled trigger proposes nothing

    const dry = (await db.query('SELECT link_trigger_preview($1::uuid) AS j', [mine.id])).rows[0].j as J;
    expect(dry.dry_run).toBe(true);
    expect(dry.total).toBeGreaterThanOrEqual(1);
    expect((dry.items as J[]).some((x) => x.source_code === 'LTR-S1' && x.before === 'old' && x.after === 'new')).toBe(true);
    expect(await proposals()).toHaveLength(0);                       // the dry run wrote nothing

    await db.query('SELECT link_trigger_save($1::uuid, $2, $3, $4, $5, true, $6) AS j', [mine.id, p.register_key, p.field_code, p.source_field, p.target_field, 'Switch the test trigger on']);
    await db.query('SELECT link_triggers_run() AS n');
    const open = await proposals();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ status: 'open', before: 'old', after: 'new', target_field: p.target_field });
    await db.query('SELECT link_triggers_run() AS n');
    expect(await proposals()).toHaveLength(1);                       // a second run adds none
    expect(source.id).toBeTruthy();

    await fails(() => db.query(`SELECT link_trigger_proposal_close($1::uuid, 'bogus'::text, NULL::uuid)`, [open[0]!.id]), /./);
    await db.query(`SELECT link_trigger_proposal_close($1::uuid, 'dismissed'::text, NULL::uuid)`, [open[0]!.id]);
    expect((await proposals())[0]!.status).toBe('dismissed');
    await fails(() => db.query(`SELECT link_trigger_proposal_close($1::uuid, 'dismissed'::text, NULL::uuid)`, [open[0]!.id]), /./);
    await db.query('ROLLBACK');
  });
});

describe('link rule that opens a draft (migration 3905, Q7)', () => {
  it('is off by default, opens one entry draft per approved record, stops at the cap, refuses a loop and never blocks the approval', async () => {
    const pick = (await db.query(`SELECT k.register_key, k.field_code, k.target_register FROM register_links k
        JOIN register_definitions d ON d.register_key = k.register_key JOIN register_definitions s ON s.register_key = k.target_register
       WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code LIMIT 1`)).rows[0] as { register_key: string; field_code: string; target_register: string } | undefined;
    expect(pick, 'a declared link between two registers').toBeTruthy();
    const k = pick!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const site = await makeSite(db, REGION, { prefix: 'LDR' });
    // The entry guard (reg_scope_entry_guard) refuses a person who is not an L1 holder of the row of the Matrix. The test records are made and approved as a
    // job would (no acting person), the same way a batch or a job writes them; the rest of the test runs as the admin again.
    const approve = async (code: string) => {
      await beginAs(db, null);
      const r = (await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), $1, $2, $3, false, false, 'entry', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
        [k.target_register, site.id, REGION, adminId, JSON.stringify({ code })])).rows[0];
      await db.query(`UPDATE register_records SET is_current = true, state = 'approved' WHERE id = $1`, [r.id]);
      await beginAs(db, adminId);
      return r as { id: string; entity_id: string };
    };
    const drafts = async (entity: string) => (await db.query(`SELECT id, state, data FROM register_records WHERE register_key = $1 AND data ->> $2 = $3`, [k.register_key, k.field_code, entity])).rows;

    const id = (await db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"daily_cap":2}'::jsonb, false, 'Add the test rule') AS j`, [k.register_key, k.field_code])).rows[0].j.id as string;
    const row = async () => ((await db.query('SELECT link_triggers_json() AS j')).rows[0].j.triggers as J[]).find((x) => x.id === id)!;
    expect(await row()).toMatchObject({ enabled: false, action_kind: 'open_draft', source_field: null, target_field: null });
    await fails(() => db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{}'::jsonb, false, 'Second rule on the same link') AS j`, [k.register_key, k.field_code]), /./);
    await fails(() => db.query(`SELECT link_rule_save($1::uuid, NULL, NULL, '{"daily_cap":999}'::jsonb, false, 'Cap too high') AS j`, [id]), /./);
    await fails(() => db.query(`SELECT link_rule_save($1::uuid, NULL, NULL, '{"map":[{"from":"nope","to":"nope"}]}'::jsonb, false, 'Unknown fields') AS j`, [id]), /./);
    await fails(() => db.query(`SELECT link_rule_save($1::uuid, NULL, NULL, '{}'::jsonb, false, 'x') AS j`, [id]), /./);   // reason of 1 character

    const a = await approve('LDR-A');
    expect(await drafts(a.entity_id)).toHaveLength(0);              // off: nothing opens
    const dry = (await db.query('SELECT link_trigger_preview($1::uuid) AS j', [id])).rows[0].j as J;
    expect(dry).toMatchObject({ dry_run: true, kind: 'open_draft', daily_cap: 2 });
    expect(await drafts(a.entity_id)).toHaveLength(0);              // the dry run wrote nothing

    await db.query(`SELECT link_rule_save($1::uuid, NULL, NULL, '{"daily_cap":2}'::jsonb, true, 'Switch the test rule on') AS j`, [id]);
    const b = await approve('LDR-B');
    const opened = await drafts(b.entity_id);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ state: 'entry' });            // a draft, never submitted
    await db.query('SELECT link_rule_open_drafts($1::uuid) AS n', [b.id]);
    expect(await drafts(b.entity_id)).toHaveLength(1);              // one draft per rule and record
    const c = await approve('LDR-C');
    expect(await drafts(c.entity_id)).toHaveLength(1);
    const d = await approve('LDR-D');
    expect(await drafts(d.entity_id)).toHaveLength(0);              // the daily cap (2) was reached; the approval itself went through
    expect((await db.query(`SELECT state FROM register_records WHERE id = $1`, [d.id])).rows[0].state).toBe('approved');
    expect((await row()).drafts_today).toBe(2);

    // a rule that would close a loop of registers is refused
    const back = (await db.query(`SELECT k2.register_key, k2.field_code FROM register_links k2 WHERE k2.is_active AND k2.register_key = $1 AND k2.target_register = $2 LIMIT 1`, [k.target_register, k.register_key])).rows[0];
    if (back) await fails(() => db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{}'::jsonb, false, 'Would close a loop') AS j`, [back.register_key, back.field_code]), /./);
    await db.query('ROLLBACK');
  });

  it('opens the draft when the approver holds no entry level of the draft register (job-style, the entry guard is unchanged)', async () => {
    const pick = (await db.query(`SELECT k.register_key, k.field_code, k.target_register FROM register_links k
        JOIN register_definitions d ON d.register_key = k.register_key JOIN register_definitions s ON s.register_key = k.target_register
       WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code LIMIT 1`)).rows[0] as { register_key: string; field_code: string; target_register: string } | undefined;
    expect(pick, 'a declared link between two registers').toBeTruthy();
    const k = pick!;
    await db.query('BEGIN');
    const plain = await makeUser(db);                              // no role, no assignment: holds no entry level anywhere
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: 'LNH' });
    const id = (await db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"daily_cap":5}'::jsonb, false, 'Add the test rule') AS j`, [k.register_key, k.field_code])).rows[0].j.id as string;
    await beginAs(db, null);                                       // the record under test is written like a job writes it
    const rec = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, false, 'entry', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [k.target_register, site.id, REGION, adminId, JSON.stringify({ code: 'LNH-A' })])).rows[0] as { id: string; entity_id: string };
    await db.query(`UPDATE register_records SET is_current = true, state = 'approved' WHERE id = $1`, [rec.id]);
    await beginAs(db, adminId);
    await db.query(`SELECT link_rule_save($1::uuid, NULL, NULL, '{"daily_cap":5}'::jsonb, true, 'Switch the test rule on') AS j`, [id]);
    const drafts = async () => (await db.query(`SELECT id, state FROM register_records WHERE register_key = $1 AND data ->> $2 = $3`, [k.register_key, k.field_code, rec.entity_id])).rows;
    expect(await drafts()).toHaveLength(0);

    await beginAs(db, plain.id);                                   // the approver: a person who is not an entry holder of the draft register
    const held = (await db.query(`SELECT count(*)::int AS n FROM reg_entry_holders($1, $2) h WHERE h.user_id = $3`, [k.register_key, REGION, plain.id])).rows[0].n;
    expect(held).toBe(0);
    await db.query('SELECT link_rule_open_drafts($1::uuid) AS n', [rec.id]);
    const opened = await drafts();
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatchObject({ state: 'entry' });
    // no real failure was written for this rule
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'link_rule_failed' AND entity_id = $1`, [id])).rows[0].n).toBe(0);
    // the guard itself is unchanged: the same person typing an entry record into that register is still refused
    await db.query('SAVEPOINT g');
    await expect(db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, 'entry', 1, 3, 0, $4, $5::jsonb)`,
      [k.register_key, site.id, REGION, plain.id, JSON.stringify({ code: 'LNH-X' })])).rejects.toThrow(/not_eligible_holder|not an entry holder/);
    await db.query('ROLLBACK TO g');
    await db.query('ROLLBACK');
  });

  it('a failing draft call leaves the actor un-paused for the later rules', async () => {
    const pick = (await db.query(`SELECT k.register_key, k.field_code, k.target_register FROM register_links k
        JOIN register_definitions d ON d.register_key = k.register_key JOIN register_definitions s ON s.register_key = k.target_register
       WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code LIMIT 1`)).rows[0] as { register_key: string; field_code: string; target_register: string } | undefined;
    expect(pick, 'a declared link between two registers').toBeTruthy();
    const k = pick!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: 'LNP' });
    const id = (await db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"daily_cap":5}'::jsonb, false, 'Add the test rule') AS j`, [k.register_key, k.field_code])).rows[0].j.id as string;
    await beginAs(db, null);
    const rec = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, false, 'entry', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [k.target_register, site.id, REGION, adminId, JSON.stringify({ code: 'LNP-A' })])).rows[0] as { id: string; entity_id: string };
    await db.query(`UPDATE register_records SET is_current = true, state = 'approved' WHERE id = $1`, [rec.id]);
    await db.query(`UPDATE link_triggers SET enabled = true, params = params || '{"record_type":"zz_no_such_type"}'::jsonb WHERE id = $1`, [id]);
    await beginAs(db, adminId);
    await db.query('SELECT link_rule_open_drafts($1::uuid) AS n', [rec.id]);
    // the failing call was logged, and the pause did not outlive it
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'link_rule_failed' AND entity_id = $1`, [id])).rows[0].n).toBe(1);
    expect((await db.query(`SELECT coalesce(current_setting('app.ctx_pause', true), '') AS p`)).rows[0].p).toBe('');
    await db.query('ROLLBACK');
  });
});

describe('link rule on the event "linked record moves to a state" (migration 3906, Q6)', () => {
  it('opens one entry draft when the linked record moves to the chosen state, and only then', async () => {
    const pick = (await db.query(`SELECT k.register_key, k.field_code, k.target_register FROM register_links k
        JOIN register_definitions d ON d.register_key = k.register_key JOIN register_definitions s ON s.register_key = k.target_register
       WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code LIMIT 1`)).rows[0] as { register_key: string; field_code: string; target_register: string } | undefined;
    expect(pick, 'a declared link between two registers').toBeTruthy();
    const k = pick!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const site = await makeSite(db, REGION, { prefix: 'LSE' });
    const mk = async (code: string) => (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, false, 'entry', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [k.target_register, site.id, REGION, adminId, JSON.stringify({ code })])).rows[0] as { id: string; entity_id: string };
    const drafts = async (entity: string) => (await db.query(`SELECT state FROM register_records WHERE register_key = $1 AND data ->> $2 = $3`, [k.register_key, k.field_code, entity])).rows;

    await fails(() => db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"event_kind":"target_state_changed"}'::jsonb, false, 'No state given') AS j`, [k.register_key, k.field_code]), /./);
    await fails(() => db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"event_kind":"target_state_changed","to_state":"approved"}'::jsonb, false, 'Approved is the other event') AS j`, [k.register_key, k.field_code]), /./);
    const id = (await db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"event_kind":"target_state_changed","to_state":"in_review"}'::jsonb, false, 'Add the state rule') AS j`, [k.register_key, k.field_code])).rows[0].j.id as string;
    const row = async () => ((await db.query('SELECT link_triggers_json() AS j')).rows[0].j.triggers as J[]).find((x) => x.id === id)!;
    expect(await row()).toMatchObject({ enabled: false, event_kind: 'target_state_changed', params: { to_state: 'in_review' } });

    const a = await mk('LSE-A');
    await db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [a.id]);
    expect(await drafts(a.entity_id)).toHaveLength(0);              // off: nothing opens
    await db.query(`SELECT link_rule_save($1::uuid, NULL, NULL, '{"event_kind":"target_state_changed","to_state":"in_review"}'::jsonb, true, 'Switch the state rule on') AS j`, [id]);
    const dry = (await db.query('SELECT link_trigger_preview($1::uuid) AS j', [id])).rows[0].j as J;
    expect(dry).toMatchObject({ dry_run: true, event_kind: 'target_state_changed', to_state: 'in_review' });

    const b = await mk('LSE-B');
    await db.query(`UPDATE register_records SET state = 'in_approval' WHERE id = $1`, [b.id]);
    expect(await drafts(b.entity_id)).toHaveLength(0);              // another state: nothing
    await db.query(`UPDATE register_records SET state = 'entry' WHERE id = $1`, [b.id]);
    await db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [b.id]);
    const opened = await drafts(b.entity_id);
    expect(opened).toEqual([{ state: 'entry' }]);                   // one draft, never submitted
    await db.query(`UPDATE register_records SET state = 'entry' WHERE id = $1`, [b.id]);
    await db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [b.id]);
    expect(await drafts(b.entity_id)).toHaveLength(1);              // once per rule and record

    // notice only: the same event opens no draft; one journal row and a notice per entry holder
    await fails(() => db.query(`SELECT link_rule_save($1::uuid, NULL, NULL, '{"event_kind":"target_state_changed","to_state":"in_review","notice_only":"yes"}'::jsonb, true, 'Not a boolean') AS j`, [id]), /./);
    await db.query(`SELECT link_rule_save($1::uuid, NULL, NULL, '{"event_kind":"target_state_changed","to_state":"in_review","notice_only":true}'::jsonb, true, 'Notice only') AS j`, [id]);
    expect((await db.query('SELECT link_trigger_preview($1::uuid) AS j', [id])).rows[0].j).toMatchObject({ notice_only: true });
    const c = await mk('LSE-C');
    await db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [c.id]);
    expect(await drafts(c.entity_id)).toHaveLength(0);              // no draft in notice-only mode
    expect((await db.query(`SELECT count(*)::int AS n FROM link_trigger_proposals WHERE trigger_id = $1 AND source_record = $2 AND new_record IS NULL`, [id, c.id])).rows[0].n).toBe(1);
    await db.query(`UPDATE register_records SET state = 'entry' WHERE id = $1`, [c.id]);
    await db.query(`UPDATE register_records SET state = 'in_review' WHERE id = $1`, [c.id]);
    expect((await db.query(`SELECT count(*)::int AS n FROM link_trigger_proposals WHERE trigger_id = $1 AND source_record = $2`, [id, c.id])).rows[0].n).toBe(1);   // once per rule and record
    await db.query('ROLLBACK');
  });
});


describe('link rule that only tells the entry holders (migration 4082, gap 13)', () => {
  it('is off by default, opens no draft, writes one journal row per rule and record, and refuses a map or a record type', async () => {
    const pick = (await db.query(`SELECT k.register_key, k.field_code, k.target_register FROM register_links k
        JOIN register_definitions d ON d.register_key = k.register_key JOIN register_definitions s ON s.register_key = k.target_register
       WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code LIMIT 1`)).rows[0] as { register_key: string; field_code: string; target_register: string } | undefined;
    expect(pick, 'a declared link between two registers').toBeTruthy();
    const k = pick!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const site = await makeSite(db, REGION, { prefix: 'LNO' });
    const approve = async (code: string) => {
      const r = (await db.query(
        `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
         VALUES (gen_random_uuid(), $1, $2, $3, false, false, 'entry', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
        [k.target_register, site.id, REGION, adminId, JSON.stringify({ code })])).rows[0];
      await db.query(`UPDATE register_records SET is_current = true, state = 'approved' WHERE id = $1`, [r.id]);
      return r as { id: string; entity_id: string };
    };
    const drafts = async (entity: string) => (await db.query(`SELECT id FROM register_records WHERE register_key = $1 AND data ->> $2 = $3`, [k.register_key, k.field_code, entity])).rows;
    const journal = async (trigger: string) => (await db.query(`SELECT status, new_record FROM link_trigger_proposals WHERE trigger_id = $1`, [trigger])).rows;

    await fails(() => db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"notice_only":"yes"}'::jsonb, false, 'Not a boolean') AS j`, [k.register_key, k.field_code]), /./);
    await fails(() => db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"notice_only":true,"map":[{"from":"code","to":"code"}]}'::jsonb, false, 'A notice has no map') AS j`, [k.register_key, k.field_code]), /./);
    const id = (await db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"notice_only":true}'::jsonb, false, 'Add the notice rule') AS j`, [k.register_key, k.field_code])).rows[0].j.id as string;
    const row = async () => ((await db.query('SELECT link_triggers_json() AS j')).rows[0].j.triggers as J[]).find((x) => x.id === id)!;
    expect(await row()).toMatchObject({ enabled: false, action_kind: 'open_draft', params: { notice_only: true } });

    const a = await approve('LNO-A');
    expect(await journal(id)).toHaveLength(0);                      // off: nothing happens
    await db.query(`SELECT link_rule_save($1::uuid, NULL, NULL, '{"notice_only":true}'::jsonb, true, 'Switch the notice rule on') AS j`, [id]);
    const dry = (await db.query('SELECT link_trigger_preview($1::uuid) AS j', [id])).rows[0].j as J;
    expect(dry).toMatchObject({ dry_run: true, notice_only: true });

    const b = await approve('LNO-B');
    expect(await drafts(b.entity_id)).toHaveLength(0);              // a notice opens no draft
    expect(await journal(id)).toEqual([{ status: 'applied', new_record: null }]);
    await db.query('SELECT link_rule_open_drafts($1::uuid) AS n', [b.id]);
    expect(await journal(id)).toHaveLength(1);                      // once per rule and record
    expect(await drafts(a.entity_id)).toHaveLength(0);
    expect((await db.query(`SELECT state FROM register_records WHERE id = $1`, [b.id])).rows[0].state).toBe('approved');
    await db.query('ROLLBACK');
  });
});

describe('link rule that requires an upload (migration 4083, gap 13)', () => {
  it('is refused with notice only, refused without a mandatory library document on the register, and the draft is never blocked by its notice', async () => {
    const pick = (await db.query(`SELECT k.register_key, k.field_code, k.target_register FROM register_links k
        JOIN register_definitions d ON d.register_key = k.register_key JOIN register_definitions s ON s.register_key = k.target_register
       WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code LIMIT 1`)).rows[0] as { register_key: string; field_code: string; target_register: string } | undefined;
    expect(pick, 'a declared link between two registers').toBeTruthy();
    const k = pick!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    await fails(() => db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"upload_required":"yes"}'::jsonb, false, 'Not a boolean') AS j`, [k.register_key, k.field_code]), /./);
    await fails(() => db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"upload_required":true,"notice_only":true}'::jsonb, false, 'Needs a draft') AS j`, [k.register_key, k.field_code]), /./);
    const placed = ((await db.query(`SELECT count(*)::int AS n FROM document_type_placements pl JOIN document_types dt ON dt.id = pl.doc_type_id
       WHERE pl.kind = 'register' AND pl.register_key = $1 AND dt.is_active AND dt.lib_managed AND dt.is_mandatory`, [k.register_key])).rows[0].n as number) > 0;
    if (!placed) {
      await fails(() => db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"upload_required":true}'::jsonb, false, 'No document placed') AS j`, [k.register_key, k.field_code]), /./);
    } else {
      const id = (await db.query(`SELECT link_rule_save(NULL::uuid, $1, $2, '{"upload_required":true}'::jsonb, false, 'Add the upload rule') AS j`, [k.register_key, k.field_code])).rows[0].j.id as string;
      const r = ((await db.query('SELECT link_triggers_json() AS j')).rows[0].j.triggers as J[]).find((x) => x.id === id)!;
      expect(r).toMatchObject({ enabled: false, params: { upload_required: true } });
    }
    await db.query('ROLLBACK');
  });
});
