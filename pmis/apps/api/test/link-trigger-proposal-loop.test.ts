import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';
import { regCell } from './reg-helpers';

/**
 * Migration 99964 (link-trigger proposal loop closure), after #4376/9919
 * (steering mirror) and the OPS-01 echo guard of #4380: editing a source
 * record creates a proposal WITHOUT touching the approved target; the
 * proposal shows in the caller's inbox and behind steering_*; applying it
 * creates the new version and emits exactly ONE deduped Outbox event; a
 * second run proposes nothing again (no echo) and a second close fails.
 * Everything runs in a rolled-back transaction.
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

describe('link-trigger proposal loop (99964)', () => {
  it('proposes without touching the approved record, mirrors to steering, applies with exactly one Outbox event and no echo', async () => {
    expect(pair, 'a declared link with two date or list fields').toBeTruthy();
    const p = pair!;
    await db.query('BEGIN');
    await beginAs(db, adminId);
    // the approver is the entry holder of the target register in this region,
    // so creating the new entry version passes the scope entry guard
    await regCell(db, p.target_register, REGION, 'entry', { user: [adminId] });
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const site = await makeSite(db, REGION, { prefix: 'LPL' });
    const ins = (key: string, data: Record<string, unknown>) => db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
       VALUES (gen_random_uuid(), $1, $2, $3, false, true, 'approved', 1, 3, 0, $4, $5::jsonb) RETURNING id, entity_id`,
      [key, site.id, REGION, adminId, JSON.stringify(data)]);
    const target = (await ins(p.target_register, { code: 'LPL-T1', [p.target_field]: 'old' })).rows[0];
    const source = (await ins(p.register_key, { code: 'LPL-S1', [p.field_code]: target.entity_id, [p.source_field]: 'new' })).rows[0];
    expect(source.id).toBeTruthy();

    // the one Outbox door is on for this transaction only
    await db.query(`UPDATE settings SET value = value || '{"enabled":true,"event_intake":true,"outbox":true}'::jsonb WHERE key = 'automation.orchestration'`);

    await db.query('SELECT link_trigger_save(NULL::uuid, $1, $2, $3, $4, true, $5) AS j', [p.register_key, p.field_code, p.source_field, p.target_field, 'Add the loop test trigger']);
    await db.query('SELECT link_triggers_run() AS n');

    const proposals = async () => ((await db.query(`SELECT link_trigger_proposals_json('all') AS j`)).rows[0].j as J[]).filter((x) => x.target_record === target.id);
    const open = await proposals();
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ status: 'open', before: 'old', after: 'new', target_field: p.target_field });

    // the approved target record was NOT touched
    const tgt = (await db.query('SELECT state, data FROM register_records WHERE id = $1', [target.id])).rows[0];
    expect(tgt.state).toBe('approved');
    expect(tgt.data[p.target_field]).toBe('old');

    // steering inbox: mirrored submission in pmo_review, no decision yet
    const link1 = (await db.query(
      `SELECT l.submission_id, l.decision_id, s.stage, s.origin_source FROM steering_proposal_links l
         JOIN steering_submissions s ON s.id = l.submission_id
        WHERE l.source_table = 'link_trigger_proposals' AND l.source_id = $1`, [open[0]!.id])).rows[0];
    expect(link1).toBeTruthy();
    expect(link1.stage).toBe('pmo_review');
    expect(link1.decision_id).toBeNull();

    // apply: the new version in entry, superseding the target, carrying the
    // proposed value, made by the approver (what RegistersService does)
    const made = (await db.query(
      `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, supersedes_id, version_no, data)
       VALUES ($1, $2, $3, $4, false, false, 'entry', 1, 3, 0, $5, $6,
               (SELECT coalesce(max(version_no), 0) + 1 FROM register_records WHERE entity_id = $1), $7::jsonb) RETURNING id`,
      [target.entity_id, p.target_register, site.id, REGION, adminId, target.id,
       JSON.stringify({ code: 'LPL-T1', [p.target_field]: 'new' })])).rows[0];
    await db.query(`SELECT link_trigger_proposal_close($1::uuid, 'applied'::text, $2::uuid) AS j`, [open[0]!.id, made.id]);
    expect((await proposals())[0]!.status).toBe('applied');

    // exactly one Outbox event, deduped by the proposal, envelope stamped
    const events = (await db.query(
      `SELECT dedupe_key, source, event, subject FROM automation_event_outbox WHERE dedupe_key = $1`,
      [`link_trigger_proposal:${open[0]!.id}:applied`])).rows;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ source: 'link_trigger', event: 'proposal_applied' });
    expect(events[0].subject).toMatchObject({
      proposal_id: open[0]!.id, record_id: made.id, origin_actor: 'link_trigger',
      actor: adminId, correlation_id: open[0]!.id, hop_depth: 0,
    });

    // steering decision mirrored as approved
    const link2 = (await db.query(
      `SELECT s.stage, d.outcome FROM steering_proposal_links l
         JOIN steering_submissions s ON s.id = l.submission_id
         LEFT JOIN steering_decisions d ON d.id = l.decision_id
        WHERE l.source_table = 'link_trigger_proposals' AND l.source_id = $1`, [open[0]!.id])).rows[0];
    expect(link2.stage).toBe('decided');
    expect(link2.outcome).toBe('approved');

    // no echo: a second close fails, a second run proposes nothing, and the
    // event count stays one
    await fails(() => db.query(`SELECT link_trigger_proposal_close($1::uuid, 'applied'::text, $2::uuid)`, [open[0]!.id, made.id]), /./);
    await db.query('SELECT link_triggers_run() AS n');
    expect(await proposals()).toHaveLength(1);
    const again = (await db.query(
      `SELECT count(*)::int AS n FROM automation_event_outbox WHERE dedupe_key = $1`,
      [`link_trigger_proposal:${open[0]!.id}:applied`])).rows[0].n;
    expect(again).toBe(1);
    await db.query('ROLLBACK');
  });
});
