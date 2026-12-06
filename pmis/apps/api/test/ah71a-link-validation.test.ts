import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';

/**
 * AH-71 group (a) — entry-time validation of the register links (registers best-practice review 2026-12-05 §2.7):
 *   4160 (G-B05) table links: cluster / company contact / document slot, checked in entry for the first time.
 *   4161 (G-B06) Car Dispatcher / Financial Advances links: the submit-time fa_rules mirrored at entry.
 *   4162 (G-B07) contractor/company links: approved company record, company type where declared, active party.
 *   4163 (G-B03) enforce = true on the 38 links whose generic rule already governs them; the four that stay off are asserted too.
 * Every case runs inside a transaction that is rolled back, so no record stays in the shared database.
 */
const REGION = 7;
const PREFIX = `ah71a${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const insert = (key: string, siteId: string | null, state: string, data: Record<string, unknown>, type: string | null = null, entityId: string | null = null) => db.query(
  `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
   VALUES (coalesce($8::uuid, gen_random_uuid()), $1, $2, $3, $4, false, true, $5, 1, 3, 0, $6, $7::jsonb) RETURNING id, entity_id`,
  [key, type, siteId, REGION, state, adminId, JSON.stringify(data), entityId]);

const fails = async (run: () => Promise<unknown>) => {
  await db.query('SAVEPOINT a');
  await expect(run()).rejects.toThrow();
  await db.query('ROLLBACK TO a');
};

describe('table link validation (migration 4160, G-B05)', () => {
  it('refuses an unknown cluster, an inactive contact and a document of another site; accepts the real ones', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}A`.toUpperCase() });
    const other = await makeSite(db, REGION, { prefix: `${PREFIX}B`.toUpperCase() });
    const cluster = (await db.query(`INSERT INTO clusters (cluster_code, region_id, is_global) VALUES ($1, $2, false) RETURNING id`, [`${PREFIX}-CL`, REGION])).rows[0].id as string;
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'supplier', true) RETURNING id`, [`${PREFIX} Supplier`])).rows[0].id as string;
    const contact = (await db.query(`INSERT INTO company_contacts (party_id, name, is_active) VALUES ($1, $2, true) RETURNING id`, [party, `${PREFIX} Contact`])).rows[0].id as string;
    const deadParty = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'supplier', false) RETURNING id`, [`${PREFIX} Dead Supplier`])).rows[0].id as string;
    const deadContact = (await db.query(`INSERT INTO company_contacts (party_id, name, is_active) VALUES ($1, $2, true) RETURNING id`, [deadParty, `${PREFIX} Dead Contact`])).rows[0].id as string;
    const docType = (await db.query(`INSERT INTO document_types (code, name_en) VALUES ($1, $2) RETURNING id`, [`${PREFIX}-DT`, `${PREFIX} doc type`])).rows[0].id as string;
    const slot = (await db.query(`INSERT INTO document_slots (site_id, region_id, doc_type_id, status) VALUES ($1, $2, $3, 'missing') RETURNING id`, [site.id, REGION, docType])).rows[0].id as string;
    const farSlot = (await db.query(`INSERT INTO document_slots (site_id, region_id, doc_type_id, status) VALUES ($1, $2, $3, 'missing') RETURNING id`, [other.id, REGION, docType])).rows[0].id as string;

    await fails(() => insert('rf_design', site.id, 'entry', { cluster_link_id: 'not-an-id' }));
    await fails(() => insert('rf_design', site.id, 'entry', { cluster_link_id: '11111111-1111-4111-8111-111111111111' }));
    await fails(() => insert('rf_design', site.id, 'entry', { site_owner_contact_id: deadContact }));
    await fails(() => insert('rf_design', site.id, 'entry', { hld_doc_id: farSlot }));
    await fails(() => insert('meetings', null, 'entry', { minutes_doc_id: '11111111-1111-4111-8111-111111111111' }));
    await fails(() => insert('acquisition', site.id, 'entry', { owner_contact_id: 'not-an-id' }));

    const ok = await insert('rf_design', site.id, 'entry', { cluster_link_id: cluster, site_owner_contact_id: contact, hld_doc_id: slot, frequency_license_doc_id: slot });
    expect(ok.rows[0].id).toBeTruthy();
    const okMinutes = await insert('meetings', null, 'entry', { minutes_doc_id: farSlot });
    expect(okMinutes.rows[0].id).toBeTruthy(); // minutes_doc_id declares same_site = false
    const okOwner = await insert('acquisition', site.id, 'entry', { owner_contact_id: contact });
    expect(okOwner.rows[0].id).toBeTruthy();
    await insert('rf_design', site.id, 'entry', { cluster_link_id: '' }); // empty drops the key
    await db.query('ROLLBACK');
  });

  it('runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4160_ah71a_table_link_validation.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    await db.query('ROLLBACK');
  });
});

describe('Car Dispatcher / Financial Advances entry links (migration 4161, G-B06)', () => {
  it('refuses a bogus assignment, a parent of another assignment and an unknown vehicle; accepts the approved ones', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}C`.toUpperCase() });
    const proc = await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-PO1`, pr_no: `${PREFIX}-PR1`, order_status: 'Active', scope: 'Survey' });
    const proc2 = await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-PO2`, pr_no: `${PREFIX}-PR2`, order_status: 'Active', scope: 'Survey' });
    const vehicle = await insert('car_dispatcher', null, 'approved', { plate_no: `${PREFIX}-V`, vehicle_status: 'available', permit_expiry: '2030-01-01', insurance_expiry: '2030-01-01' }, 'vehicle');
    const parent = await insert('car_dispatcher', site.id, 'approved', { procurement_record_id: proc.rows[0].entity_id, site_id: site.id, from_date: '2026-11-10', to_date: '2026-11-12' }, 'booking');
    const otherParent = await insert('car_dispatcher', site.id, 'approved', { procurement_record_id: proc2.rows[0].entity_id, site_id: site.id, from_date: '2026-11-10', to_date: '2026-11-12' }, 'booking');
    const advance = await insert('financial_advances', site.id, 'approved', { procurement_record_id: proc.rows[0].entity_id, advance_state: 'disbursed' }, 'advance');
    const otherAdvance = await insert('financial_advances', site.id, 'approved', { procurement_record_id: proc2.rows[0].entity_id, advance_state: 'disbursed' }, 'advance');

    await fails(() => insert('car_dispatcher', site.id, 'entry', { procurement_record_id: '11111111-1111-4111-8111-111111111111', site_id: site.id }, 'booking'));
    await fails(() => insert('car_dispatcher', site.id, 'entry', { procurement_record_id: proc.rows[0].entity_id, site_id: '11111111-1111-4111-8111-111111111112' }, 'booking'));
    await fails(() => insert('car_dispatcher', site.id, 'entry', { procurement_record_id: proc.rows[0].entity_id, parent_booking_id: vehicle.rows[0].entity_id }, 'booking'));
    await fails(() => insert('car_dispatcher', site.id, 'entry', { procurement_record_id: proc.rows[0].entity_id, parent_booking_id: otherParent.rows[0].entity_id }, 'booking'));
    await fails(() => insert('car_dispatcher', site.id, 'entry', { procurement_record_id: proc.rows[0].entity_id, vehicle_id: '11111111-1111-4111-8111-111111111111' }, 'booking'));
    await fails(() => insert('financial_advances', site.id, 'entry', { procurement_record_id: 'not-an-id' }, 'advance'));
    await fails(() => insert('financial_advances', site.id, 'entry', { procurement_record_id: proc.rows[0].entity_id, parent_advance_id: otherAdvance.rows[0].entity_id }, 'advance'));

    const okBooking = await insert('car_dispatcher', site.id, 'entry', { procurement_record_id: proc.rows[0].entity_id, site_id: site.id, parent_booking_id: parent.rows[0].entity_id, vehicle_id: vehicle.rows[0].entity_id, from_date: '2026-11-13', to_date: '2026-11-15' }, 'booking');
    expect(okBooking.rows[0].id).toBeTruthy();
    const okAdvance = await insert('financial_advances', site.id, 'entry', { procurement_record_id: proc.rows[0].entity_id, parent_advance_id: advance.rows[0].entity_id }, 'advance');
    expect(okAdvance.rows[0].id).toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4161_ah71a_fa_entry_links.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    await db.query('ROLLBACK');
  });
});

describe('contractor/company link validation (migration 4162, G-B07)', () => {
  it('refuses a bogus id, a team id where a company is declared, and a suspended company; accepts a company and a team where the link declares no type', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}D`.toUpperCase() });
    const party = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', true) RETURNING id`, [`${PREFIX} Company`])).rows[0].id as string;
    // a company record's entity id is its party id (0061/0065)
    await insert('contractors', null, 'approved', { contractor_name: `${PREFIX} Company` }, 'company', party);
    const team = await insert('contractors', null, 'approved', { team_name: `${PREFIX} Team` }, 'team');
    const deadParty = (await db.query(`INSERT INTO external_parties (name, type, is_active) VALUES ($1, 'cw_contractor', false) RETURNING id`, [`${PREFIX} Dead Company`])).rows[0].id as string;
    await insert('contractors', null, 'approved', { contractor_name: `${PREFIX} Dead Company` }, 'company', deadParty);

    await fails(() => insert('deliverables', null, 'entry', { contractor_id: '11111111-1111-4111-8111-111111111111' }));
    await fails(() => insert('deliverables', null, 'entry', { contractor_id: team.rows[0].entity_id }));
    await fails(() => insert('deliverables', null, 'entry', { contractor_id: deadParty }));
    await fails(() => insert('rf_design', site.id, 'entry', { site_owner_company_id: team.rows[0].entity_id }));
    await fails(() => insert('warranty_dlp', site.id, 'entry', { contractor_record_id: 'not-an-id' }));

    const ok = await insert('deliverables', null, 'entry', { contractor_id: party });
    expect(ok.rows[0].id).toBeTruthy();
    const okTeam = await insert('contract_boq', null, 'entry', { contractor_record_id: team.rows[0].entity_id });
    expect(okTeam.rows[0].id).toBeTruthy(); // contract_boq declares no record type: a team passes
    const okOwner = await insert('acquisition', site.id, 'entry', { owner_company_id: party });
    expect(okOwner.rows[0].id).toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4162_ah71a_contractor_link_validation.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    await db.query('ROLLBACK');
  });
});

describe('register link enforce seed (migration 4163, G-B03)', () => {
  it('switches the check on for the 38 links with a rule, and leaves the four without one off', async () => {
    const r = await db.query(`SELECT register_key || '.' || field_code AS k, enforce FROM register_links ORDER BY 1`);
    const on = new Set((r.rows as { k: string; enforce: boolean }[]).filter((x) => x.enforce).map((x) => x.k));
    const off = new Set((r.rows as { k: string; enforce: boolean }[]).filter((x) => !x.enforce).map((x) => x.k));
    for (const k of [
      'warehouse.procurement_order_id', 'dismantle.procurement_order_id', 'issues.procurement_order_id', 'quality.procurement_order_id',
      'change_control.procurement_order_id', 'car_dispatcher.procurement_record_id', 'financial_advances.procurement_record_id',
      'invoices.procurement_record_id', 'gecol.procurement_record_id',
      'lessons_learned.incident_id', 'lessons_learned.issue_id', 'incidents.permit_id',
      'car_dispatcher.parent_booking_id', 'financial_advances.parent_advance_id',
      'as_built.warehouse_record_id', 'meetings.issue_id', 'meetings.risk_id', 'meetings.change_id', 'meetings.procurement_record_id',
      'acquisition.permit_id', 'acquisition.rf_design_id', 'rf_design.acquisition_id',
      'readiness_handover.as_built_id', 'readiness_handover.snag_record_id',
      'deliverables.contractor_id', 'tools_equipment.contractor_id', 'tools_equipment.warehouse_record_id',
      'daily_plan.contractor_id', 'risks.contractor_id', 'risks.meeting_id',
      'rf_design.site_owner_company_id', 'acquisition.owner_company_id',
      'car_dispatcher.vehicle_id',
      'contract_boq.contractor_record_id', 'contract_boq.procurement_record_id',
      'warranty_dlp.contractor_record_id', 'warranty_dlp.as_built_record_id', 'warranty_dlp.snag_record_id',
    ]) expect(on.has(k), `${k} is enforced`).toBe(true);
    for (const k of ['hlc.procurement_record_id', 'financial_advances.advance_id', 'issues.risk_entity_id', 'dismantle.closing_rn_id']) {
      expect(off.has(k), `${k} stays off`).toBe(true);
    }
  });

  it('the generic check now fires on a seeded link, and the four that stay off keep their own rule', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}E`.toUpperCase() });
    const issue = await insert('issues', site.id, 'approved', { issue_no: `${PREFIX}-ISS` });
    await fails(() => insert('lessons_learned', site.id, 'entry', { issue_id: '11111111-1111-4111-8111-111111111111' }));
    const ok = await insert('lessons_learned', site.id, 'entry', { issue_id: issue.rows[0].entity_id });
    expect(ok.rows[0].id).toBeTruthy();
    // issues.risk_entity_id stays off: a risk in entry is still linkable (hand trigger 0322 allows any current, not voided risk)
    const draftRisk = await insert('risks', null, 'entry', { code: `${PREFIX}-RSK` });
    const okIssue = await insert('issues', site.id, 'entry', { risk_entity_id: draftRisk.rows[0].entity_id });
    expect(okIssue.rows[0].id).toBeTruthy();
    // financial_advances.advance_id stays off: an approved but not yet disbursed advance is still linkable in entry (0407)
    const proc = await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-PO9`, order_status: 'Active', scope: 'Survey' });
    const advance = await insert('financial_advances', site.id, 'approved', { procurement_record_id: proc.rows[0].entity_id, advance_state: 'requested' }, 'advance');
    const okExpense = await insert('financial_advances', site.id, 'entry', { advance_id: advance.rows[0].entity_id, expense_date: '2026-11-20', expense_kind: 'Fuel', amount: 50 }, 'expense');
    expect(okExpense.rows[0].id).toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '4163_ah71a_register_link_enforce.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    await db.query('ROLLBACK');
  });
});
