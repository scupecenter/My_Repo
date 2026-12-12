import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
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

  it('guards the run: sham_app has EXECUTE but a direct call outside the change trigger is refused', async () => {
    // 8856 (role repair) copies pmis_app's grants to sham_app and then revokes them from pmis_app, so the app role
    // that holds EXECUTE on link_triggers_run_record is sham_app, not pmis_app.
    await db.query('SET ROLE sham_app');
    try {
      await expect(db.query(`SELECT link_triggers_run_record('00000000-0000-0000-0000-000000000000'::uuid)`)).rejects.toThrow(/trigger context required/);
    } finally {
      await db.query('RESET ROLE');
    }
  });

  it('proposes at change time for a text field (5068: F1+F2), without the daily run', async () => {
    const pick = await db.query(`SELECT k.register_key, k.field_code, k.target_register, s.code AS source_field, t.code AS target_field
      FROM register_links k JOIN register_fields s ON s.register_key = k.register_key AND NOT s.derived AND s.field_type = 'text' AND s.code <> k.field_code
      JOIN register_fields t ON t.register_key = k.target_register AND NOT t.derived AND t.field_type = 'text'
     WHERE k.is_active AND k.register_key <> k.target_register ORDER BY k.sort_order, k.register_key, k.field_code, s.code, t.code LIMIT 1`);
    const q = pick.rows[0];
    expect(q, 'a declared link with two text fields').toBeTruthy();
    await db.query('BEGIN');
    await beginAs(db, adminId);
    // F2: a text field is an admissible trigger field on both sides (before 5068 the save below failed).
    expect((await db.query('SELECT link_trigger_field_type($1, $2) AS t', [q.register_key, q.source_field])).rows[0].t).toBe('text');
    expect((await db.query('SELECT link_trigger_field_type($1, $2) AS t', [q.target_register, q.target_field])).rows[0].t).toBe('text');
    const site = await makeSite(db, REGION, { prefix: 'LTT' });
    const ins = (key: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'approved', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, adminId, JSON.stringify(data)]);
    await db.query('SELECT link_trigger_save(NULL::uuid, $1, $2, $3, $4, true, $5) AS j', [q.register_key, q.field_code, q.source_field, q.target_field, 'Add the text test trigger']);
    const target = (await ins(q.target_register, { code: 'LTT-T1', [q.target_field]: 'old' })).rows[0];
    // F1: inserting the approved source record proposes at once -- no link_triggers_run() call before this assertion.
    const source = (await ins(q.register_key, { code: 'LTT-S1', [q.field_code]: target.entity_id, [q.source_field]: 'new' })).rows[0];
    const proposals = async () => ((await db.query(`SELECT link_trigger_proposals_json('all') AS j`)).rows[0].j as J[]).filter((x) => x.target_record === target.id);
    const open = await proposals();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ status: 'open', before: 'old', after: 'new', target_field: q.target_field });
    expect(source.id).toBeTruthy();
    await db.query('SELECT link_triggers_run() AS n');
    expect(await proposals()).toHaveLength(1);                       // the daily run is a catch-up only; it adds none
    await db.query('ROLLBACK');
  });
});
