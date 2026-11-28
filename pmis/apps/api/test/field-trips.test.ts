import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { newSite } from './calc-helpers';
import { startApp, superDb } from './helpers';
import { G, regCell } from './reg-helpers';
import { actor, plainAdmin, type Actor } from './wf-helpers';

/**
 * Migration 0824 (owner voice decisions 2026-11-28): the field trip request - a vehicle, an advance and/or the PMO assignment letter from any
 * plan step or visit, the procurement and permits preconditions, and the request/completion notifications. Region 7; the register-cell lock of
 * the other register suites (770101).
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

interface Ctx { admin: Actor; engineer: Actor; carEntry: Actor; carReview: Actor; finEntry: Actor; site: { id: string } }

async function setup(opts: { permit?: boolean; procurement?: 'none' | 'entry' | 'approved' } = {}): Promise<Ctx> {
  const { permit = true, procurement = 'none' } = opts;
  const admin = await plainAdmin(app, db);
  const engineer = await actor(app, db, { regions: [R], modules: null });
  const carEntry = await actor(app, db, { level: 'entry', grants: G('car_dispatcher', 'view', 'create', 'edit'), regions: [R], modules: null });
  const carReview = await actor(app, db, { level: 'review', grants: G('car_dispatcher', 'view', 'edit'), regions: [R], modules: null });
  const finEntry = await actor(app, db, { level: 'entry', grants: G('financial_advances', 'view', 'create', 'edit'), regions: [R], modules: null });
  await db.query(`UPDATE document_types SET is_active = true WHERE code = 'assignment_letter'`);
  await globalCell('car_dispatcher', 1, [carEntry.user.id]);
  await globalCell('car_dispatcher', 2, [carReview.user.id]);
  // region-scoped for the site-scoped register: a parallel file may replace the GLOBAL cell of financial_advances, and the region cell wins over it.
  await regCell(db, 'financial_advances', R, 'entry', { user: [finEntry.user.id] });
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
  return { admin, engineer, carEntry, carReview, finEntry, site };
}

const trip = (c: Ctx, over: Record<string, unknown> = {}) =>
  c.admin.api.call('post', '/field-trips', {
    site_id: c.site.id,
    engineer_user_ids: [c.engineer.user.id],
    from_date: '2026-12-01',
    to_date: '2026-12-03',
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
    expect(booking.rows[0].data.assignment_letter).toBe(true);
    expect(booking.rows[0].data.visit_reason).toBe('installation');
    expect(booking.rows[0].created_by).toBe(c.admin.user.id);
    const advance = await db.query(`SELECT data FROM register_records WHERE id = $1`, [res.body.advances[0].record_id]);
    expect(advance.rows[0].data.field_trip_ref).toBe(ref);
    expect(advance.rows[0].data.custodian_user_id).toBe(c.engineer.user.id);
    // the letter slot on the booking, tied to the site so the Site Documents tab lists it
    const slot = await db.query(
      `SELECT s.id FROM document_slots s JOIN document_types dt ON dt.id = s.doc_type_id
       WHERE s.register_entity_id = $1 AND dt.code = 'assignment_letter' AND s.site_id = $2 AND s.status = 'missing'`,
      [booking.rows[0].entity_id, c.site.id],
    );
    expect(slot.rows).toHaveLength(1);
    // the request notifications: the holders of the two registers (trip_request) and the assigned engineer (trip_assigned)
    expect((await notes(c.carEntry.user.id)).rows.map((n) => n.kind)).toContain('trip_request');
    expect((await notes(c.finEntry.user.id)).rows.map((n) => n.kind)).toContain('trip_request');
    const eng = (await notes(c.engineer.user.id)).rows;
    expect(eng.map((n) => n.kind)).toContain('trip_assigned');
    expect(eng.find((n) => n.kind === 'trip_assigned')?.link).toContain(res.body.bookings[0].record_id);
  });

  it('a letter alone still opens the booking draft (the trip carrier record)', async () => {
    const c = await setup();
    const res = await trip(c, { vehicle: false, advance: false, letter: true });
    expect(res.status).toBe(201);
    expect(res.body.bookings).toHaveLength(1);
    expect(res.body.advances).toHaveLength(0);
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
  });

  it('does not duplicate what is already open (the draft counts, not only approved records)', async () => {
    const c = await setup();
    const first = await trip(c);
    expect(first.status).toBe(201);
    const second = await trip(c);
    expect(second.status).toBe(201);
    expect(second.body.bookings).toHaveLength(0);
    expect(second.body.advances).toHaveLength(0);
    expect(second.body.existing).toHaveLength(2);
    const count = await db.query(`SELECT count(*)::int AS n FROM register_records WHERE data ->> 'field_trip_ref' = $1`, [first.body.field_trip_ref]);
    expect(count.rows[0].n).toBe(2);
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
    const booking = await db.query(`SELECT entity_id FROM register_records WHERE id = $1`, [res.body.bookings[0].record_id]);
    const slot = await db.query(
      `SELECT s.id FROM document_slots s JOIN document_types dt ON dt.id = s.doc_type_id WHERE s.register_entity_id = $1 AND dt.code = 'assignment_letter'`,
      [booking.rows[0].entity_id],
    );
    expect(slot.rows).toHaveLength(1);
    await db.query(
      `INSERT INTO document_files (slot_id, file_group_id, original_name, stored_name, storage_key, mime_type, size_bytes, sha256, uploaded_by)
       VALUES ($1, gen_random_uuid(), 'letter.pdf', 'letter.pdf', $2, 'application/pdf', 10, 'x', $3)`,
      [slot.rows[0].id, `ltr/${Date.now()}`, c.admin.user.id],
    );
    const eng = (await notes(c.engineer.user.id)).rows;
    expect(eng.map((n) => n.kind)).toContain('trip_letter_issued');
    expect(eng.find((n) => n.kind === 'trip_letter_issued')?.link).toContain(res.body.bookings[0].record_id);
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
    const booking = await db.query(`SELECT entity_id FROM register_records WHERE id = $1`, [res.body.bookings[0].record_id]);
    const slot = await db.query(
      `SELECT s.id FROM document_slots s JOIN document_types dt ON dt.id = s.doc_type_id WHERE s.register_entity_id = $1 AND dt.code = 'assignment_letter'`,
      [booking.rows[0].entity_id],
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
