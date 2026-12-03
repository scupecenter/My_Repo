import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';
import { makeSite, makeTask } from './wf-helpers';

/**
 * Migration 4088 (TRG-PROP-3): a task completed or overdue opens work - a notice or a register draft, never a submitted or approved record. A rule starts off;
 * one fire per rule and task ever (a second run adds none); the dry run writes nothing; every change and every fire is audited. Everything runs in a
 * rolled-back transaction.
 */
const REGION = 7;
let db: PgClient;
let adminId: string;
let plainId: string;
type J = Record<string, any>;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
  plainId = (await makeUser(db)).id;
});
afterAll(async () => { await db.end(); });

describe('task trigger rules', () => {
  it('validates, fires once per rule and task on completion and on the overdue sweep, and previews without writing', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const fails = async (run: () => Promise<unknown>, re: RegExp) => { await db.query('SAVEPOINT s'); await expect(run()).rejects.toThrow(re); await db.query('ROLLBACK TO s'); };
    const site = await makeSite(db, REGION, { prefix: 'TTR' });
    const tdef = (await db.query(`SELECT td.id, td.name_en FROM task_definitions td JOIN workflow_definitions w ON w.id = td.workflow_id AND w.version = 1 WHERE td.code = 'A1'`)).rows[0];
    expect(tdef, 'the seeded A1 task definition').toBeTruthy();
    const reg = (await db.query(`SELECT f.register_key, f.code FROM register_fields f JOIN register_definitions d ON d.register_key = f.register_key AND d.is_active
       WHERE f.field_type = 'date' AND NOT f.derived ORDER BY f.register_key, f.code LIMIT 1`)).rows[0] as { register_key: string; code: string };
    expect(reg, 'an active register with a date field').toBeTruthy();

    const save = (id: string | null, b: J) => db.query(
      `SELECT task_trigger_rule_save($1::uuid, $2, $3, $4::uuid, $5, $6, $7::jsonb, $8, $9, $10::int, $11::bool, $12) AS j`,
      [id, b.event_kind, b.action_kind, b.task_def_id ?? null, b.target_register ?? null, b.record_type ?? '', JSON.stringify(b.map ?? []),
       b.audience ?? 'ball_in_court', b.message ?? '', b.daily_cap ?? null, b.enabled ?? null, b.reason]);

    // validations
    await fails(() => save(null, { event_kind: 'task_completed', action_kind: 'notify', reason: 'x' }), /validation_failed/);
    await fails(() => save(null, { event_kind: 'nope', action_kind: 'notify', reason: 'a valid reason' }), /validation_failed/);
    await fails(() => save(null, { event_kind: 'task_completed', action_kind: 'open_draft', reason: 'a valid reason' }), /target_register/);
    await fails(() => save(null, { event_kind: 'task_completed', action_kind: 'open_draft', target_register: reg.register_key, map: [{ from: 'state', to: reg.code }], reason: 'a valid reason' }), /task_def_title, due_date, actual_date/);
    await fails(() => save(null, { event_kind: 'task_completed', action_kind: 'notify', map: [{ from: 'due_date', to: 'x' }], reason: 'a valid reason' }), /no field map/);

    // a completed-notify rule for A1 tasks, telling the ball-in-court holder; starts off
    const rid = (await save(null, { event_kind: 'task_completed', action_kind: 'notify', task_def_id: tdef.id, message: 'A1 done, open the next step', reason: 'Open work when A1 completes' })).rows[0].j.id as string;
    const rules = async () => ((await db.query('SELECT task_trigger_rules_json() AS j')).rows[0].j.rules as J[]).filter((x) => x.id === rid);
    expect((await rules())[0]!.enabled).toBe(false);

    const task1 = await makeTask(db, site, 'A1', 'open', { dueDate: '2020-01-01' });
    await db.query('UPDATE task_instances SET ball_in_court_user_id = $1 WHERE id = $2', [adminId, task1]);

    // disabled: the completion fold does not fire
    await db.query(`UPDATE task_instances SET state = 'approved'::"TaskState", approved_date = now() WHERE id = $1`, [task1]);
    expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'task_trigger' AND task_id = $1`, [task1])).rows[0].n).toBe(0);

    // enable; a second task completes and the fold fires once
    await save(rid, { event_kind: 'task_completed', action_kind: 'notify', task_def_id: tdef.id, message: 'A1 done, open the next step', enabled: true, reason: 'Switch the rule on' });
    const task2 = await makeTask(db, site, 'A1', 'open');
    await db.query('UPDATE task_instances SET ball_in_court_user_id = $1 WHERE id = $2', [adminId, task2]);
    await db.query(`UPDATE task_instances SET state = 'approved'::"TaskState", approved_date = now() WHERE id = $1`, [task2]);
    const notes = await db.query(`SELECT * FROM notifications WHERE kind = 'task_trigger' AND task_id = $1 AND user_id = $2`, [task2, adminId]);
    expect(notes.rows).toHaveLength(1);
    expect(notes.rows[0].body).toContain('A1 done');
    // idempotent: a direct re-call adds nothing, and the fire is audited
    expect((await db.query('SELECT task_trigger_task_done($1::uuid) AS n', [task2])).rows[0].n).toBe(0);
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'task_trigger_rule_fired' AND entity_id = $1`, [rid])).rows[0].n).toBe(1);

    // the overdue sweep opens a draft with the due date copied, once per task
    const task3 = await makeTask(db, site, 'A1', 'open', { dueDate: '2020-01-01' });
    const rid2 = (await save(null, { event_kind: 'task_overdue', action_kind: 'open_draft', target_register: reg.register_key, map: [{ from: 'due_date', to: reg.code }], enabled: true, reason: 'Open a follow-up draft when overdue' })).rows[0].j.id as string;
    const before = (await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = $1 AND state = 'entry'`, [reg.register_key])).rows[0].n;
    const dry = (await db.query('SELECT task_trigger_preview($1::uuid) AS j', [rid2])).rows[0].j as J;
    expect(dry.dry_run).toBe(true);
    expect((dry.items as J[]).some((x) => x.task_id === task3 && x.already_fired === false)).toBe(true);
    expect((dry.items as J[]).some((x) => x.task_id === task1)).toBe(false);    // approved tasks are not overdue candidates
    expect((await db.query('SELECT count(*)::int AS n FROM task_trigger_events WHERE rule_id = $1', [rid2])).rows[0].n).toBe(0);   // the dry run wrote nothing
    await db.query('SELECT task_trigger_rules_run() AS n');
    const after = (await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = $1 AND state = 'entry'`, [reg.register_key])).rows[0].n;
    expect(after).toBeGreaterThan(before);
    const fired2 = (await db.query('SELECT count(*)::int AS n FROM task_trigger_events WHERE rule_id = $1', [rid2])).rows[0].n;
    expect(fired2).toBeGreaterThanOrEqual(1);
    await db.query('SELECT task_trigger_rules_run() AS n');
    expect((await db.query('SELECT count(*)::int AS n FROM task_trigger_events WHERE rule_id = $1', [rid2])).rows[0].n).toBe(fired2);   // the second run adds none

    // a non-admin is refused
    await beginAs(db, plainId);
    await fails(() => db.query('SELECT task_trigger_rules_json() AS j'), /admin|forbidden|denied/i);
    await db.query('ROLLBACK');
  }, 60_000);
});
