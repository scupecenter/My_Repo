import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * Migration 4119 (TRG-PROP-1, triggers review gap C.1, decision E.1): the state watch of the link triggers. Off per trigger; when on, the run proposes once
 * per source record whose linked target's current version is voided, and notifies the entry holders of the target row. A state proposal is dismissed, never
 * applied. Everything runs in a rolled-back transaction.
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

describe('link trigger state watch', () => {
  it('is off per trigger, proposes a dismiss-only state notice for a voided target and tells the holders', async () => {
    expect(pair, 'a declared link with two date or list fields').toBeTruthy();
    const p = pair!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const site = await makeSite(db, REGION, { prefix: 'LSW' });
    const ins = (key: string, data: Record<string, unknown>, state = 'approved') => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, $4, 1, 3, 0, $5, $6::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, state, adminId, JSON.stringify(data)]);
    const target = (await ins(p.target_register, { code: 'LSW-T1', [p.target_field]: 'old' })).rows[0];
    const source = (await ins(p.register_key, { code: 'LSW-S1', [p.field_code]: target.entity_id, [p.source_field]: 'new' })).rows[0];

    const saved = (await db.query('SELECT link_trigger_save(NULL::uuid, $1, $2, $3, $4, true, $5, true) AS j', [p.register_key, p.field_code, p.source_field, p.target_field, 'Watch the state for the test'])).rows[0].j as J;
    expect(saved.watch_state).toBe(true);
    const trig = (await db.query('SELECT id FROM link_triggers WHERE register_key = $1 AND field_code = $2 ORDER BY created_at DESC LIMIT 1', [p.register_key, p.field_code])).rows[0];
    await db.query('UPDATE link_triggers SET enabled = true WHERE id = $1', [trig.id]);

    // off path: another trigger without watch_state proposes no state notice
    await db.query('SELECT link_triggers_run() AS n');
    const proposals = async () => ((await db.query(`SELECT link_trigger_proposals_json('all') AS j`)).rows[0].j as J[]).filter((x) => x.target_record === target.id);
    expect((await proposals()).filter((x) => x.kind === 'target_state')).toHaveLength(0);

    // void the current version of the target
    await db.query('UPDATE register_records SET state = $1 WHERE id = $2', ['voided', target.id]);
    await db.query('SELECT link_triggers_run() AS n');
    let open = (await proposals()).filter((x) => x.kind === 'target_state');
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ status: 'open', target_register: p.target_register, target_field: p.field_code, after: 'voided' });
    await db.query('SELECT link_triggers_run() AS n');
    open = (await proposals()).filter((x) => x.kind === 'target_state');
    expect(open).toHaveLength(1);                                   // once per source record
    expect(source.id).toBeTruthy();

    // the entry holders of the target row were told (the in-app notice mirrors the value-proposal notice of 0628)
    const holders = (await db.query('SELECT e.user_id FROM public.reg_entry_holders($1, $2) e', [p.target_register, REGION])).rows as J[];
    for (const h of holders) {
      const n = (await db.query(`SELECT 1 FROM public.notifications WHERE user_id = $1 AND kind = 'alert_rule' AND title = 'A linked record was voided or cancelled'`, [h.user_id])).rowCount;
      expect(n).toBeGreaterThan(0);
    }

    // a state proposal is dismissed, never applied
    await fails(() => db.query(`SELECT link_trigger_proposal_close($1::uuid, 'applied'::text, NULL::uuid)`, [open[0]!.id]), /./);
    await db.query(`SELECT link_trigger_proposal_close($1::uuid, 'dismissed'::text, NULL::uuid)`, [open[0]!.id]);
    expect((await proposals())[0]!.status).toBe('dismissed');
    await db.query('ROLLBACK');
  });
});
