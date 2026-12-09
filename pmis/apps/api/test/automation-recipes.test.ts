import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, startApp, superDb } from './helpers';
import { PROC, approveAll, createRec, patch, team } from './reg-helpers';

/**
 * Migration 4240 (I-1): user-configurable no-code automations. A recipe is a trigger (record created / field changed / status entered /
 * scheduled) plus actions (assign, set_field, notify execute now; set_status, comment, create_task, create_record, webhook are validated
 * and stored, executed in phase 2 — the plan doc). The row trigger fires early so a set_field is still seen by the link check, the
 * computed fields and the validation of the same save; mutations apply only while the record is in entry/in_review (an approved record is
 * never rewritten in place). The scheduled recipes run through automation_recipes_run() (the daily job step).
 */
const REGION = 7;
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

const recipe = (over: Record<string, unknown> = {}) => ({
  name: 'Auto assign + stamp',
  register_key: 'procurement',
  trigger_event: 'record_created',
  actions: [
    { kind: 'assign', user_id: adminId },
    { kind: 'set_field', field: 'remark', value: 'auto: created by recipe' },
    { kind: 'notify', target: { user_id: adminId }, title: 'A procurement record was created', body: 'Recipe fired.' },
  ],
  enabled: true,
  ...over,
});

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('automation recipes (4240)', () => {
  it('validates a recipe, fires assign + set_field + notify on create, and skips mutations on an approved record', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    await db.query('BEGIN');
    await beginAs(db, adminId);
    try {
      const fails = async (run: () => Promise<unknown>, re: RegExp) => {
        await db.query('SAVEPOINT s');
        await expect(run()).rejects.toThrow(re);
        await db.query('ROLLBACK TO s');
      };
      // validation: an unknown action kind and a set_field on a derived field are refused
      await fails(
        () => db.query(`SELECT automation_recipe_save(NULL::uuid, $1::jsonb, 'test', true)`, [JSON.stringify(recipe({ actions: [{ kind: 'teleport' }] }))]),
        /validation_failed/,
      );
      await fails(
        () => db.query(`SELECT automation_recipe_save(NULL::uuid, $1::jsonb, 'test', true)`, [
          JSON.stringify(recipe({ actions: [{ kind: 'set_field', field: 'procurement_contractor', value: 'x' }] })),
        ]),
        /validation_failed/,
      );
      const saved = (await db.query(`SELECT automation_recipe_save(NULL::uuid, $1::jsonb, 'test', true) AS j`, [JSON.stringify(recipe())])).rows[0].j as J;
      const recipeId = saved.id as string;
      expect(recipeId).toMatch(/^[0-9a-f-]{36}$/);
      const listed = (await db.query('SELECT automation_recipes_json() AS j')).rows[0].j as J;
      expect((listed.recipes as J[]).map((r) => r.id)).toContain(recipeId);
      expect((listed.registers as J[]).some((r) => r.register_key === 'procurement')).toBe(true);
      const dry = (await db.query('SELECT automation_recipe_preview($1::uuid) AS j', [recipeId])).rows[0].j as J;
      expect(dry.dry_run).toBe(true);
      expect(dry.executed_now).toEqual(expect.arrayContaining(['assign', 'set_field', 'notify']));
      expect((await db.query(`SELECT count(*)::int AS n FROM automation_runs WHERE recipe_id = $1`, [recipeId])).rows[0].n).toBe(0);

      // the save door refuses without a reason and without the admin right (the API enforces the same)
      await fails(() => db.query(`SELECT automation_recipe_save(NULL::uuid, $1::jsonb, 'x', true)`, [JSON.stringify(recipe())]), /./);
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }

    // create a record through the API: the trigger assigns, stamps and notifies
    const rec = await createRec(t, { ...PROC, pr_no: 'PR-AUTO1' });
    expect(rec.ball_in_court_user_id).toBe(adminId);
    expect(rec.data.remark).toBe('auto: created by recipe');
    const runs = (await db.query(`SELECT * FROM automation_runs WHERE record_id = $1 ORDER BY created_at`, [rec.id])).rows;
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe('fired');
    expect(runs[0].detail.applied.map((a: J) => a.kind)).toEqual(expect.arrayContaining(['assign', 'set_field', 'notify']));
    const notes = (await db.query(`SELECT * FROM notifications WHERE user_id = $1 AND kind = 'automation' AND link = $2`, [adminId, `/registers/procurement/records/${rec.id}`])).rows;
    expect(notes).toHaveLength(1);

    // a second save that changes nothing fires nothing
    await db.query(`UPDATE register_records SET updated_at = now() WHERE id = $1`, [rec.id]);
    expect((await db.query(`SELECT count(*)::int AS n FROM automation_runs WHERE record_id = $1`, [rec.id])).rows[0].n).toBe(1);

    // field_changed: a recipe on remark stamps order_status; the change is seen by the same save
    await db.query('BEGIN');
    await beginAs(db, adminId);
    try {
      const changed = (await db.query(`SELECT automation_recipe_save(NULL::uuid, $1::jsonb, 'test', true) AS j`, [
        JSON.stringify(recipe({ name: 'Stamp on remark', trigger_event: 'field_changed', trigger_field: 'remark', actions: [{ kind: 'set_field', field: 'order_status', value: 'Closed' }] })),
      ])).rows[0].j as J;
      expect(changed.id).toBeTruthy();
      await db.query('COMMIT');
      var changedId = changed.id as string;
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
    const patched = await patch(t.entry.api, 'procurement', rec.id, rec.version, { data: { remark: 'edited by hand' } });
    expect(patched.status).toBe(200);
    expect((patched.body as J).data.order_status).toBe('Closed');
    expect((patched.body as J).data.remark).toBe('edited by hand');

    // an approved record is never rewritten in place: a status_entered -> approved recipe fires on approval,
    // its set_field is skipped and the run is logged as skipped
    await db.query('BEGIN');
    await beginAs(db, adminId);
    let enteredId: string;
    try {
      const entered = (await db.query(`SELECT automation_recipe_save(NULL::uuid, $1::jsonb, 'test', true) AS j`, [
        JSON.stringify(recipe({ name: 'Stamp on approval', trigger_event: 'status_entered', trigger_value: 'approved', actions: [{ kind: 'set_field', field: 'remark', value: 'should not land' }] })),
      ])).rows[0].j as J;
      enteredId = entered.id as string;
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
    const approved = await approveAll(t, rec.id, (patched.body as J).version);
    expect(approved.state).toBe('approved');
    expect(approved.data.remark).toBe('edited by hand');
    const skipped = (await db.query(
      `SELECT * FROM automation_runs WHERE recipe_id = $1 AND record_id = $2 AND status = 'skipped'`, [enteredId, rec.id])).rows;
    expect(skipped).toHaveLength(1);
    expect(JSON.stringify(skipped[0].detail)).toContain('record_not_mutable');

    await db.query(`DELETE FROM automation_runs WHERE recipe_id IN ($1, $2, $3)`, [runs[0].recipe_id, changedId, enteredId]);
    await db.query(`DELETE FROM automation_recipes WHERE id IN ($1, $2, $3)`, [runs[0].recipe_id, changedId, enteredId]);
    await db.query(`DELETE FROM notifications WHERE user_id = $1 AND kind = 'automation'`, [adminId]);
  });

  it('runs scheduled recipes once per interval and then not again until the interval passes', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const rec = await createRec(t, { ...PROC, pr_no: 'PR-AUTO2' });
    await db.query('BEGIN');
    await beginAs(db, adminId);
    try {
      const saved = (await db.query(`SELECT automation_recipe_save(NULL::uuid, $1::jsonb, 'test', true) AS j`, [
        JSON.stringify(recipe({
          name: 'Daily stamp',
          trigger_event: 'scheduled',
          schedule_every_hours: 24,
          trigger_filter: { field: 'pr_no', op: 'eq', value: 'PR-AUTO2' },
          actions: [{ kind: 'set_field', field: 'remark', value: 'auto: daily' }],
        })),
      ])).rows[0].j as J;
      await beginAs(db, adminId, { via: 'job', jobName: 'automation_recipes' });
      const first = Number((await db.query('SELECT automation_recipes_run() AS n')).rows[0].n);
      expect(first).toBeGreaterThanOrEqual(1);
      const after = (await db.query(`SELECT data ->> 'remark' AS remark FROM register_records WHERE id = $1`, [rec.id])).rows[0].remark;
      expect(after).toBe('auto: daily');
      const second = Number((await db.query('SELECT automation_recipes_run() AS n')).rows[0].n);
      expect(second).toBe(0);
      await db.query(`DELETE FROM automation_runs WHERE recipe_id = $1`, [saved.id]);
      await db.query(`DELETE FROM automation_recipes WHERE id = $1`, [saved.id]);
      await db.query('COMMIT');
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  });
});

describe('automation_recipes_run door proof', () => {
  it('requires the signed automation_recipes job with the IS DISTINCT FROM form', async () => {
    const d = await superDb();
    try {
      const src = (await d.query(`SELECT prosrc FROM pg_proc WHERE proname = 'automation_recipes_run'`)).rows[0].prosrc as string;
      expect(src).toContain(`public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_recipes'`);
      expect(src).not.toContain(`->> 'job_name'`);
    } finally {
      await d.end();
    }
  });
});
