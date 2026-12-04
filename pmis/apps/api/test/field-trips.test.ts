import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newSite } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G, regCell } from './reg-helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

/**
 * Migrations 0824-0825: the field trip request - a vehicle, an advance and/or the PMO assignment letter from
 * any plan step or visit, the procurement and ACCESS-PERMIT preconditions, and the request/completion notifications. 0825 moves the letter into
 * the Site Requests register (permits_hse renamed) as a one-level draft whose slot the register slot sync opens. Region 7; the register-cell
 * lock of the other register suites (770101).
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

async function globalCell(key: string, level: 1 | 2 | 3, users: string[]): Promise<void> {
  await db.query('DELETE FROM matrix_cells WHERE register_key = $1 AND level = $2 AND region_id IS NULL', [key, level]);
  const c = await db.query(`INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at) VALUES ($1, $2, 'any_one'::"MatrixRule", NULL, true, now()) RETURNING id`, [key, level]);
  for (const u of users) await db.query(`INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id) VALUES ($1, 'user'::"AssigneeKind", $2)`, [c.rows[0].id, u]);
}

interface Ctx { admin: Actor; engineer: Actor; carEntry: Actor; carReview: Actor; finEntry: Actor; siteReqEntry: Actor; site: { id: string } }

async function setup(opts: { permit?: boolean; procurement?: 'none' | 'entry' | 'approved' } = {}): Promise<Ctx> {
  const { permit = true, procurement = 'none' } = opts;
  const admin = await plainAdmin(app, db);
  const engineer = await actor(app, db, { regions: [R], modules: null });
  const carEntry = await actor(app, db, { level: 'entry', grants: G('car_dispatcher', 'view', 'create', 'edit'), regions: [R], modules: null });
  const carReview = await actor(app, db, { level: 'review', grants: G('car_dispatcher', 'view', 'edit'), regions: [R], modules: null });
  const finEntry = await actor(app, db, { level: 'entry', grants: G('financial_advances', 'view', 'create', 'edit'), regions: [R], modules: null });
  const siteReqEntry = await actor(app, db, { level: 'entry', grants: G('permits_hse', 'view', 'create', 'edit'), regions: [R], modules: null });
  await db.query(`UPDATE document_types SET is_active = true WHERE code = 'assignment_letter'`);
  await globalCell('car_dispatcher', 1, [carEntry.user.id]);
  await globalCell('car_dispatcher', 2, [carReview.user.id]);
  // region-scoped for the site-scoped register: a parallel file may replace the GLOBAL cell of financial_advances, and the region cell wins over it.
  await regCell(db, 'financial_advances', R, 'entry', { user: [finEntry.user.id] });
  // region-scoped like financial_advances: levels-permits/expiry-radar suites write region-7 permits_hse cells, and a region cell wins over the GLOBAL one.
  await regCell(db, 'permits_hse', R, 'entry', { user: [siteReqEntry.user.id] });
  const site = await newSite(db, R);
  if (permit) {
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'permits_hse_te', NULL, $1, $2, false, 2, '{"permit_type": "civil", "status": "Applied"}'::jsonb, $3, now())`,
      [site.id, R, admin.user.id],
    );
  }
  if (procurement !== 'none') {
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at, state)
       VALUES (gen_random_uuid(), 'procurement', 'pr', $1, $2, false, 3, '{"scope": "Survey"}'::jsonb, $3, now(), $4)`,
      [site.id, R, admin.user.id, procurement],
    );
  }
  return { admin, engineer, carEntry, carReview, finEntry, siteReqEntry, site };
}

// relative dates: a fixed window goes red (late) once it lies in the past
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** Dates counted from today, so the plan-row dots do not turn red as the calendar moves past a fixed date. */
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

const trip = (c: Ctx, over: Record<string, unknown> = {}) =>
  c.admin.api.call('post', '/field-trips', {
    site_id: c.site.id,
    engineer_user_ids: [c.engineer.user.id],
    from_date: isoDay(new Date()),
    to_date: isoDay(new Date(Date.now() + 2 * 86400000)),
    from_date: inDays(3),
    to_date: inDays(5),
    vehicle: true,
    advance: true,
    letter: true,
    reason: 'installation',
    ...over,
  });

const notes = (userId: string) => db.query(`SELECT kind, title, link FROM notifications WHERE user_id = $1 ORDER BY created_at`, [userId]);

describe('the field trip request (0824)', () => {
  it('opens the booking and the advance drafts, the letter slot and the request notifications', async () => {
    const c = await setup();
    const res = await trip(c);
    expect(res.status).toBe(201);
    const ref = res.body.field_trip_ref as string;
    expect(res.body.bookings).toHaveLength(1);
    expect(res.body.advances).toHaveLength(1);
    const booking = await db.query(`SELECT entity_id, data, created_by FROM register_records WHERE id = $1`, [res.body.bookings[0].record_id]);
    expect(booking.rows[0].data.field_trip_ref).toBe(ref);
    expect(booking.rows[0].data.visit_reason).toBe('installation');
    expect(booking.rows[0].created_by).toBe(c.admin.user.id);
    const advance = await db.query(`SELECT data FROM register_records WHERE id = $1`, [res.body.advances[0].record_id]);
    expect(advance.rows[0].data.field_trip_ref).toBe(ref);
    expect(advance.rows[0].data.custodian_user_id).toBe(c.engineer.user.id);
    // 0825: the letter is a Site Requests record (one approval level by the levels_by_kind rule), its slot opened by the register slot sync
    expect(res.body.site_requests).toHaveLength(1);
    const letter = await db.query(`SELECT entity_id, site_id, levels_required, data FROM register_records WHERE id = $1`, [res.body.site_requests[0].record_id]);
    expect(letter.rows[0].data.request_kind).toBe('assignment_letter');
    expect(letter.rows[0].data.field_trip_ref).toBe(ref);
    expect(letter.rows[0].data.engineer_user_id).toBe(c.engineer.user.id);
    expect(letter.rows[0].levels_required).toBe(1);
    expect(letter.rows[0].site_id).toBe(c.site.id);
    const slot = await db.query(
      `SELECT s.id FROM document_slots s JOIN document_types dt ON dt.id = s.doc_type_id
       WHERE s.register_entity_id = $1 AND dt.code = 'assignment_letter' AND s.site_id = $2 AND s.status = 'missing'`,
      [letter.rows[0].entity_id, c.site.id],
    );
    expect(slot.rows).toHaveLength(1);
    // the request notifications: the holders of the three registers (trip_request) and the assigned engineer (trip_assigned)
    expect((await notes(c.carEntry.user.id)).rows.map((n) => n.kind)).toContain('trip_request');
    expect((await notes(c.finEntry.user.id)).rows.map((n) => n.kind)).toContain('trip_request');
    expect((await notes(c.siteReqEntry.user.id)).rows.map((n) => n.kind)).toContain('trip_request');
    const eng = (await notes(c.engineer.user.id)).rows;
    expect(eng.map((n) => n.kind)).toContain('trip_assigned');
    expect(eng.find((n) => n.kind === 'trip_assigned')?.link).toContain(res.body.site_requests[0].record_id);
  });

  it('a letter alone opens a Site Requests draft, not a booking (0825)', async () => {
    const c = await setup();
    const res = await trip(c, { vehicle: false, advance: false, letter: true });
    expect(res.status).toBe(201);
    expect(res.body.bookings).toHaveLength(0);
    expect(res.body.advances).toHaveLength(0);
    expect(res.body.site_requests).toHaveLength(1);
    const letter = await db.query(`SELECT register_key, record_type, levels_required, data FROM register_records WHERE id = $1`, [res.body.site_requests[0].record_id]);
    expect(letter.rows[0].register_key).toBe('permits_hse');
    expect(letter.rows[0].data.request_kind).toBe('assignment_letter');
  });

  it('refuses a site whose procurement is not approved yet, and a site without any permit request', async () => {
    const c = await setup({ procurement: 'entry' });
    const res = await trip(c);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('procurement_pending');
    const c2 = await setup({ permit: false });
    const res2 = await trip(c2);
    expect(res2.status).toBe(422);
    expect(res2.body.code).toBe('permit_missing');
    // 0825: a letter or a visit alone is not access - the gate counts access permits only
    const c3 = await setup({ permit: false });
    await db.query(
      `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, levels_required, data, created_by, level_opened_at)
       VALUES (gen_random_uuid(), 'permits_hse', NULL, $1, $2, false, 1, '{"request_kind": "assignment_letter"}'::jsonb, $3, now())`,
      [c3.site.id, R, c3.admin.user.id],
    );
    const res3 = await trip(c3);
    expect(res3.status).toBe(422);
    expect(res3.body.code).toBe('permit_missing');
  });

  it('decX10: the site stays visible with its blockers, and the two switches in the Daily Plan settings let the request through', async () => {
    const c = await setup({ procurement: 'entry' });
    const c2 = await setup({ permit: false });
    const st = await c.admin.api.call('get', `/field-trips/status?site_id=${c.site.id}`);
    expect(st.status).toBe(200);
    expect(st.body.blockers).toEqual({ procurement: true, access: false });
    expect((await c2.admin.api.call('get', `/field-trips/status?site_id=${c2.site.id}`)).body.blockers).toEqual({ procurement: false, access: true });
    const cfg = await c.admin.api.call('get', '/settings/daily-plan');
    expect(cfg.body.request_gate).toEqual({ procurement: true, access: true });
    const put = (rg: Record<string, boolean>, version: number, reason: string) => c.admin.api.call('put', '/settings/daily-plan', {
      columns: cfg.body.columns, default_region_scope: cfg.body.default_region_scope, auto_lock_time: cfg.body.auto_lock_time,
      reminder_hour: cfg.body.reminder_hour, discipline_view: cfg.body.discipline_view, request_gate: rg, reason,
    }, { 'if-match': `"${version}"` });
    const bad = await put({ procurement: 'no' } as unknown as Record<string, boolean>, cfg.body.version, 'Bad gate (synthetic)');
    expect(bad.status).toBe(422);
    const off = await put({ procurement: false, access: false }, cfg.body.version, 'Gate off (synthetic)');
    expect(off.status).toBe(200);
    try {
      expect(off.body.request_gate).toEqual({ procurement: false, access: false });
      expect((await c.admin.api.call('get', `/field-trips/status?site_id=${c.site.id}`)).body.blockers).toEqual({ procurement: false, access: false });
      expect((await trip(c)).status).toBe(201);
      expect((await trip(c2)).status).toBe(201);
    } finally {
      const on = await put({ procurement: true, access: true }, off.body.version, 'Gate back on (synthetic)');
      expect(on.status).toBe(200);
    }
    expect((await trip(await setup({ procurement: 'entry' }))).body.code).toBe('procurement_pending');
  });

  it('does not duplicate what is already open (the draft counts, not only approved records)', async () => {
    const c = await setup();
    const first = await trip(c);
    expect(first.status).toBe(201);
    const second = await trip(c);
    expect(second.status).toBe(201);
    expect(second.body.bookings).toHaveLength(0);
    expect(second.body.advances).toHaveLength(0);
    expect(second.body.site_requests).toHaveLength(0);
    expect(second.body.existing).toHaveLength(3);
    const count = await db.query(`SELECT count(*)::int AS n FROM register_records WHERE data ->> 'field_trip_ref' = $1`, [first.body.field_trip_ref]);
    expect(count.rows[0].n).toBe(3);
    // the extend-instead prompt shows the drafts
    const open = await c.admin.api.call('get', `/field-trips/open?site_id=${c.site.id}&engineer_user_id=${c.engineer.user.id}`);
    expect(open.status).toBe(200);
    expect(open.body.items.map((i: Record<string, unknown>) => i.kind).sort()).toEqual(['advance', 'booking']);
  });

  it('the approval of the booking and the advance notifies the engineer and the requester (completion)', async () => {
    const c = await setup();
    const res = await trip(c);
    expect(res.status).toBe(201);
    // the dispatcher's reason for a vehicle-less booking and the Finance Officer's kind and amount complete the drafts before approval
    await db.query(`UPDATE register_records SET state = 'approved', data = data || '{"waiting_reason": "Awaiting the dispatcher"}'::jsonb WHERE id = $1`, [res.body.bookings[0].record_id]);
    await db.query(`UPDATE register_records SET state = 'approved', data = data || '{"advance_kind": "Fuel", "requested_amount": 100}'::jsonb WHERE id = $1`, [res.body.advances[0].record_id]);
    const eng = (await notes(c.engineer.user.id)).rows.map((n) => n.kind);
    expect(eng).toContain('trip_vehicle_issued');
    expect(eng).toContain('trip_advance_issued');
    const req = (await notes(c.admin.user.id)).rows.map((n) => n.kind);
    expect(req).toContain('trip_vehicle_issued');
    expect(req).toContain('trip_advance_issued');
  });

  it('the signed scan landing in the letter slot notifies the engineer and the requester', async () => {
    const c = await setup();
    const res = await trip(c, { vehicle: false, advance: false, letter: true });
    expect(res.status).toBe(201);
    const letter = await db.query(`SELECT entity_id FROM register_records WHERE id = $1`, [res.body.site_requests[0].record_id]);
    const slot = await db.query(
      `SELECT s.id FROM document_slots s JOIN document_types dt ON dt.id = s.doc_type_id WHERE s.register_entity_id = $1 AND dt.code = 'assignment_letter'`,
      [letter.rows[0].entity_id],
    );
    expect(slot.rows).toHaveLength(1);
    await db.query(
      `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
       VALUES ($1, gen_random_uuid(), 'letter.pdf', 'letter.pdf', $2, 'application/pdf', 10, 'x', $3)`,
      [slot.rows[0].id, `ltr/${Date.now()}`, c.admin.user.id],
    );
    const eng = (await notes(c.engineer.user.id)).rows;
    expect(eng.map((n) => n.kind)).toContain('trip_letter_issued');
    expect(eng.find((n) => n.kind === 'trip_letter_issued')?.link).toContain(res.body.site_requests[0].record_id);
    expect((await notes(c.admin.user.id)).rows.map((n) => n.kind)).toContain('trip_letter_issued');
  });
  it('the plan-row dots: yellow while waiting, green when done, red when late', async () => {
    const c = await setup();
    const res = await trip(c);
    const status = async () => (await c.admin.api.call('get', `/field-trips/status?site_id=${c.site.id}`)).body;
    let st = await status();
    expect(st.vehicle.state).toBe('yellow');
    expect(st.advance.state).toBe('yellow');
    expect(st.letter.state).toBe('yellow');
    expect(st.vehicle.holder).toBeTruthy();
    await db.query(`UPDATE register_records SET state = 'approved', data = data || '{"waiting_reason": "Awaiting the dispatcher"}'::jsonb WHERE id = $1`, [res.body.bookings[0].record_id]);
    await db.query(`UPDATE register_records SET state = 'approved', data = data || '{"advance_kind": "Fuel", "requested_amount": 100}'::jsonb WHERE id = $1`, [res.body.advances[0].record_id]);
    st = await status();
    expect(st.vehicle.state).toBe('green');
    expect(st.advance.state).toBe('green');
    expect(st.letter.state).toBe('yellow');
    const letter = await db.query(`SELECT entity_id FROM register_records WHERE id = $1`, [res.body.site_requests[0].record_id]);
    const slot = await db.query(
      `SELECT s.id FROM document_slots s JOIN document_types dt ON dt.id = s.doc_type_id WHERE s.register_entity_id = $1 AND dt.code = 'assignment_letter'`,
      [letter.rows[0].entity_id],
    );
    await db.query(
      `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
       VALUES ($1, gen_random_uuid(), 'letter.pdf', 'letter.pdf', $2, 'application/pdf', 10, 'x', $3)`,
      [slot.rows[0].id, `ltr2/${Date.now()}`, c.admin.user.id],
    );
    st = await status();
    expect(st.letter.state).toBe('green');
  });

  it('a request past its dates still waiting is red, and the engineer escalates it to the register holders', async () => {
    const c = await setup();
    const res = await trip(c, { from_date: '2026-11-01', to_date: '2026-11-02', advance: false, letter: false });
    expect(res.status).toBe(201);
    const st = (await c.admin.api.call('get', `/field-trips/status?site_id=${c.site.id}`)).body;
    expect(st.vehicle.state).toBe('red');
    expect(st.advance).toBeNull();
    expect(st.letter).toBeNull();
    const esc = await c.engineer.api.call('post', '/field-trips/escalate', { record_id: res.body.bookings[0].record_id });
    expect(esc.status).toBe(200);
    expect(esc.body.notified).toBeGreaterThan(0);
    // the escalation goes one matrix level up (17:27): the review holder of the dispatcher, not the entry holder
    expect((await notes(c.carReview.user.id)).rows.map((n) => n.kind)).toContain('trip_escalation');
    expect((await notes(c.admin.user.id)).rows.map((n) => n.kind)).toContain('trip_escalation');
    const other = await actor(app, db, { regions: [R], modules: null });
    const denied = await other.api.call('post', '/field-trips/escalate', { record_id: res.body.bookings[0].record_id });
    expect(denied.status).toBe(403);
    const again = await c.engineer.api.call('post', '/field-trips/escalate', { record_id: res.body.advances[0]?.record_id ?? res.body.bookings[0].record_id });
    expect(again.status).toBe(200);
  });
});
