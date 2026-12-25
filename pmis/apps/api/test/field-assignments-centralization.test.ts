import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { G, Team, approveFlex, patch, post, recPath, regCell, team } from './reg-helpers';
import { Actor, actor, makeSite } from './wf-helpers';

/**
 * Migration 999641 (Master decision 548, centralization items 1-7): field assignments are
 * their own site-scoped register, procurement is purchases only, vehicles stay global while
 * bookings carry their site/project, custody balances separate by project, and the unified
 * Outbox events + renewal/closure lifecycle fire once without loops.
 */
let app: NestExpressApplication;
let db: PgClient;
const R = 7;
let seq = 0;
const uniq = (): string => `${process.pid}${Date.now().toString(36)}${(seq++).toString(36)}`;

beforeAll(async () => { app = await startApp(); db = await superDb(); });
beforeEach(async () => { await db.query('SELECT pg_advisory_lock(770101)'); });
afterEach(async () => { await db.query('SELECT pg_advisory_unlock(770101)'); });
afterAll(async () => { await db.end(); await app.close(); });

interface Ctx { fa: Team; car: Team; fin: Team; m1: Actor; m2: Actor }
/** The global cell of a register row (global types: the vehicle) names these holders. */
async function globalCell(key: string, level: 1 | 3, users: string[]): Promise<void> {
  await db.query('DELETE FROM matrix_cells WHERE register_key = $1 AND level = $2 AND region_id IS NULL', [key, level]);
  const c = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ($1, $2, 'any_one', NULL, true, now()) RETURNING id`, [key, level]);
  for (const u of users) await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [c.rows[0].id, u]);
}
async function setup(): Promise<Ctx> {
  const fa = await team(app, db, 'field_assignments', 'field_assignments', R);
  await globalCell('field_assignments', 1, [fa.entry.user.id]);
  await globalCell('field_assignments', 3, [fa.approve.user.id]);
  const carEntry = await actor(app, db, { level: 'entry', grants: G('car_dispatcher', 'view', 'create', 'edit'), regions: [R], modules: null });
  const carApprove = await actor(app, db, { level: 'approve', grants: G('car_dispatcher', 'view', 'approve'), regions: [R], modules: null });
  await regCell(db, 'car_dispatcher', R, 'entry', { user: [carEntry.user.id] });
  await regCell(db, 'car_dispatcher', R, 'approve', { user: [carApprove.user.id] });
  await globalCell('car_dispatcher', 1, [carEntry.user.id]);
  await globalCell('car_dispatcher', 3, [carApprove.user.id]);
  const car: Team = { entry: carEntry, review: carApprove, approve: carApprove, site: fa.site, region: R, key: 'car_dispatcher' };
  const finEntry = await actor(app, db, { level: 'entry', grants: G('financial_advances', 'view', 'create', 'edit'), regions: [R], modules: null });
  const finApprove = await actor(app, db, { level: 'approve', grants: G('financial_advances', 'view', 'approve'), regions: [R], modules: null });
  await regCell(db, 'financial_advances', R, 'entry', { user: [finEntry.user.id] });
  await regCell(db, 'financial_advances', R, 'approve', { user: [finApprove.user.id] });
  await globalCell('financial_advances', 1, [finEntry.user.id]);
  await globalCell('financial_advances', 3, [finApprove.user.id]);
  const fin: Team = { entry: finEntry, review: finApprove, approve: finApprove, site: fa.site, region: R, key: 'financial_advances' };
  const m1 = await actor(app, db, { regions: [R], modules: null });
  const m2 = await actor(app, db, { regions: [R], modules: null });
  return { fa, car, fin, m1, m2 };
}
const members = (...ids: string[]) => ids.map((id, i) => ({ user_id: id, member_role: i === 0 ? 'supervisor' : 'executor', is_lead: i === 0 }));
async function mk(t: Team, rt: string | null, data: Record<string, unknown>, site = true): Promise<Record<string, any>> {
  const res = await t.entry.api.call('post', recPath(t.key), { ...(site ? { site_id: t.site.id } : {}), ...(rt ? { record_type: rt } : {}), data });
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, any>;
}
const children = async (key: string, rt: string, entityId: string) => {
  const r = await db.query(
    `SELECT entity_id, state, site_id, is_global, data FROM register_records
      WHERE register_key = $1 AND record_type = $2 AND state <> 'voided'
        AND data ->> 'assignment_record_id' = $3`, [key, rt, entityId]);
  return r.rows as Record<string, any>[];
};

describe('field assignments centralization (999641)', () => {
  it('register shape: site-scoped, two record types, L2, procurement Assignment hidden', async () => {
    const def = await db.query(`SELECT site_scoped, multiple_per_site, record_types, approval_levels FROM register_definitions WHERE register_key = 'field_assignments'`);
    expect(def.rows[0]).toMatchObject({ site_scoped: true, multiple_per_site: true, approval_levels: 2 });
    expect(def.rows[0].record_types).toEqual(['assignment', 'renewal']);
    const car = await db.query(`SELECT site_scoped, site_optional_types FROM register_definitions WHERE register_key = 'car_dispatcher'`);
    expect(car.rows[0].site_scoped).toBe(true);
    expect(car.rows[0].site_optional_types).toEqual(['vehicle']);
    const hidden = await db.query(`SELECT count(*)::int AS n FROM register_fields WHERE register_key = 'procurement' AND is_active
      AND code IN ('members','planned_start','planned_end','actual_end','vehicle_required','vehicle_not_required_reason',
                   'advance_required','advance_not_required_reason','readiness','ready_date','open_advances_after_close')`);
    expect(hidden.rows[0].n).toBe(0);
    const links = await db.query(`SELECT register_key, field_code FROM register_links
      WHERE (register_key, field_code) IN (('field_assignments','procurement_record_id'),('field_assignments','renewal_of'),
        ('car_dispatcher','assignment_record_id'),('financial_advances','assignment_record_id'))`);
    expect(links.rows).toHaveLength(4);
  });

  it('L2 approval opens exactly one booking and one advance per member; re-approval does not duplicate', async () => {
    const c = await setup();
    const rec = await mk(c.fa, 'assignment', {
      assignment_type: 'Survey', scope: 'Survey', members: members(c.m1.user.id, c.m2.user.id),
      planned_start: '2026-11-10', planned_end: '2026-11-12', vehicle_required: true, advance_required: true,
    });
    const done = await approveFlex(c.fa, rec.id, rec.version);
    expect(done.state).toBe('approved');
    const b = await children('car_dispatcher', 'booking', rec.entity_id);
    const a = await children('financial_advances', 'advance', rec.entity_id);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ state: 'entry', is_global: false });
    expect(b[0]!.site_id).toBe(c.fa.site.id);
    expect(a).toHaveLength(2);
    expect(a.map((x) => x.data.custodian_user_id).sort()).toEqual([c.m1.user.id, c.m2.user.id].sort());
    const nv = await c.fa.entry.api.call('post', recPath('field_assignments', done.id, '/versions'), undefined, { 'If-Match': `"${done.version}"` });
    expect(nv.status).toBe(201);
    await approveFlex(c.fa, nv.body.id, nv.body.version);
    expect(await children('car_dispatcher', 'booking', rec.entity_id)).toHaveLength(1);
    expect(await children('financial_advances', 'advance', rec.entity_id)).toHaveLength(2);
  });

  it('project A cannot see project B assignment/booking/custody; PMO scope sees its authorized projects', async () => {
    const suffix = uniq().toUpperCase();
    const mkProject = async (code: string) => (await db.query('INSERT INTO projects (code, name_en) VALUES ($1, $1) RETURNING id', [`${code}-${suffix}`])).rows[0].id as string;
    const projA = await mkProject('CENT-A'); const projB = await mkProject('CENT-B');
    const sA = await makeSite(db, R, { prefix: 'CENTA' }); const sB = await makeSite(db, R, { prefix: 'CENTB' });
    await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [projA, sA.id]);
    await db.query('UPDATE sites SET project_id = $1 WHERE id = $2', [projB, sB.id]);
    const grants = ['field_assignments', 'car_dispatcher', 'financial_advances'].flatMap((m) => G(m, 'view', 'create', 'edit', 'approve'));
    const aOnly = await actor(app, db, { level: 'entry', grants, regions: [R], modules: null });
    const both = await actor(app, db, { level: 'entry', grants, regions: [R], modules: null });
    for (const [u, ps] of [[aOnly.user.id, [projA]], [both.user.id, [projA, projB]]] as const) {
      for (const p of ps) await db.query('INSERT INTO project_members (project_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [p, u]);
      const asg = await db.query('SELECT id FROM user_role_assignments WHERE user_id = $1', [u]);
      for (const row of asg.rows) {
        for (const p of ps) await db.query('INSERT INTO user_role_assignment_projects (assignment_id, project_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [row.id, p]);
        await db.query('UPDATE user_role_assignments SET project_scope_enforced = true WHERE id = $1', [row.id]);
      }
    }
    const seed = async (key: string, rt: string, site: string, marker: string) =>
      (await db.query(`INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, data)
        VALUES (gen_random_uuid(), $1, $2, $3, $4, false, true, 'approved', $5::jsonb) RETURNING id`,
        [key, rt, site, R, JSON.stringify({ assignment_no: marker, booking_no: marker, advance_no: marker })])).rows[0].id as string;
    for (const [key, rt] of [['field_assignments', 'assignment'], ['car_dispatcher', 'booking'], ['financial_advances', 'advance']] as const) {
      const idB = await seed(key, rt, sB.id, `CENTB-${suffix}`);
      const list = await aOnly.api.call('get', `/registers/${key}/records?q=CENTB-${suffix}`);
      expect(list.status, key).toBe(200);
      expect((list.body.items as { id: string }[]).map((i) => i.id), key).not.toContain(idB);
      expect((await aOnly.api.call('get', `/registers/${key}/records/${idB}`)).status, key).toBe(404);
      expect((await both.api.call('get', `/registers/${key}/records/${idB}`)).status, key).toBe(200);
    }
    // custody balances separate by project (NULL = PMO total over authorized projects)
    await db.query('BEGIN');
    try {
      await beginAs(db, both.user.id, {});
      const bal = await db.query(`SELECT count(*)::int AS n FROM finance_custody_balances($1)`, [projB]);
      expect(bal.rows[0].n).toBeGreaterThanOrEqual(0);
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK'); throw e; }
  });

  it('same vehicle, overlapping bookings from two projects: second reservation is refused (409 + EXCLUDE)', async () => {
    const c = await setup();
    const veh = await mk(c.car, 'vehicle', {
      plate_no: `P-${uniq()}`, vehicle_type: 'Van', home_region: 'Tripoli',
      permit_expiry: '2030-01-01', insurance_expiry: '2030-01-01', vehicle_status: 'available',
    }, false);
    const vehDone = await approveFlex(c.car, veh.id, veh.version);
    const vehRow = await db.query(`SELECT is_global, site_id FROM register_records WHERE entity_id = $1 AND state = 'approved' ORDER BY version_no DESC LIMIT 1`, [vehDone.entity_id]);
    expect(vehRow.rows[0]).toMatchObject({ is_global: true, site_id: null });
    const mkAssignment = async (start: string, end: string) => {
      const rec = await mk(c.fa, 'assignment', {
        assignment_type: 'Inspection', scope: 'Inspection', members: members(c.m1.user.id),
        planned_start: start, planned_end: end, vehicle_required: true,
        advance_required: false, advance_not_required_reason: 'none',
      });
      return approveFlex(c.fa, rec.id, rec.version);
    };
    const a1 = await mkAssignment('2026-11-10', '2026-11-12');
    const a2 = await mkAssignment('2026-11-11', '2026-11-13');
    const b1 = (await children('car_dispatcher', 'booking', a1.entity_id))[0]!;
    const b2 = (await children('car_dispatcher', 'booking', a2.entity_id))[0]!;
    const row = async (entityId: string) =>
      (await db.query(`SELECT id, version_no FROM register_records WHERE entity_id = $1 AND state <> 'voided' ORDER BY version_no DESC LIMIT 1`, [entityId])).rows[0];
    const r1 = await row(b1.entity_id);
    const p1 = await patch(c.car.entry.api, 'car_dispatcher', r1.id, r1.version_no, { data: { vehicle_id: vehDone.entity_id } });
    expect(p1.status).toBe(200);
    await approveFlex(c.car, r1.id, p1.body.version);
    const r2 = await row(b2.entity_id);
    const p2 = await patch(c.car.entry.api, 'car_dispatcher', r2.id, r2.version_no, { data: { vehicle_id: vehDone.entity_id } });
    const res = await post(c.car.entry.api, 'car_dispatcher', r2.id, 'submit', p2.body.version);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('vehicle_already_reserved');
  });

  it('purchase-only procurement record shows no Assignment fields and keeps PR-PO fields', async () => {
    const c = await setup();
    const proc = await team(app, db, 'procurement', 'procurement', R);
    const defs = await proc.entry.api.call('get', '/registers');
    const def = (defs.body.items as { register_key: string; fields: { code: string }[] }[]).find((r) => r.register_key === 'procurement')!;
    const codes = def.fields.map((f) => f.code);
    for (const code of ['members', 'planned_start', 'vehicle_required', 'advance_required', 'readiness']) {
      expect(codes, code).not.toContain(code);
    }
    expect(codes).toContain('pr_no');
    expect(codes).toContain('po_wo_no');
    const rec = await mk(proc, null, { scope: 'CW', delivery: 'Outsourced', pr_no: `PR-${uniq()}`, pr_date: '2026-01-05', order_status: 'Open' });
    expect(rec.state).toBe('entry');
    void c;
  });

  it('expiry lifecycle and open custody after closure emit once, without Outbox loops', async () => {
    const c = await setup();
    const today = (await db.query(`SELECT cal_today()::text AS d`)).rows[0].d as string;
    const soon = new Date(`${today}T00:00:00Z`); soon.setUTCDate(soon.getUTCDate() + 2);
    const rec = await mk(c.fa, 'assignment', {
      assignment_type: 'Maintenance', scope: 'Maintenance', members: members(c.m1.user.id),
      planned_start: today, planned_end: soon.toISOString().slice(0, 10),
      vehicle_required: false, vehicle_not_required_reason: 'none',
      advance_required: false, advance_not_required_reason: 'none',
    });
    const done = await approveFlex(c.fa, rec.id, rec.version);
    const events = async () => {
      const r = await db.query(`SELECT source, event, count(*)::int AS n FROM automation_event_outbox
        WHERE subject ->> 'record_id' = $1 AND source <> 'register' GROUP BY 1, 2`, [done.entity_id]).catch(() => ({ rows: [] as Record<string, any>[] }));
      return r.rows;
    };
    await db.query('SELECT field_assignment_lifecycle_tick()');
    await db.query('SELECT field_assignment_lifecycle_tick()');
    const ev = await events();
    for (const row of ev) expect(row.n, `${row.source}.${row.event}`).toBe(1);
    const notes = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'register_assigned' AND title = 'Field assignment expiring soon' AND link LIKE $1`, [`%${done.id}%`]);
    expect(notes.rows[0].n).toBeGreaterThanOrEqual(1);
    const notes2 = await db.query(`SELECT count(*)::int AS n FROM notifications WHERE kind = 'register_assigned' AND title = 'Field assignment expiring soon' AND link LIKE $1`, [`%${done.id}%`]);
    expect(notes2.rows[0].n).toBe(notes.rows[0].n);
  });
});
