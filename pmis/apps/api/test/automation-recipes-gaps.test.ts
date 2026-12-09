import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, startApp, superDb } from './helpers';
import { GECOL, PROC, approveAll, approveFlex, createRec, patch, team } from './reg-helpers';
import { plainAdmin } from './wf-helpers';

/**
 * Migration 8038 (I-1 gaps): the triggers the first slice missed (a date field reaching before/after n days, a record idle n business
 * days, a missing weekly status), saved-view conditions on every trigger kind (not just the one-field filter of scheduled recipes),
 * the missing actions (suggest a field copy to a linked record, a PM draft from a schedule, a comment on the record, a notify to a Matrix
 * role or a group, EN/AR templates with placeholders) and the per-record Automations tab with the unified Settings list.
 * The row trigger and the runner still never rewrite an approved record in place; the PM draft runs in the job only.
 */
const REGION = 7;
let app: NestExpressApplication;
let db: PgClient;
let adminId: string;
type J = Record<string, any>;

let seq = 0;
const nm = () => `AUTO-GAP-${++seq}-${Date.now() % 100000}`;
const recipe = (over: Record<string, unknown> = {}) => ({
  name: nm(),
  register_key: 'procurement',
  trigger_event: 'record_created',
  actions: [{ kind: 'notify', target: { user_id: adminId }, title: `GAP ${seq}`, body: 'Recipe fired.' }],
  enabled: true,
  ...over,
});

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.query(`DELETE FROM automation_runs WHERE recipe_id IN (SELECT id FROM automation_recipes WHERE name LIKE 'AUTO-GAP-%')`);
  await db.query(`DELETE FROM automation_recipes WHERE name LIKE 'AUTO-GAP-%'`);
  await db.query(`DELETE FROM notifications WHERE user_id = $1 AND kind IN ('automation', 'automation_mail')`, [adminId]);
  await db.end();
  await app.close();
});

/** Save a recipe through the door (admin, inside a transaction) and return its id. */
const save = async (over: Record<string, unknown> = {}) => {
  await db.query('BEGIN');
  await beginAs(db, adminId);
  try {
    const saved = (await db.query(`SELECT automation_recipe_save(NULL::uuid, $1::jsonb, 'test', true) AS j`, [JSON.stringify(recipe(over))])).rows[0].j as J;
    await db.query('COMMIT');
    return saved.id as string;
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};

/** A save that must fail: the validation error, nothing written. */
const saveFails = async (over: Record<string, unknown>, re = /validation_failed/) => {
  await db.query('BEGIN');
  await beginAs(db, adminId);
  try {
    await db.query('SAVEPOINT s');
    await expect(
      db.query(`SELECT automation_recipe_save(NULL::uuid, $1::jsonb, 'test', true)`, [JSON.stringify(recipe(over))]),
    ).rejects.toThrow(re);
    await db.query('ROLLBACK TO s');
    await db.query('COMMIT');
  } catch (e) {
    await db.query('ROLLBACK');
    throw e;
  }
};

const run = async () => Number((await db.query('SELECT automation_recipes_run() AS n')).rows[0].n);
const cleanRecipe = async (id: string) => {
  await db.query(`DELETE FROM automation_runs WHERE recipe_id = $1`, [id]);
  await db.query(`DELETE FROM automation_recipes WHERE id = $1`, [id]);
};

describe('automation recipes: I-1 gaps (8038)', () => {
  it('guards the job runner: pmis_app has EXECUTE but the body needs the signed job context; the scheduler tick is off by default', async () => {
    const g = await db.query(`SELECT has_function_privilege('pmis_app', 'automation_recipes_run()', 'EXECUTE') AS app,
      has_function_privilege('public', 'automation_recipes_run()', 'EXECUTE') AS pub`);
    expect(g.rows[0].app).toBe(true);
    expect(g.rows[0].pub).toBe(false);
    await db.query('SET ROLE pmis_app');
    try {
      await expect(db.query('SELECT automation_recipes_run()')).rejects.toThrow(/job context required/);
    } finally {
      await db.query('RESET ROLE');
    }
    const reg = await db.query(`SELECT is_active, cadence FROM job_registry WHERE code = 'automation_recipes'`);
    expect(reg.rows[0]).toEqual({ is_active: false, cadence: 'daily' });
  });

  it('refuses the new triggers, conditions and actions when they are wrong', async () => {
    const lt = '00000000-0000-0000-0000-000000000001';
    await saveFails({ trigger_event: 'date_reached', trigger_days: 7, trigger_direction: 'before', actions: [{ kind: 'notify', target: 'entry_holders', title: 'x' }] });
    await saveFails({ trigger_event: 'date_reached', trigger_field: 'remark', trigger_days: 7, trigger_direction: 'before', actions: [{ kind: 'notify', target: 'entry_holders', title: 'x' }] });
    await saveFails({ trigger_event: 'date_reached', trigger_field: 'pr_date', trigger_days: 4000, trigger_direction: 'before', actions: [{ kind: 'notify', target: 'entry_holders', title: 'x' }] });
    await saveFails({ trigger_event: 'record_idle', actions: [{ kind: 'notify', target: 'entry_holders', title: 'x' }] });
    await saveFails({ trigger_event: 'record_idle', trigger_value: 'bogus_state', trigger_days: 5, actions: [{ kind: 'notify', target: 'entry_holders', title: 'x' }] });
    await saveFails({ trigger_event: 'weekly_status_missing', actions: [{ kind: 'set_field', field: 'remark', value: 'x' }] });
    await saveFails({ trigger_event: 'record_updated', trigger_conditions: { op: 'and', items: [{ field: 'nope', operator: 'is', value: 'x' }] }, actions: [{ kind: 'notify', target: 'entry_holders', title: 'x' }] });
    await saveFails({ trigger_event: 'record_updated', trigger_conditions: { op: 'and', items: [{ field: 'pr_date', operator: 'contains', value: '2026' }] }, actions: [{ kind: 'notify', target: 'entry_holders', title: 'x' }] });
    await saveFails({ actions: [{ kind: 'notify', target: { matrix_role: 'no-such-role' }, title: 'x' }] });
    await saveFails({ actions: [{ kind: 'notify', target: { group: '00000000-0000-0000-0000-000000000000' }, title: 'x' }] });
    await saveFails({ actions: [{ kind: 'propose_link_copy', link_trigger_id: lt }] });
    await saveFails({ actions: [{ kind: 'create_pm_draft', schedule_id: 'no-such-schedule' }] });
    const ok = await save({ trigger_event: 'date_reached', trigger_field: 'pr_date', trigger_days: 7, trigger_direction: 'before', actions: [{ kind: 'notify', target: 'entry_holders', title: 'x' }] });
    expect(ok).toMatch(/^[0-9a-f-]{36}$/);
    await cleanRecipe(ok);
  });

  it('fires date_reached once a day, before the date', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const d = (await db.query("SELECT (cal_today() + 7)::text AS d")).rows[0].d as string;
    const rec = await createRec(t, { ...PROC, pr_no: 'PR-AUTO-GAP-DATE', pr_date: d });
    const id = await save({
      trigger_event: 'date_reached', trigger_field: 'pr_date', trigger_days: 7, trigger_direction: 'before',
      actions: [{ kind: 'set_field', field: 'remark', value: 'due soon' }],
    });
    await run();
    expect((await db.query(`SELECT data ->> 'remark' AS r FROM register_records WHERE id = $1`, [rec.id])).rows[0].r).toBe('due soon');
    const runs = async () => (await db.query(`SELECT count(*)::int AS n FROM automation_runs WHERE recipe_id = $1 AND record_id = $2 AND event = 'date_reached'`, [id, rec.id])).rows[0].n as number;
    expect(await runs()).toBe(1);
    await run();
    expect(await runs()).toBe(1);
    await cleanRecipe(id);
  });

  it('fires record_idle on business days, to one user', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const rec = await createRec(t, { ...PROC, pr_no: 'PR-AUTO-GAP-IDLE' });
    await db.query(`UPDATE register_records SET updated_at = now() - interval '20 days' WHERE id = $1`, [rec.id]);
    const title = `Idle GAP ${Date.now()}`;
    const id = await save({
      trigger_event: 'record_idle', trigger_value: 'entry', trigger_days: 5,
      actions: [{ kind: 'notify', target: { user_id: adminId }, title, body: 'Idle for {{days}} business days.' }],
    });
    await run();
    const notes = async () => (await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'automation' AND title = $2`, [adminId, title])).rows[0].n as number;
    expect(await notes()).toBe(1);
    await run();
    expect(await notes()).toBe(1);
    await cleanRecipe(id);
    await db.query(`DELETE FROM notifications WHERE user_id = $1 AND kind = 'automation'`, [adminId]);
  });

  it('gates event triggers on saved-view conditions', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const rec = await createRec(t, { ...PROC, pr_no: 'PR-AUTO-GAP-COND' });
    const id = await save({
      trigger_event: 'record_updated',
      trigger_conditions: { op: 'and', items: [{ field: 'order_status', operator: 'is', value: 'Open' }] },
      actions: [{ kind: 'set_field', field: 'remark', value: 'auto: cond' }],
    });
    const p1 = await patch(t.entry.api, 'procurement', rec.id, rec.version, { data: { remark: 'by hand' } });
    expect(p1.status).toBe(200);
    expect((p1.body as J).data.remark).toBe('auto: cond');
    const p2 = await patch(t.entry.api, 'procurement', rec.id, (p1.body as J).version, { data: { order_status: 'Closed', remark: 'by hand 2' } });
    expect(p2.status).toBe(200);
    expect((p2.body as J).data.remark).toBe('by hand 2');
    expect((await db.query(`SELECT count(*)::int AS n FROM automation_runs WHERE recipe_id = $1 AND record_id = $2 AND status = 'fired'`, [id, rec.id])).rows[0].n).toBe(1);
    await cleanRecipe(id);
  });

  it('writes a comment to the record comments table', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const text = `Auto note GAP ${Date.now()}.`;
    const id = await save({ actions: [{ kind: 'comment', text }] });
    const rec = await createRec(t, { ...PROC, pr_no: 'PR-AUTO-GAP-COMMENT' });
    const entityId = (await db.query(`SELECT entity_id FROM register_records WHERE id = $1`, [rec.id])).rows[0].entity_id as string;
    const rows = (await db.query(
      `SELECT * FROM comments WHERE entity_type = 'register_record' AND entity_id = $1 AND body = $2`, [entityId, text])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0].author_id).toBe(adminId);
    expect((await db.query(`SELECT detail -> 'applied' AS a FROM automation_runs WHERE recipe_id = $1 AND record_id = $2`, [id, rec.id])).rows[0].a[0].kind).toBe('comment');
    await cleanRecipe(id);
    await db.query(`DELETE FROM comments WHERE entity_type = 'register_record' AND entity_id = $1`, [entityId]);
  });

  it('notifies a Matrix role and a group', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const role = (await db.query(`INSERT INTO roles (code, name_en) VALUES ('automation-gap-role', 'Automation Gap Role') ON CONFLICT (code) DO NOTHING RETURNING id`)).rows[0]
      ?? (await db.query(`SELECT id FROM roles WHERE code = 'automation-gap-role'`)).rows[0];
    await db.query(
      `INSERT INTO user_role_assignments (user_id, role_id, permission_level, valid_from, all_regions) VALUES ($1, $2, 'view', now(), true) ON CONFLICT DO NOTHING`,
      [adminId, role.id],
    );
    const group = (await db.query(`INSERT INTO groups (name) VALUES ('automation-gap-group') ON CONFLICT (name) DO NOTHING RETURNING id`)).rows[0]
      ?? (await db.query(`SELECT id FROM groups WHERE name = 'automation-gap-group'`)).rows[0];
    await db.query(`INSERT INTO group_members (group_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [group.id, adminId]);
    const titleRole = `Role GAP ${Date.now()}`;
    const titleGroup = `Group GAP ${Date.now()}`;
    const id = await save({
      actions: [
        { kind: 'notify', target: { matrix_role: 'automation-gap-role' }, title: titleRole },
        { kind: 'notify', target: { group: group.id }, title: titleGroup },
      ],
    });
    await createRec(t, { ...PROC, pr_no: 'PR-AUTO-GAP-AUD' });
    expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'automation' AND title = $2`, [adminId, titleRole])).rows[0].n).toBe(1);
    expect((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND kind = 'automation' AND title = $2`, [adminId, titleGroup])).rows[0].n).toBe(1);
    await cleanRecipe(id);
    await db.query(`DELETE FROM notifications WHERE user_id = $1 AND kind = 'automation'`, [adminId]);
    await db.query(`DELETE FROM user_role_assignments WHERE user_id = $1 AND role_id = $2`, [adminId, role.id]);
    await db.query(`DELETE FROM group_members WHERE group_id = $1 AND user_id = $2`, [group.id, adminId]);
  });

  it('proposes a field copy to a linked record from the runner', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const g = await team(app, db, 'gecol', 'gecol', REGION);
    const proc = await createRec(t, { ...PROC, pr_no: 'PR-GAP-LINK', pr_date: '2026-02-01' });
    await approveAll(t, proc.id, proc.version);
    const gecol = await createRec(g, { ...GECOL, pr_no: 'GP-GAP-LINK', request_date: '2026-03-01', procurement_record_id: proc.id });
    await approveFlex(g, gecol.id, gecol.version);
    const existingLt = (await db.query(
      `SELECT id, enabled FROM link_triggers WHERE register_key = 'gecol' AND field_code = 'procurement_record_id' AND target_field = 'pr_date'`)).rows[0];
    let lt: string;
    let ltMine = false;
    let ltWasEnabled = true;
    if (existingLt) {
      lt = existingLt.id as string;
      ltWasEnabled = existingLt.enabled as boolean;
      if (!ltWasEnabled) await db.query(`UPDATE link_triggers SET enabled = true WHERE id = $1`, [lt]);
    } else {
      lt = (await db.query(
        `INSERT INTO link_triggers (register_key, field_code, source_field, target_field, enabled) VALUES ('gecol', 'procurement_record_id', 'request_date', 'pr_date', true) RETURNING id`,
      )).rows[0].id as string;
      ltMine = true;
    }
    const id = await save({
      register_key: 'gecol', trigger_event: 'scheduled', schedule_every_hours: 24,
      actions: [{ kind: 'propose_link_copy', link_trigger_id: lt }],
    });
    await run();
    const props = (await db.query(`SELECT * FROM link_trigger_proposals WHERE trigger_id = $1 AND source_record = $2`, [lt, gecol.id])).rows;
    expect(props).toHaveLength(1);
    expect(props[0].status).toBe('open');
    expect(props[0].target_record).toBe(proc.id);
    expect(props[0].after_value).toBe('2026-03-01');
    await run();
    expect((await db.query(`SELECT count(*)::int AS n FROM link_trigger_proposals WHERE trigger_id = $1 AND source_record = $2`, [lt, gecol.id])).rows[0].n).toBe(1);
    await cleanRecipe(id);
    await db.query(`DELETE FROM link_trigger_proposals WHERE trigger_id = $1`, [lt]);
    if (ltMine) await db.query(`DELETE FROM link_triggers WHERE id = $1`, [lt]);
    else if (!ltWasEnabled) await db.query(`UPDATE link_triggers SET enabled = false WHERE id = $1`, [lt]);
    await db.query(`DELETE FROM notifications WHERE kind = 'alert_rule' AND link = '/link-proposals'`);
  });

  it('creates a PM draft from a schedule in the runner', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const rec = await createRec(t, { ...PROC, pr_no: 'PR-AUTO-GAP-PM' });
    const sched = {
      id: 'auto-gap-pm', name_en: 'Automation gap PM', register_key: 'procurement', site_id: t.site.id,
      data: { ...PROC, pr_no: 'PR-GAP-PM1', pr_date: '2026-02-01' }, every: 1, unit: 'week', next_due: '2026-01-01', active: true,
    };
    const orig = (await db.query(`SELECT value FROM settings WHERE key = 'pm.schedules'`)).rows[0]?.value as J | undefined;
    const value = { version: (orig?.version ?? 0) + 1, schedules: [...(orig?.schedules ?? []), sched] };
    if (orig) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'pm.schedules'`, [JSON.stringify(value)]);
    else await db.query(`INSERT INTO settings (key, value, description, updated_by, updated_at) VALUES ('pm.schedules', $1::jsonb, 'PM schedules', $2, now())`, [JSON.stringify(value), adminId]);
    const id = await save({
      trigger_event: 'scheduled', schedule_every_hours: 24,
      trigger_filter: { field: 'pr_no', op: 'eq', value: 'PR-AUTO-GAP-PM' },
      actions: [{ kind: 'create_pm_draft', schedule_id: 'auto-gap-pm' }],
    });
    try {
      await run();
      const drafts = (await db.query(`SELECT * FROM register_records WHERE register_key = 'procurement' AND data ->> 'pr_no' = 'PR-GAP-PM1' AND source = 'automation' ORDER BY created_at`)).rows;
      expect(drafts.length).toBeGreaterThanOrEqual(1);
      expect(drafts[0].state).toBe('entry');
      const after = (await db.query(`SELECT value FROM settings WHERE key = 'pm.schedules'`)).rows[0].value as J;
      const mine = (after.schedules as J[]).find((s) => s.id === 'auto-gap-pm')!;
      expect(mine.last_record_id).toBe(drafts[0].id);
      expect(mine.next_due > '2026-01-01').toBe(true);
      await run();
      expect((await db.query(`SELECT count(*)::int AS n FROM register_records WHERE register_key = 'procurement' AND data ->> 'pr_no' = 'PR-GAP-PM1' AND source = 'automation'`)).rows[0].n).toBe(drafts.length);
    } finally {
      await cleanRecipe(id);
      if (orig) await db.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'pm.schedules'`, [JSON.stringify(orig)]);
      else await db.query(`DELETE FROM settings WHERE key = 'pm.schedules'`);
    }
  });

  it('fires weekly_status_missing once per region per day', async () => {
    const wk = (await db.query(`SELECT (cal_today() - extract(dow FROM cal_today())::int)::date AS wk`)).rows[0].wk as string;
    await db.query(`DELETE FROM status_updates WHERE scope = 'region' AND region_id = $1 AND week_start = $2`, [REGION, wk]);
    const id = await save({
      trigger_event: 'weekly_status_missing',
      actions: [{ kind: 'notify', target: 'system_admin', title: `Weekly GAP ${Date.now()}`, body: 'Missing for {{region}}.' }],
    });
    const dry = (await db.query(`SELECT automation_recipe_preview($1::uuid) AS j`, [id])).rows[0].j as J;
    expect(dry.regions_missing).toBeGreaterThanOrEqual(1);
    const runs = async () => (await db.query(`SELECT count(*)::int AS n FROM automation_runs WHERE recipe_id = $1 AND event = 'weekly_status_missing' AND detail ->> 'region_id' = $2`, [id, String(REGION)])).rows[0].n as number;
    await run();
    expect(await runs()).toBe(1);
    await run();
    expect(await runs()).toBe(1);
    await cleanRecipe(id);
  });

  it('serves the record Automations tab and the unified overview', async () => {
    const t = await team(app, db, 'procurement', 'procurement', REGION);
    const admin = await plainAdmin(app, db);
    const id = await save({ actions: [{ kind: 'notify', target: { user_id: adminId }, title: `Tab GAP ${Date.now()}` }] });
    const rec = await createRec(t, { ...PROC, pr_no: 'PR-AUTO-GAP-TAB' });
    const tab = await t.entry.api.call('get', `/registers/procurement/records/${rec.id}/automations`);
    expect(tab.status).toBe(200);
    expect((tab.body as J).recipes.map((r: J) => r.id)).toContain(id);
    expect((tab.body as J).runs.length).toBeGreaterThanOrEqual(1);
    const over = await admin.api.call('get', '/settings/automations/overview');
    expect(over.status).toBe(200);
    expect((over.body as J).recipes.map((r: J) => r.id)).toContain(id);
    expect(Array.isArray((over.body as J).alert_rules)).toBe(true);
    expect(Array.isArray((over.body as J).link_triggers)).toBe(true);
    const templates = await admin.api.call('get', '/settings/automation-recipes');
    expect(templates.status).toBe(200);
    expect(((templates.body as J).templates as J[]).map((x) => x.id)).toEqual(expect.arrayContaining(['late-approval', 'idle-record', 'date-approaching', 'weekly-status', 'link-copy', 'pm-draft']));
    await cleanRecipe(id);
    await db.query(`DELETE FROM notifications WHERE user_id = $1 AND kind = 'automation'`, [adminId]);
  });
});

describe('idle recipe seeds (9556, automation gap 10)', () => {
  it('seeds one switched-off record_idle recipe per main register, and never touches an existing one', async () => {
    const rows = (await db.query(
      `SELECT register_key, trigger_value, trigger_days, enabled, actions FROM automation_recipes WHERE trigger_event = 'record_idle' ORDER BY register_key`)).rows as J[];
    const keys = rows.map((r) => r.register_key);
    for (const k of ['acquisition', 'change_control', 'gecol', 'hlc', 'issues', 'permits_hse', 'procurement', 'rf_design', 'risks']) {
      expect(keys).toContain(k);
    }
    for (const r of rows) {
      expect(r.enabled).toBe(false); // every default starts off (the standing rule for new automatic options)
      expect(r.trigger_value).toBe('entry');
      expect(r.trigger_days).toBe(14);
      expect(r.actions[0].kind).toBe('notify');
      expect(r.actions[0].target).toBe('entry_holders');
      expect(r.actions[0].title_en).toContain('{{record}}');
      expect(r.actions[0].title_ar).toBeTruthy();
    }
    // idempotent: re-running the seed inserts nothing (a recipe that exists is never touched)
    const before = (await db.query(`SELECT count(*)::int AS c FROM automation_recipes WHERE trigger_event = 'record_idle'`)).rows[0].c as number;
    const fs = await import('node:fs');
    await db.query(fs.readFileSync('prisma/migrations/9556_idle_recipe_seeds/migration.sql', 'utf8'));
    const after = (await db.query(`SELECT count(*)::int AS c FROM automation_recipes WHERE trigger_event = 'record_idle'`)).rows[0].c as number;
    expect(after).toBe(before);
  });
});
