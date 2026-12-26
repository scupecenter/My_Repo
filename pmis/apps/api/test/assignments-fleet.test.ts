import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { allLocked, approve, q, taskRow, newSite, dbDate } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G, Team, approveFlex, patch, post, recPath, regCell, team } from './reg-helpers';
import { PDF } from './doc-helpers';
import { downloadTemplate, load } from './tpl-helpers';
import { Actor, actor } from './wf-helpers';

let seq = 0;
const uniq = (): string => `${process.pid}${Date.now().toString(36)}${(seq++).toString(36)}`;

/**
 * Migration 0076 (owner decisions Q495 to Q516): field assignments in Procurement, the Car Dispatcher, Financial Advances and the MOB tasks.
 * Region 7 and the register-cell lock of the other register suites (770101).
 */
let app: NestExpressApplication;
let db: PgClient;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770101)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770101)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

const R = 7;
const AMOUNT = 4217;

async function globalCell(key: string, level: 1 | 3, users: string[]): Promise<void> {
  await db.query('DELETE FROM matrix_cells WHERE register_key = $1 AND level = $2 AND region_id IS NULL', [key, level]);
  const c = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ($1, $2, 'any_one'::"MatrixRule", NULL, true, now()) RETURNING id`, [key, level]);
  for (const u of users) await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [c.rows[0].id, u]);
}

interface Ctx { proc: Team; fa: Team; car: Team; fin: Team; viewerCar: Actor; viewerFin: Actor; m1: Actor; m2: Actor; cust: Actor }

/** The three registers' holders in region 7, two members (m1 is also a Finance L2 holder: the custodian of the expense test) and two read-only users. */
async function setup(): Promise<Ctx> {
  // the shared test database switches the seeded Document Library off; the proof and receipt types of this feature are switched on for this suite
  await db.query(`UPDATE document_types SET is_active = true WHERE code IN ('ADV_PROOF', 'ADV_RECEIPT')`);
  const proc = await team(app, db, 'procurement', 'procurement', R);
  // 999641: assignments live in their own register, on the same site as the rest of this suite
  const faEntry = await actor(app, db, { level: 'entry', grants: G('field_assignments', 'view', 'create', 'edit'), regions: [R], modules: null });
  const faApprove = await actor(app, db, { level: 'approve', grants: G('field_assignments', 'view', 'approve'), regions: [R], modules: null });
  await globalCell('field_assignments', 1, [faEntry.user.id]);
  await globalCell('field_assignments', 3, [faApprove.user.id]);
  const fa: Team = { entry: faEntry, review: faApprove, approve: faApprove, site: proc.site, region: R, key: 'field_assignments' };
  const carEntry = await actor(app, db, { level: 'entry', grants: G('car_dispatcher', 'view', 'create', 'edit'), regions: [R], modules: null });
  const carApprove = await actor(app, db, { level: 'approve', grants: G('car_dispatcher', 'view', 'approve'), regions: [R], modules: null });
  await globalCell('car_dispatcher', 1, [carEntry.user.id]);
  await globalCell('car_dispatcher', 3, [carApprove.user.id]);
  const car: Team = { entry: carEntry, review: carApprove, approve: carApprove, site: proc.site, region: R, key: 'car_dispatcher' };
  const finEntry = await actor(app, db, { level: 'entry', grants: G('financial_advances', 'view', 'create', 'edit'), regions: [R], modules: null });
  const finApprove = await actor(app, db, { level: 'approve', grants: G('financial_advances', 'view', 'approve'), regions: [R], modules: null });
  const cust = await actor(app, db, { level: 'approve', grants: G('financial_advances', 'view', 'approve'), regions: [R], modules: null });
  await regCell(db, 'financial_advances', R, 'entry', { user: [finEntry.user.id] });
  await regCell(db, 'financial_advances', R, 'approve', { user: [finApprove.user.id, cust.user.id] });
  const fin: Team = { entry: finEntry, review: finApprove, approve: finApprove, site: proc.site, region: R, key: 'financial_advances' };
  const viewerCar = await actor(app, db, { level: 'view', grants: G('car_dispatcher', 'view'), regions: [R], modules: null });
  const viewerFin = await actor(app, db, {
    level: 'view', grants: [...G('financial_advances', 'view'), ...G('templates', 'view', 'download_documents')], regions: [R], modules: null,
  });
  const m1 = await actor(app, db, { regions: [R], modules: null });
  const m2 = await actor(app, db, { regions: [R], modules: null });
  return { proc, fa, car, fin, viewerCar, viewerFin, m1, m2, cust };
}

const members = (...ids: string[]) => ids.map((id, i) => ({ user_id: id, member_role: i === 0 ? 'supervisor' : 'executor', is_lead: i === 0 }));
const ASG = { assignment_type: 'Survey', scope: 'Survey', planned_start: '2026-11-10', planned_end: '2026-11-12' };

async function mk(t: Team, rt: string | null, data: Record<string, unknown>, site = true): Promise<Record<string, any>> {
  const res = await t.entry.api.call('post', recPath(t.key), { ...(site ? { site_id: t.site.id } : {}), ...(rt ? { record_type: rt } : {}), data });
  if (res.status !== 201) throw new Error(`create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body as Record<string, any>;
}

/** An approved field assignment (999641: its own register, separated from Procurement). */
async function assignment(c: Ctx, over: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const rec = await mk(c.fa, 'assignment', { ...ASG, members: members(c.m1.user.id, c.m2.user.id), vehicle_required: true, advance_required: true, ...over });
  return approveFlex(c.fa, rec.id, rec.version);
}

const children = async (t: Team, rt: string, asg: Record<string, any>): Promise<Record<string, any>[]> => {
  const res = await t.entry.api.call('get', `${recPath(t.key)}?record_type=${rt}&limit=100`);
  return (res.body.items as Record<string, any>[]).filter((x) => x.data.assignment_record_id === asg.entity_id);
};

async function newVehicle(c: Ctx, over: Record<string, unknown> = {}): Promise<Record<string, any>> {
  const v = await mk(c.car, 'vehicle', {
    plate_no: `P-${uniq()}`, vehicle_type: 'Van', home_region: 'Tripoli', permit_expiry: '2030-01-01', insurance_expiry: '2030-01-01', vehicle_status: 'available', ...over,
  }, false);
  return approveFlex(c.car, v.id, v.version);
}

/** Sets the vehicle on the draft booking, submits and approves it. */
async function reserve(c: Ctx, booking: Record<string, any>, vehicle: Record<string, any>) {
  const p = await patch(c.car.entry.api, 'car_dispatcher', booking.id, booking.version, { data: { vehicle_id: vehicle.entity_id } });
  expect(p.status).toBe(200);
  return approveFlex(c.car, booking.id, p.body.version);
}

const readiness = async (c: Ctx, asg: Record<string, any>): Promise<Record<string, any>> =>
  (await c.fa.entry.api.call('get', `/registers/field_assignments/records/${asg.id}/readiness`)).body as Record<string, any>;

async function approveAdvance(c: Ctx, adv: Record<string, any>, amount: number): Promise<Record<string, any>> {
  const p = await patch(c.fin.entry.api, 'financial_advances', adv.id, adv.version, { data: { advance_kind: 'Daily allowance', requested_amount: amount } });
  expect(p.status).toBe(200);
  return approveFlex(c.fin, adv.id, p.body.version);
}


/** Attaches a file to the slot of a document code on a Financial Advances record (payment proof ADV_PROOF, receipt ADV_RECEIPT). */
async function attach(c: Ctx, id: string, code: string): Promise<void> {
  const slots = await c.fin.entry.api.call('get', recPath('financial_advances', id, '/slots'));
  const slot = (slots.body.items as { id: string; doc_code: string }[]).find((x) => x.doc_code === code);
  if (!slot) throw new Error(`no slot ${code}: ${JSON.stringify(slots.body)}`);
  const up = await c.fin.entry.api.call('post', recPath('financial_advances', id, `/slots/${slot.id}/files`)).attach('file', PDF, { filename: 'proof.pdf', contentType: 'application/octet-stream' });
  if (up.status !== 201) throw new Error(`upload failed: ${up.status} ${JSON.stringify(up.body)}`);
}

async function disburse(c: Ctx, adv: Record<string, any>, amount: number): Promise<Record<string, any>> {
  const nv = await c.fin.entry.api.call('post', recPath('financial_advances', adv.id, '/versions'), undefined, { 'If-Match': `"${adv.version}"` });
  expect(nv.status).toBe(201);
  const today = await dbDate(db, 'cal_today()');
  const p = await patch(c.fin.entry.api, 'financial_advances', nv.body.id, nv.body.version, {
    data: { advance_state: 'disbursed', disbursed_amount: amount, disbursed_date: today, payment_method: 'Cash', payment_ref: `PAY-${uniq()}` },
  });
  expect(p.status).toBe(200);
  await attach(c, nv.body.id, 'ADV_PROOF');
  return approveFlex(c.fin, nv.body.id, p.body.version);
}

describe('the link rule', () => {
  it('opens one draft booking and one draft individual advance per member, once', async () => {
    const c = await setup();
    const asg = await assignment(c);
    const b = await children(c.car, 'booking', asg);
    const a = await children(c.fin, 'advance', asg);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ state: 'entry' });
    expect(b[0]!.data).toMatchObject({ booking_state: 'requested', from_date: '2026-11-10', to_date: '2026-11-12' });
    expect(a).toHaveLength(2);
    expect(a.map((x) => x.data.custodian_user_id).sort()).toEqual([c.m1.user.id, c.m2.user.id].sort());
    expect(a.every((x) => x.data.advance_scope === 'individual' && x.site_id === c.proc.site.id)).toBe(true);
    // a correction of the assignment, approved again: nothing is opened twice
    const nv = await c.fa.entry.api.call('post', recPath('field_assignments', asg.id, '/versions'), undefined, { 'If-Match': `"${asg.version}"` });
    expect(nv.status).toBe(201);
    await approveFlex(c.fa, nv.body.id, nv.body.version);
    expect(await children(c.car, 'booking', asg)).toHaveLength(1);
    expect(await children(c.fin, 'advance', asg)).toHaveLength(2);
  });

  it('a "not required" answer needs a reason, and then opens nothing', async () => {
    const c = await setup();
    const rec = await mk(c.fa, 'assignment', { ...ASG, members: members(c.m1.user.id), vehicle_required: false, advance_required: false });
    const bad = await post(c.fa.entry.api, 'field_assignments', rec.id, 'submit', rec.version);
    expect(bad.status).toBe(422);
    const codes = (bad.body.errors as { path: string; code: string }[]).map((e) => `${e.path}:${e.code}`).sort();
    expect(codes).toEqual(['/data/advance_not_required_reason:reason_required', '/data/vehicle_not_required_reason:reason_required']);
    const fixed = await patch(c.fa.entry.api, 'field_assignments', rec.id, rec.version, {
      data: { vehicle_not_required_reason: 'Site next to the office', advance_not_required_reason: 'Paid by the contractor' },
    });
    expect(fixed.status).toBe(200);
    const done = await approveFlex(c.fa, rec.id, fixed.body.version);
    expect(done.state).toBe('approved');
    expect(await children(c.car, 'booking', done)).toHaveLength(0);
    expect(await children(c.fin, 'advance', done)).toHaveLength(0);
    expect((await readiness(c, done)).readiness).toBe('ready_to_mobilize');
  });
});

describe('the Car Dispatcher', () => {
  it('refuses a vehicle reserved twice for overlapping dates (409), at the API and in the database', async () => {
    const c = await setup();
    const veh = await newVehicle(c);
    const a1 = await assignment(c, { advance_required: false, advance_not_required_reason: 'none' });
    const a2 = await assignment(c, { planned_start: '2026-11-11', planned_end: '2026-11-13', advance_required: false, advance_not_required_reason: 'none' });
    const b1 = (await children(c.car, 'booking', a1))[0]!;
    const b2 = (await children(c.car, 'booking', a2))[0]!;
    const done = await reserve(c, b1, veh);
    expect(done.data.booking_state).toBe('reserved');
    const p = await patch(c.car.entry.api, 'car_dispatcher', b2.id, b2.version, { data: { vehicle_id: veh.entity_id } });
    const res = await post(c.car.entry.api, 'car_dispatcher', b2.id, 'submit', p.body.version);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('vehicle_already_reserved');
    // the constraint itself
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL ROLE sham_definer');
      await expect(db.query(
        `INSERT INTO vehicle_reservations (vehicle_entity_id, booking_entity_id, booking_record_id, period) VALUES ($1, gen_random_uuid(), $2, daterange('2026-11-12', '2026-11-14'))`,
        [veh.entity_id, done.id],
      )).rejects.toThrow(/vehicle_reservations_no_overlap/);
    } finally {
      await db.query('ROLLBACK');
    }
    // the free vehicles of a range
    const busy = await c.car.entry.api.call('get', '/fleet/availability?from=2026-11-11&to=2026-11-12');
    expect(busy.status).toBe(200);
    expect((busy.body.items as { vehicle_id: string }[]).some((x) => x.vehicle_id === veh.entity_id)).toBe(false);
    const free = await c.car.entry.api.call('get', '/fleet/availability?from=2026-12-01&to=2026-12-03');
    expect((free.body.items as { vehicle_id: string }[]).some((x) => x.vehicle_id === veh.entity_id)).toBe(true);
  });

  it('a vehicle with an expired permit is not bookable', async () => {
    const c = await setup();
    const veh = await newVehicle(c, { permit_expiry: '2026-11-11' });
    const a1 = await assignment(c, { advance_required: false, advance_not_required_reason: 'none' });
    const b1 = (await children(c.car, 'booking', a1))[0]!;
    const p = await patch(c.car.entry.api, 'car_dispatcher', b1.id, b1.version, { data: { vehicle_id: veh.entity_id } });
    const res = await post(c.car.entry.api, 'car_dispatcher', b1.id, 'submit', p.body.version);
    expect(res.status).toBe(422);
    expect(res.body.errors[0].code).toBe('vehicle_not_bookable');
  });

  it('a booking of another site\'s assignment is refused when its site differs', async () => {
    const c = await setup();
    const a1 = await assignment(c, { advance_required: false, advance_not_required_reason: 'none' });
    const b1 = (await children(c.car, 'booking', a1))[0]!;
    const other = await newSite(db, R);
    const p = await patch(c.car.entry.api, 'car_dispatcher', b1.id, b1.version, { data: { site_id: other.id, waiting_reason: 'no vehicle yet' } });
    const res = await post(c.car.entry.api, 'car_dispatcher', b1.id, 'submit', p.body.version);
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e: { code: string }) => e.code)).toContain('site_mismatch');
  });

  it('extends a reserved booking with a child, and a read-only user is refused (403)', async () => {
    const c = await setup();
    const veh = await newVehicle(c);
    const a1 = await assignment(c, { advance_required: false, advance_not_required_reason: 'none' });
    const done = await reserve(c, (await children(c.car, 'booking', a1))[0]!, veh);
    const denied = await c.viewerCar.api.call('post', `/registers/car_dispatcher/records/${done.id}/extend`, { to_date: '2026-11-15' });
    expect(denied.status).toBe(403);
    // hardening layer 2 (0.15.406): If-Match and a recent step-up
    const ext = `/registers/car_dispatcher/records/${done.id}/extend`;
    expect((await c.car.entry.api.call('post', ext, { to_date: '2026-11-15' })).status).toBe(428);
    expect((await c.car.entry.api.call('post', ext, { to_date: '2026-11-15' }, { 'If-Match': `"${done.version + 5}"` })).status).toBe(412);
    const noStep = await actor(app, db, { level: 'entry', grants: G('car_dispatcher', 'view', 'create', 'edit'), regions: [R], modules: null, stepUp: false });
    const stepRes = await noStep.api.call('post', ext, { to_date: '2026-11-15' }, { 'If-Match': `"${done.version}"` });
    expect(stepRes.status).toBe(401);
    expect(stepRes.body.code).toBe('step_up_required');
    const ok = await c.car.entry.api.call('post', ext, { to_date: '2026-11-15' }, { 'If-Match': `"${done.version}"` });
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ parent_booking_id: done.entity_id, from_date: '2026-11-13', to_date: '2026-11-15', vehicle_id: veh.entity_id });
    expect(ok.body.state).toBe('entry');
  });
});

describe('readiness and the MOB task', () => {
  it('approval without disbursement does not count; ready_date feeds MOB-1', async () => {
    const c = await setup();
    await allLocked(db, c.proc.site);
    const veh = await newVehicle(c);
    const asg = await assignment(c);
    expect((await readiness(c, asg)).readiness).toBe('awaiting_both');
    await reserve(c, (await children(c.car, 'booking', asg))[0]!, veh);
    expect((await readiness(c, asg)).readiness).toBe('awaiting_advance');
    const advs = await children(c.fin, 'advance', asg);
    const approved: Record<string, any>[] = [];
    for (const a of advs) approved.push(await approveAdvance(c, a, 300));
    expect(approved.every((x) => x.data.advance_state === 'approved_for_disbursement')).toBe(true);
    expect((await readiness(c, asg)).readiness).toBe('awaiting_advance');            // approved, not disbursed
    await disburse(c, approved[0]!, 300);
    expect((await readiness(c, asg)).readiness).toBe('awaiting_advance');            // one of two
    expect((await taskRow(db, c.proc.site, 'MOB-1')).state).not.toBe('approved');
    await disburse(c, approved[1]!, 300);
    const r = await readiness(c, asg);
    const today = await dbDate(db, 'cal_today()');
    expect(r.readiness).toBe('ready_to_mobilize');
    expect(r.ready_date).toBe(today);
    const rec = await c.fa.entry.api.call('get', recPath('field_assignments', asg.id));
    expect(rec.body.data).toMatchObject({ readiness: 'ready_to_mobilize', ready_date: today });
    const mob = await taskRow(db, c.proc.site, 'MOB-1');
    expect(mob.state).toBe('approved');
    expect(mob.actual_date).toBe(today);
  });

  it('flags the advances still open after the work closed', async () => {
    const c = await setup();
    const asg = await assignment(c, { vehicle_required: false, vehicle_not_required_reason: 'none', actual_end: '2026-11-01', members: members(c.m1.user.id) });
    const [a] = await children(c.fin, 'advance', asg);
    const ap = await approveAdvance(c, a!, 100);
    await disburse(c, ap, 100);
    const r = await readiness(c, asg);
    expect(r.open_advances_after_close).toBe(true);
    expect(r.readiness).toBe('ready_to_mobilize');
  });
});

describe('Financial Advances', () => {
  it('the custodian never approves their own expense (403), the Finance L2 does', async () => {
    const c = await setup();
    const asg = await assignment(c, { vehicle_required: false, vehicle_not_required_reason: 'none', members: members(c.cust.user.id) });
    const [a] = await children(c.fin, 'advance', asg);
    expect(a!.data.custodian_user_id).toBe(c.cust.user.id);
    const dis = await disburse(c, await approveAdvance(c, a!, AMOUNT), AMOUNT);
    const today = await dbDate(db, 'cal_today()');
    const exp = await mk(c.fin, 'expense', { advance_id: dis.entity_id, expense_date: today, expense_kind: 'Fuel', amount: 50 });
    const nore = await post(c.fin.entry.api, 'financial_advances', exp.id, 'submit', exp.version);
    expect(nore.status).toBe(422);
    expect(nore.body.errors.map((e: { code: string; path: string }) => `${e.path}:${e.code}`)).toContain('/data/receipt:required');
    await attach(c, exp.id, 'ADV_RECEIPT');
    const sub = await post(c.fin.entry.api, 'financial_advances', exp.id, 'submit', exp.version);
    expect(sub.status).toBe(200);
    await c.cust.api.stepUp(c.cust.user.password);
    const own = await post(c.cust.api, 'financial_advances', exp.id, 'approve', sub.body.version);
    expect(own.status).toBe(403);
    expect(own.body.code).toBe('self_approval_forbidden');
    await c.fin.approve.api.stepUp(c.fin.approve.user.password);
    const ok = await post(c.fin.approve.api, 'financial_advances', exp.id, 'approve', sub.body.version);
    expect(ok.status).toBe(200);
    // the derived balance: disbursed - approved expenses - returned
    const adv = await c.fin.entry.api.call('get', recPath('financial_advances', dis.id));
    expect(adv.body.data.balance).toBe(AMOUNT - 50);
  });

  it('a disbursement needs its payment proof attached (Q508)', async () => {
    const c = await setup();
    const asg = await assignment(c, { vehicle_required: false, vehicle_not_required_reason: 'none', members: members(c.m1.user.id) });
    const [a] = await children(c.fin, 'advance', asg);
    const ap = await approveAdvance(c, a!, 100);
    const nv = await c.fin.entry.api.call('post', recPath('financial_advances', ap.id, '/versions'), undefined, { 'If-Match': `"${ap.version}"` });
    const today = await dbDate(db, 'cal_today()');
    const p = await patch(c.fin.entry.api, 'financial_advances', nv.body.id, nv.body.version, {
      data: { advance_state: 'disbursed', disbursed_amount: 100, disbursed_date: today, payment_method: 'Cash', payment_ref: 'PAY-X' },
    });
    const res = await post(c.fin.entry.api, 'financial_advances', nv.body.id, 'submit', p.body.version);
    expect(res.status).toBe(422);
    expect(res.body.errors.map((e: { code: string; path: string }) => `${e.path}:${e.code}`)).toContain('/data/payment_proof:required');
    await attach(c, nv.body.id, 'ADV_PROOF');
    expect((await post(c.fin.entry.api, 'financial_advances', nv.body.id, 'submit', p.body.version)).status).toBe(200);
  });

  it('refuses an expense on an advance of another site', async () => {
    const c = await setup();
    const asg = await assignment(c, { vehicle_required: false, vehicle_not_required_reason: 'none', members: members(c.m1.user.id) });
    const [a] = await children(c.fin, 'advance', asg);
    const dis = await disburse(c, await approveAdvance(c, a!, 100), 100);
    const other = await newSite(db, R);
    const today = await dbDate(db, 'cal_today()');
    const res = await c.fin.entry.api.call('post', recPath('financial_advances'), { site_id: other.id, record_type: 'expense', data: { advance_id: dis.entity_id, expense_date: today, expense_kind: 'Fuel', amount: 5 } });
    // D58 (0407): the link is checked while the row is in entry, so the advance of another site is refused at creation
    expect(res.status).toBe(422);
    expect(res.body.errors[0].code).toBe('unknown_advance');
  });

  it('refuses an advance_id that is not an advance, and lists the advances of the site (D58)', async () => {
    const c = await setup();
    const asg = await assignment(c, { vehicle_required: false, vehicle_not_required_reason: 'none', members: members(c.m1.user.id) });
    const [a] = await children(c.fin, 'advance', asg);
    const dis = await disburse(c, await approveAdvance(c, a!, 100), 100);
    const today = await dbDate(db, 'cal_today()');
    const bad = await c.fin.entry.api.call('post', recPath('financial_advances'), { site_id: c.fin.site.id, record_type: 'expense', data: { advance_id: 'not-a-uuid', expense_date: today, expense_kind: 'Fuel', amount: 5 } });
    expect(bad.status).toBe(422);
    expect(bad.body.errors[0].code).toBe('unknown_advance');
    const ok = await c.fin.entry.api.call('post', recPath('financial_advances'), { site_id: c.fin.site.id, record_type: 'expense', data: { advance_id: dis.entity_id, expense_date: today, expense_kind: 'Fuel', amount: 5 } });
    expect(ok.status).toBe(201);
    const opts = await c.fin.entry.api.call('get', `/registers/financial_advances/advance-options?site_id=${c.fin.site.id}`);
    expect(opts.status).toBe(200);
    expect((opts.body.items as { entity_id: string }[]).map((i) => i.entity_id)).toContain(dis.entity_id);
    const none = await c.viewerCar.api.call('get', '/registers/financial_advances/advance-options');
    expect(none.status).toBe(403);
  });

  it('hides the amounts from users outside Finance, in the record, the search and the template (Q512)', async () => {
    const c = await setup();
    const asg = await assignment(c, { vehicle_required: false, vehicle_not_required_reason: 'none', members: members(c.m1.user.id) });
    const [a] = await children(c.fin, 'advance', asg);
    const ap = await approveAdvance(c, a!, AMOUNT);
    const mine = await c.fin.entry.api.call('get', recPath('financial_advances', ap.id));
    expect(mine.body.data.requested_amount).toBe(AMOUNT);
    const seen = await c.viewerFin.api.call('get', recPath('financial_advances', ap.id));
    expect(seen.status).toBe(200);
    expect(seen.body.data.amounts_hidden).toBe(true);
    expect(seen.body.data.requested_amount).toBeUndefined();
    expect(seen.body.data.approved_amount).toBeUndefined();
    const search = await c.viewerFin.api.call('get', `${recPath('financial_advances')}?q=${AMOUNT}`);
    // The search matches the digits anywhere in the masked record text, opaque IDs included, so a 4-digit amount can hit an unrelated
    // record by chance. What must hold: this advance is never returned for its amount, and no hit exposes an amount field.
    const hits = JSON.stringify(search.body.items);
    // The masked record itself can carry the digits by chance (random ids, site code). Then a hit is not a leak by amount, so the id check
    // only runs when the viewer's masked record does not contain the digits anywhere. The no-amount-field check below always runs.
    if (!JSON.stringify(seen.body).includes(String(AMOUNT))) expect(hits).not.toContain(ap.id);
    expect(hits).not.toMatch(/"(requested|approved|disbursed)_amount"/);
    const own = await c.fin.entry.api.call('get', `${recPath('financial_advances')}?q=${AMOUNT}`);
    expect((own.body.items as unknown[]).length).toBeGreaterThan(0);
    const cells = async (api: Actor['api']): Promise<string[]> => {
      const dl = await downloadTemplate(api, 'TPL-ADVANCES', '?prefill=true');
      expect(dl.status).toBe(200);
      const wb = await load(dl.buffer);
      const out: string[] = [];
      wb.eachSheet((ws) => ws.eachRow((row) => row.eachCell((cell) => out.push(String(cell.value ?? '')))));
      return out;
    };
    // exact cell match: a substring test also hits random IDs and codes that happen to contain the digits
    expect((await cells(c.viewerFin.api)).some((x) => x.trim() === String(AMOUNT))).toBe(false);
    // the top-up needs the entry holder: a read-only user is refused (403)
    const dis = await disburse(c, ap, AMOUNT);
    const denied = await c.viewerFin.api.call('post', `/registers/financial_advances/records/${dis.id}/top-up`, { requested_amount: 10 });
    expect(denied.status).toBe(403);
    const up = `/registers/financial_advances/records/${dis.id}/top-up`;
    expect((await c.fin.entry.api.call('post', up, { requested_amount: 10 })).status).toBe(428);
    expect((await c.fin.entry.api.call('post', up, { requested_amount: 10 }, { 'If-Match': `"${dis.version + 5}"` })).status).toBe(412);
    const noStep = await actor(app, db, { level: 'entry', grants: G('financial_advances', 'view', 'create', 'edit'), regions: [R], modules: null, stepUp: false });
    const stepRes = await noStep.api.call('post', up, { requested_amount: 10 }, { 'If-Match': `"${dis.version}"` });
    expect(stepRes.status).toBe(401);
    expect(stepRes.body.code).toBe('step_up_required');
    const top = await c.fin.entry.api.call('post', up, { requested_amount: 10 }, { 'If-Match': `"${dis.version}"` });
    expect(top.status).toBe(201);
    expect(top.body.data).toMatchObject({ parent_advance_id: dis.entity_id, advance_state: 'requested' });
  });
});

describe('milestones and gates do not change with the MOB tasks', () => {
  it('the MOB tasks count toward no milestone and sit in no gate condition', async () => {
    const rows = await q<{ code: string; counts_toward_milestone: boolean; has_documents: boolean }>(
      db, `SELECT code, counts_toward_milestone, has_documents FROM task_definitions WHERE code LIKE 'MOB-%'
        AND workflow_id = (SELECT id FROM workflow_definitions WHERE version = 1)`);
    expect(rows.map((r) => r.code).sort()).toEqual(['MOB-1', 'MOB-2', 'MOB-5']);
    expect(rows.every((r) => !r.counts_toward_milestone && !r.has_documents)).toBe(true);
    const gates = await q<{ n: string }>(db, `SELECT count(*) AS n FROM phase_gate_rules WHERE conditions::text ILIKE '%MOB%'`);
    expect(Number(gates[0]!.n)).toBe(0);
    const sla = await q<{ code: string; min_working_days: number; max_working_days: number; start_ref: string }>(
      db, `SELECT td.code, r.min_working_days, r.max_working_days, r.start_ref FROM sla_rules r JOIN task_definitions td ON td.id = r.task_def_id WHERE td.code LIKE 'MOB-%'
        AND td.workflow_id = (SELECT id FROM workflow_definitions WHERE version = 1) ORDER BY td.code`);
    expect(sla.map((s) => [s.min_working_days, s.max_working_days, s.start_ref])).toEqual([[2, 3, 'REC:procurement'], [2, 3, 'REC:procurement'], [2, 3, 'REC:procurement']]);
  });

  it('the same approvals give the same milestone and gate dates with or without the MOB tasks, also when a MOB task is approved', async () => {
    const withMob = await newSite(db);
    const without = await newSite(db);
    await allLocked(db, withMob);
    await allLocked(db, without);
    await db.query(`DELETE FROM task_instances WHERE site_id = $1 AND task_def_id IN (SELECT id FROM task_definitions WHERE code LIKE 'MOB-%')`, [without.id]);
    const days = [-9, -8, -7, -6];
    for (const [i, code] of ['A2', 'A3', 'A4', 'A5'].entries()) {
      const d = await dbDate(db, `cal_add_workdays(cal_today(), ${days[i]})`);
      await approve(db, withMob, code, d);
      await approve(db, without, code, d);
    }
    await approve(db, withMob, 'MOB-1', await dbDate(db, 'cal_today()'));
    const snap = async (s: { id: string }) => ({
      ms1: (await q(db, `SELECT ti.state::text AS state, ti.actual_date::text AS actual_date FROM task_instances ti JOIN task_definitions td ON td.id = ti.task_def_id WHERE ti.site_id = $1 AND td.code = 'MS1'`, [s.id]))[0],
      gates: await q(db, `SELECT g.link_code, e.status, e.gate_date::text AS gate_date FROM phase_gate_rules g, gate_eval($1, g.link_code) e WHERE g.workflow_id = (SELECT id FROM workflow_definitions WHERE version = 1) ORDER BY g.link_code`, [s.id]),
    });
    expect(await snap(withMob)).toEqual(await snap(without));
    expect((await snap(withMob)).ms1!.state).toBe('approved');
  });
});

describe('document rules judge the raw record, never the viewer-masked projection', () => {
  it('adds the slot of a document conditional on the advance amount for a reader who cannot see amounts', async () => {
    const c = await setup();
    const code = `ADV_AMT_${uniq()}`.slice(0, 30).toUpperCase();
    const spec = {
      kind: 'scanned_document', form_kind: null, name_en: 'Large advance form', name_ar: 'نموذج عهدة كبيرة', mandatory: false, condition_rule: { eq: ['record.data.requested_amount', 7351] },
      placements: [{ target: 'register', ref: 'financial_advances', record_type: 'advance' }], formats: ['pdf'], max_size_mb: 5, min_files: 1, max_files: null, photo_rules: null,
      expiry_tracked: false, blank_form_file_id: null, is_active: true,
    };
    const dt = await db.query(`INSERT INTO document_types (code, name_en, kind, is_active, lib_managed, published_version, needs_review, updated_at) VALUES ($1, 'Large advance form', 'scanned_document', false, true, 0, false, now()) RETURNING id`, [code]);
    try {
      await db.query('SELECT doc_apply_spec($1, $2::jsonb)', [dt.rows[0].id, JSON.stringify(spec)]);
      await db.query(`SELECT doc_snapshot_version($1, 'new_only', DATE '2024-01-01', 'test', 0)`, [dt.rows[0].id]);
      await db.query('UPDATE document_types SET is_active = true WHERE id = $1', [dt.rows[0].id]);
      const asg = await assignment(c);
      const adv = (await children(c.fin, 'advance', asg))[0]!;
      const p = await patch(c.fin.entry.api, 'financial_advances', adv.id, adv.version, { data: { advance_kind: 'Daily allowance', requested_amount: 7351 } });
      expect(p.status).toBe(200);

      // the viewer is not the custodian and holds no entry or approve cell: the amount is masked in what they are shown
      const shown = await c.viewerFin.api.call('get', recPath('financial_advances', adv.id));
      expect(shown.body.data).toMatchObject({ amounts_hidden: true });
      expect(shown.body.data.requested_amount).toBeUndefined();
      // ... and the slot rule still holds, because it reads the stored record
      const slots = await c.viewerFin.api.call('get', recPath('financial_advances', adv.id, '/slots'));
      expect(slots.status).toBe(200);
      expect((slots.body.items as { doc_code: string }[]).map((x) => x.doc_code)).toContain(code);
    } finally {
      await db.query('UPDATE document_types SET is_active = false WHERE id = $1', [dt.rows[0].id]);
    }
  });
});

describe('voiding a vehicle (migration 0119, audit C X4): its future reservations are cancelled, the past ones stay', () => {
  /** A reservation written straight as the definer (the shape fa_rules writes on a booking approval), `fromAgo`..`toAgo` days from today (negative = ahead). */
  async function reservation(vehicleEntity: string, bookingRecord: string, fromAgo: number, toAgo: number): Promise<string> {
    await db.query('BEGIN');
    try {
      await db.query('SET LOCAL ROLE sham_definer');
      const r = await db.query(
        `INSERT INTO vehicle_reservations (vehicle_entity_id, booking_entity_id, booking_record_id, period) VALUES ($1, gen_random_uuid(), $2, daterange(cal_today() - $3::int, cal_today() - $4::int + 1)) RETURNING id`,
        [vehicleEntity, bookingRecord, fromAgo, toAgo]);
      await db.query('COMMIT');
      return r.rows[0].id as string;
    } catch (e) {
      await db.query('ROLLBACK');
      throw e;
    }
  }
  const stateOf = async (id: string): Promise<string> => (await q<{ state: string }>(db, 'SELECT state FROM vehicle_reservations WHERE id = $1', [id]))[0]!.state;
  const voiderOf = (): Promise<Actor> => actor(app, db, { level: 'entry', grants: G('car_dispatcher', 'view', 'create', 'edit', 'delete'), regions: null, modules: null });

  it('a vehicle with no approved version in force: the future reservation is cancelled with an audit row, past and running ones stay', async () => {
    const c = await setup();
    const voider = await voiderOf();
    // an approved booking (the record the reservations point at) and a vehicle that was never approved
    const veh = await newVehicle(c);
    const a1 = await assignment(c, { advance_required: false, advance_not_required_reason: 'none' });
    const booked = await reserve(c, (await children(c.car, 'booking', a1))[0]!, veh);
    const draft = await mk(c.car, 'vehicle', { plate_no: `V-${uniq()}`, vehicle_type: 'Van', home_region: 'Tripoli', permit_expiry: '2030-01-01', insurance_expiry: '2030-01-01', vehicle_status: 'available' }, false);
    const past = await reservation(draft.entity_id, booked.id, 12, 10);
    const running = await reservation(draft.entity_id, booked.id, 1, -1);
    const future = await reservation(draft.entity_id, booked.id, -5, -7);
    const res = await voider.api.call('post', recPath('car_dispatcher', draft.id, '/void'), { reason: 'Vehicle sold' }, { 'If-Match': `"${draft.version}"` });
    expect(res.status).toBe(200);
    expect(res.body.state).toBe('voided');
    expect(await stateOf(future)).toBe('cancelled');
    expect(await stateOf(past)).toBe('reserved');
    expect(await stateOf(running)).toBe('reserved');
    const audit = await q<{ reason: string; after: { reservations: { reservation_id: string }[] } }>(db,
      `SELECT reason, after FROM audit_log WHERE action = 'vehicle_reservations_cancel' AND entity_id = $1`, [draft.id]);
    expect(audit).toHaveLength(1);
    expect(audit[0]!.reason).toBe('Vehicle sold');
    expect(audit[0]!.after.reservations.map((x) => x.reservation_id)).toEqual([future]);
    // the approved vehicle's own reservation is untouched
    expect((await q<{ n: number }>(db, `SELECT count(*)::int AS n FROM vehicle_reservations WHERE vehicle_entity_id = $1 AND state = 'reserved'`, [veh.entity_id]))[0]!.n).toBe(1);
  });

  it('voiding a draft new version of a vehicle in force cancels nothing', async () => {
    const c = await setup();
    const voider = await voiderOf();
    const veh = await newVehicle(c);
    const a1 = await assignment(c, { advance_required: false, advance_not_required_reason: 'none' });
    const booked = await reserve(c, (await children(c.car, 'booking', a1))[0]!, veh);
    const future = await reservation(veh.entity_id, booked.id, -20, -22);
    const nv = await c.car.entry.api.call('post', recPath('car_dispatcher', veh.id, '/versions'), undefined, { 'If-Match': `"${veh.version}"` });
    expect(nv.status).toBe(201);
    const res = await voider.api.call('post', recPath('car_dispatcher', nv.body.id, '/void'), { reason: 'Edit dropped' }, { 'If-Match': `"${nv.body.version}"` });
    expect(res.status).toBe(200);
    expect(await stateOf(future)).toBe('reserved');
    expect(await q(db, `SELECT 1 FROM audit_log WHERE action = 'vehicle_reservations_cancel' AND entity_id = $1`, [nv.body.id])).toHaveLength(0);
  });
});
