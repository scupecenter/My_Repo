import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';
import { regCell } from './reg-helpers';

/**
 * Migration 0629 (cross-module link triggers): a trigger only PROPOSES. Off by default; the dry run writes nothing; the run writes one proposal per trigger and
 * source version (a second run adds none); a proposal is closed once, by an admin of settings or an entry holder. Everything runs in a rolled-back transaction.
 * Migration 4277 (F3): the run notifies once per proposal — a second proposal to the same holder is not swallowed by the first unread one.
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
  it('notifies once per proposal: a second proposal to the same holder is not swallowed by the first unread one (F3, 4277)', async () => {
    expect(pair, 'a declared link with two date or list fields').toBeTruthy();
    const p = pair!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    // the admin is the entry holder of the target register in this region, so the run notifies them
    await regCell(db, p.target_register, REGION, 'entry', { user: [adminId] });
    const site = await makeSite(db, REGION, { prefix: 'LTN' });
    const ins = (key: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'approved', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, adminId, JSON.stringify(data)]);
    const notes = async () => ((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'alert_rule' AND link = '/link-proposals' AND title = 'Proposed update from a linked record' AND read_at IS NULL`, [adminId])).rows[0].n as number);
    const before = await notes();
    const t1 = (await ins(p.target_register, { code: 'LTN-T1', [p.target_field]: 'old1' })).rows[0];
    const s1 = (await ins(p.register_key, { code: 'LTN-S1', [p.field_code]: t1.entity_id, [p.source_field]: 'new1' })).rows[0];
    const t2 = (await ins(p.target_register, { code: 'LTN-T2', [p.target_field]: 'old2' })).rows[0];
    const s2 = (await ins(p.register_key, { code: 'LTN-S2', [p.field_code]: t2.entity_id, [p.source_field]: 'new2' })).rows[0];
    await db.query('SELECT link_trigger_save(NULL::uuid, $1, $2, $3, $4, true, $5) AS j', [p.register_key, p.field_code, p.source_field, p.target_field, 'Add the F3 test trigger']);
    await db.query('SELECT link_triggers_run() AS n');
    expect(await notes()).toBe(before + 2);   // one notification per proposal — the second is not swallowed by the first
    await db.query('SELECT link_triggers_run() AS n');
    expect(await notes()).toBe(before + 2);   // a second run notifies nobody again
    expect(s1.id).toBeTruthy();
    expect(s2.id).toBeTruthy();
    await db.query('ROLLBACK');
  });
});
