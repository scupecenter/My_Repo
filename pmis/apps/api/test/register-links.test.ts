import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, superDb } from './helpers';
import { makeSite } from './wf-helpers';
import { regRow } from './legacy-rows';

/**
 * Migration 0409 (D60, phase 1): the generic link declaration. register_links declares a link field; record_related() reads it, register_link_options() is
 * the generic picker, register_link_rules() checks an enforced link in entry, register_link_orphans() reports ids that point nowhere. Every case runs inside
 * a transaction that is rolled back, so no declaration or record stays in the shared database.
 */
const REGION = 7;
const PREFIX = `rl${randomBytes(3).toString('hex')}`;
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const insert = (key: string, siteId: string, state: string, data: Record<string, unknown>, type: string | null = null) => db.query(
  `INSERT INTO register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data)
   VALUES (gen_random_uuid(), $1, $2, $3, $4, false, true, $5, 1, 3, 0, $6, $7::jsonb) RETURNING id, entity_id`,
  [key, type, siteId, REGION, state, adminId, JSON.stringify(data)]);

describe('register links (migration 0409)', () => {
  it('declares the existing links, with the check off', async () => {
    const r = await db.query(`SELECT field_code, enforce FROM register_links WHERE register_key = 'invoices' AND field_code = 'procurement_record_id'`);
    expect(r.rows).toEqual([{ field_code: 'procurement_record_id', enforce: false }]);
    const l = await db.query(`SELECT register_links_of('financial_advances') AS j`);
    expect((l.rows[0].j as { field: string }[]).map((x) => x.field)).toEqual(expect.arrayContaining(['procurement_record_id', 'advance_id']));
  });

  it('checks an enforced link in entry, offers the picker, lists the relation and reports orphans', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: PREFIX.toUpperCase() });
    await db.query(`INSERT INTO register_links (register_key, field_code, target_register, same_site, label_fields, enforce, sort_order)
                    VALUES ('issues', 'link_test_id', 'risks', true, ARRAY['title'], true, 900)`);
    const target = await insert('risks', site.id, 'approved', { title: `${PREFIX} target risk` });
    const other = await makeSite(db, REGION, { prefix: `${PREFIX}X`.toUpperCase() });
    const farTarget = await insert('risks', other.id, 'approved', { title: 'other site' });

    await db.query('SAVEPOINT a');
    await expect(insert('issues', site.id, 'entry', { link_test_id: 'not-an-id' })).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(insert('issues', site.id, 'entry', { link_test_id: '11111111-1111-4111-8111-111111111111' })).rejects.toThrow();
    await db.query('ROLLBACK TO a');
    await expect(insert('issues', site.id, 'entry', { link_test_id: farTarget.rows[0].entity_id })).rejects.toThrow();
    await db.query('ROLLBACK TO a');

    const ok = await insert('issues', site.id, 'entry', { link_test_id: target.rows[0].entity_id });
    await insert('issues', site.id, 'entry', { link_test_id: '' });   // empty is fine

    const opts = await db.query(`SELECT register_link_options('issues', 'link_test_id', $1::uuid, $2) AS j`, [site.id, PREFIX]);
    expect((opts.rows[0].j as { entity_id: string; label: string }[]).map((o) => [o.entity_id, o.label])).toEqual([[target.rows[0].entity_id, `${PREFIX} target risk`]]);

    const rel = await db.query(`SELECT record_related('risks', $1::uuid) AS j`, [target.rows[0].entity_id]);
    const groups = rel.rows[0].j as { direction: string; register_key: string; field: string; items: { id?: string }[] }[];
    expect(groups.some((g) => g.direction === 'from' && g.register_key === 'issues' && g.field === 'link_test_id' && g.items.length === 1)).toBe(true);

    const orphans = await db.query(`SELECT orphan_rows::int AS n FROM register_link_orphans() WHERE register_key = 'issues' AND field_code = 'link_test_id'`);
    expect(orphans.rows[0].n).toBe(0);
    expect(ok.rows[0].id).toBeTruthy();
    await db.query('ROLLBACK');
  });

  it('applies the data filters, the label tokens and the seeded picker rules (0410)', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}F`.toUpperCase() });
    const adv = await db.query(`SELECT data_in, same_site FROM register_links WHERE register_key = 'financial_advances' AND field_code = 'advance_id'`);
    expect(adv.rows[0].data_in).toEqual({ advance_state: ['disbursed', 'settlement_in_progress'] });
    expect(adv.rows[0].same_site).toBe(true);
    expect((await db.query(`SELECT register_link_filter_ok('{"s":"a"}'::jsonb, '{"s":["a","b"]}'::jsonb, NULL) AS ok`)).rows[0].ok).toBe(true);
    expect((await db.query(`SELECT register_link_filter_ok('{"s":"c"}'::jsonb, '{"s":["a","b"]}'::jsonb, NULL) AS ok`)).rows[0].ok).toBe(false);
    expect((await db.query(`SELECT register_link_filter_ok('{}'::jsonb, '{"s":["a"]}'::jsonb, NULL) AS ok`)).rows[0].ok).toBe(false);
    expect((await db.query(`SELECT register_link_filter_ok('{"o":"Cancelled"}'::jsonb, NULL, '{"o":["cancel%"]}'::jsonb) AS ok`)).rows[0].ok).toBe(false);
    expect((await db.query(`SELECT register_link_filter_ok('{"o":"Active"}'::jsonb, NULL, '{"o":["cancel%"]}'::jsonb) AS ok`)).rows[0].ok).toBe(true);
    // the order picker: approved, not cancelled, of the site; the label is PO / WO No. (or PR No.)
    await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-PO1`, order_status: 'Active' });
    await insert('procurement', site.id, 'approved', { pr_no: `${PREFIX}-PR2`, order_status: 'Cancelled' });
    const opts = await db.query(`SELECT register_link_options('invoices', 'procurement_record_id', $1::uuid, $2) AS j`, [site.id, PREFIX]);
    expect((opts.rows[0].j as { label: string }[]).map((o) => o.label)).toEqual([`${PREFIX}-PO1`]);
    await db.query('ROLLBACK');
  });

  it('lists the linked records of a site per register (0651)', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}L`.toUpperCase() });
    await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-LPO1`, order_status: 'Active' });
    const r = await db.query(`SELECT site_linked_records($1::uuid) AS j`, [site.id]);
    const regs = r.rows[0].j as { register_key: string; count: number }[];
    expect(Array.isArray(regs)).toBe(true);
    expect(regs.find((x) => x.register_key === 'procurement')?.count).toBe(1);
    const def = await db.query(`SELECT pg_get_functiondef('public.site_linked_records(uuid)'::regprocedure) AS d`);
    expect(String(def.rows[0].d)).toContain("'merged_from_entity_id'");
    expect(String(def.rows[0].d)).toContain("'state', t.state");
    await db.query('ROLLBACK');
  });
});

describe('auto-fill rules of the links (migration 8020)', () => {
  it('saves a rule with a reason, refuses a bad one, and returns the values of the picked record', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const from = (await db.query(`SELECT code FROM register_fields WHERE register_key = 'procurement' AND field_type = 'text' ORDER BY sort_order, code LIMIT 1`)).rows[0].code as string;
    const to = (await db.query(`SELECT code FROM register_fields WHERE register_key = 'warehouse' AND field_type = 'text' AND code <> 'procurement_order_id' ORDER BY sort_order, code LIMIT 1`)).rows[0].code as string;
    const rule = { register_key: 'warehouse', field: 'procurement_order_id', from_field: from, to_field: to, enabled: true };
    await db.query('SAVEPOINT s');
    let bad: unknown;
    try { await db.query(`SELECT admin_save_link_derive($1::jsonb, 'x', NULL) AS j`, [JSON.stringify([{ ...rule, from_field: 'no_such_field' }])]); bad = 'ran'; } catch (e) { bad = (e as { message?: string }).message; }
    await db.query('ROLLBACK TO SAVEPOINT s');
    expect(bad).not.toBe('ran');
    const saved = (await db.query(`SELECT admin_save_link_derive($1::jsonb, 'fill the field from the order', NULL) AS j`, [JSON.stringify([rule])])).rows[0].j as { rules: unknown[] };
    expect(saved.rules).toHaveLength(1);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}D`.toUpperCase() });
    const po = await insert('procurement', site.id, 'approved', { [from]: `${PREFIX}-DVAL`, order_status: 'Active' });
    const f = (await db.query(`SELECT register_link_derive('warehouse', 'procurement_order_id', $1::uuid) AS j`, [po.rows[0].entity_id])).rows[0].j as { fills: { to_field: string; value: string }[] };
    expect(f.fills).toEqual([{ to_field: to, value: `${PREFIX}-DVAL` }]);
    await db.query('ROLLBACK');
  });
});

describe('link suggestions (migration 1625)', () => {
  it('ranks the exact number first, then the same site, and returns at most three', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}S`.toUpperCase() });
    await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-SPO1`, order_status: 'Active' });
    await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-SPO2`, order_status: 'Active' });
    await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-SPO3`, order_status: 'Active' });
    await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-SPO4`, order_status: 'Active' });
    const j = (await db.query(`SELECT register_link_suggest('invoices', 'procurement_record_id', $1::uuid, $2) AS j`, [site.id, `${PREFIX}-SPO3`])).rows[0].j as { label: string; reason: string }[];
    expect(j.length).toBeLessThanOrEqual(3);
    expect(j[0]).toMatchObject({ reason: 'exact' });
    expect(j[0]?.label).toContain(`${PREFIX}-SPO3`);
    expect(j.slice(1).every((x) => x.reason === 'same_site' || x.reason === 'recent')).toBe(true);
    await db.query('ROLLBACK');
  });
});

describe('link health (migration 8019)', () => {
  it('counts broken and empty links per declared link with example records, for a System Admin only', async () => {
    await db.query('BEGIN');
    let none: unknown;
    await db.query('SAVEPOINT s');
    try { await db.query(`SELECT register_link_health(5) AS j`); none = 'ran'; } catch (e) { none = (e as { code?: string }).code; }
    await db.query('ROLLBACK TO SAVEPOINT s');
    expect(none).toBe('42501');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}H`.toUpperCase() });
    const po = await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-HPO1`, order_status: 'Active' });
    await insert('issues', site.id, 'approved', { procurement_order_id: po.rows[0].entity_id });
    const bad = await insert('issues', site.id, 'approved', { procurement_order_id: '00000000-0000-4000-8000-000000000002' });
    await insert('issues', site.id, 'approved', {});
    const j = (await db.query(`SELECT register_link_health(5) AS j`)).rows[0].j as { items: { register_key: string; field_code: string; orphan_rows: number; empty_rows: number; orphans: { record_id: string }[] }[] };
    const it = j.items.find((x) => x.register_key === 'issues' && x.field_code === 'procurement_order_id')!;
    expect(it.orphan_rows).toBeGreaterThanOrEqual(1);
    expect(it.empty_rows).toBeGreaterThanOrEqual(1);
    expect(it.orphans.length).toBeLessThanOrEqual(5);
    expect(j.items.every((x) => x.orphans.length <= 5)).toBe(true);
    expect(bad.rows[0].id).toBeTruthy();
    await db.query('ROLLBACK');
  });
});


describe('relations map of a site (migration 0859)', () => {
  it('counts the rows that hold a link and the ones that are broken, per declared link, for one site', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}M`.toUpperCase() });
    const po = await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-MPO1`, order_status: 'Active' });
    await insert('issues', site.id, 'approved', { procurement_order_id: po.rows[0].entity_id });
    await insert('issues', site.id, 'approved', { procurement_order_id: '00000000-0000-4000-8000-000000000001' });
    await insert('issues', site.id, 'approved', {});
    const r = await db.query(`SELECT site_relations_map($1::uuid) AS j`, [site.id]);
    const m = r.rows[0].j as { nodes: { register_key: string; count: number }[]; edges: { from: string; field: string; to: string; rows: number; resolved: number; broken: number }[] };
    expect(m.nodes.find((n) => n.register_key === 'issues')?.count).toBe(3);
    expect(m.edges.find((e) => e.from === 'issues' && e.field === 'procurement_order_id')).toMatchObject({ to: 'procurement', rows: 2, resolved: 1, broken: 1 });
    expect(m.edges.every((e) => e.from === 'issues' || e.from === 'procurement')).toBe(true);
    await db.query('ROLLBACK');
  });
});

describe('orphan report of the links (migration 0660)', () => {
  it('lists every active link with its counts for a System Admin, and refuses a call without an actor', async () => {
    await db.query('BEGIN');
    let none: unknown;
    await db.query('SAVEPOINT s');
    try { await db.query(`SELECT register_link_orphans_report() AS j`); none = 'ran'; } catch (e) { none = (e as { code?: string }).code; }
    await db.query('ROLLBACK TO SAVEPOINT s');
    expect(none).toBe('42501');
    await beginAs(db, adminId);
    const r = await db.query(`SELECT register_link_orphans_report() AS j`);
    const items = (r.rows[0].j as { items: { register_key: string; field_code: string; rows_with_value: number; orphan_rows: number }[] }).items;
    expect(items.some((x) => x.register_key === 'issues' && x.field_code === 'risk_entity_id')).toBe(true);
    expect(items.every((x) => Number(x.orphan_rows) <= Number(x.rows_with_value))).toBe(true);
  });
});

describe('extra register links (migration 0596, L10)', () => {
  it('declares the lesson and permit links with their optional fields, no check yet, and the migration runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '595_extra_register_links.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    const links = await db.query(
      `SELECT register_key || '.' || field_code AS k, target_register, same_site, enforce FROM register_links
        WHERE (register_key, field_code) IN (('lessons_learned', 'incident_id'), ('lessons_learned', 'issue_id'), ('incidents', 'permit_id'), ('car_dispatcher', 'parent_booking_id'), ('financial_advances', 'parent_advance_id')) ORDER BY 1`);
    expect(links.rows).toEqual([
      { k: 'car_dispatcher.parent_booking_id', target_register: 'car_dispatcher', same_site: true, enforce: false },
      { k: 'financial_advances.parent_advance_id', target_register: 'financial_advances', same_site: true, enforce: false },
      { k: 'incidents.permit_id', target_register: 'permits_hse', same_site: true, enforce: false },
      { k: 'lessons_learned.incident_id', target_register: 'incidents', same_site: true, enforce: false },
      { k: 'lessons_learned.issue_id', target_register: 'issues', same_site: true, enforce: false },
    ]);
    const fields = await db.query(
      `SELECT count(*)::int AS c FROM register_fields WHERE (register_key, code) IN (('lessons_learned', 'incident_id'), ('lessons_learned', 'issue_id'), ('incidents', 'permit_id')) AND required = false`);
    expect(fields.rows[0].c).toBe(3);
    await db.query('ROLLBACK');
  });
});

describe('GECOL procurement link (migration 1080)', () => {
  it('declares the link with its optional field, no check yet, and runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '1080_gecol_procurement_link.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    const r = await db.query(`SELECT target_register, enforce FROM register_links WHERE register_key = 'gecol' AND field_code = 'procurement_record_id'`);
    expect(r.rows).toEqual([{ target_register: 'procurement', enforce: false }]);
    await db.query('ROLLBACK');
  });
});

describe('audit entity modules (migration 1085)', () => {
  it('adds the missing types, keeps existing entries, and runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '1085_audit_entity_modules.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(`UPDATE settings SET value = value || '{"document": "keepme"}'::jsonb WHERE key = 'logs.audit.entity_modules'`);
    await db.query(sql);
    await db.query(sql);
    const r = await db.query(`SELECT value ->> 'company' AS company, value ->> 'document' AS document, value ->> 'site' AS site, value ->> 'wh_rma' AS wh FROM settings WHERE key = 'logs.audit.entity_modules'`);
    expect(r.rows[0]).toEqual({ company: 'contractors', document: 'keepme', site: 'sites', wh: 'warehouse' });
    await db.query('ROLLBACK');
  });
});

describe('contractor links (migration 1082)', () => {
  it('declares the six links, no check yet, and runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '1082_contractor_links.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    const r = await db.query(`SELECT register_key || '.' || field_code AS k, enforce FROM register_links WHERE sort_order BETWEEN 1260 AND 1310 ORDER BY sort_order`);
    expect(r.rows.map((x: { k: string }) => x.k)).toEqual(['deliverables.contractor_id', 'tools_equipment.contractor_id', 'tools_equipment.warehouse_record_id', 'daily_plan.contractor_id', 'risks.contractor_id', 'risks.meeting_id']);
    expect(r.rows.every((x: { enforce: boolean }) => !x.enforce)).toBe(true);
    await db.query('ROLLBACK');
  });
});

describe('remaining register links (migration 0888, L10)', () => {
  it('declares the as-built and meeting links with optional fields, no check yet, and the migration runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '888_remaining_register_links.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    const links = await db.query(
      `SELECT register_key || '.' || field_code AS k, target_register, same_site, enforce FROM register_links
        WHERE (register_key, field_code) IN (('as_built', 'warehouse_record_id'), ('meetings', 'issue_id'), ('meetings', 'risk_id'), ('meetings', 'change_id'), ('meetings', 'procurement_record_id')) ORDER BY 1`);
    expect(links.rows).toEqual([
      { k: 'as_built.warehouse_record_id', target_register: 'warehouse', same_site: true, enforce: false },
      { k: 'meetings.change_id', target_register: 'change_control', same_site: false, enforce: false },
      { k: 'meetings.issue_id', target_register: 'issues', same_site: false, enforce: false },
      { k: 'meetings.procurement_record_id', target_register: 'procurement', same_site: true, enforce: false }, // 4146 (G-B08) made this link same-site
      { k: 'meetings.risk_id', target_register: 'risks', same_site: false, enforce: false },
    ]);
    const fields = await db.query(
      `SELECT count(*)::int AS c FROM register_fields WHERE (register_key, code) IN (('as_built', 'warehouse_record_id'), ('meetings', 'issue_id'), ('meetings', 'risk_id'), ('meetings', 'change_id'), ('meetings', 'procurement_record_id')) AND required = false AND derived = false`);
    expect(fields.rows[0].c).toBe(5);
    await db.query('ROLLBACK');
  });
});

describe('save warnings (migration 1626, L7)', () => {
  it('warns about an expired permit of the site for an order, stays quiet for other registers, and writes nothing', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}W`.toUpperCase() });
    await regRow(db, 'permits_hse', site.id, REGION, { permit_type: `${PREFIX}-PT`, status: 'Approved', valid_from: '2020-01-01', valid_to: '2020-12-31', has_expiry: true });
    const before = (await db.query(`SELECT count(*)::int AS c FROM register_records WHERE register_key = 'permits_hse'`)).rows[0].c;
    const w = (await db.query(`SELECT register_save_warnings('procurement', $1::uuid, '{}'::jsonb) AS j`, [site.id])).rows[0].j as { warnings: { kind: string; permit_type?: string }[] };
    expect(w.warnings.some((x) => x.kind === 'permit_expired' && x.permit_type === `${PREFIX}-PT`)).toBe(true);
    const other = (await db.query(`SELECT register_save_warnings('invoices', $1::uuid, '{}'::jsonb) AS j`, [site.id])).rows[0].j as { warnings: unknown[] };
    expect(other.warnings).toEqual([]);
    expect((await db.query(`SELECT count(*)::int AS c FROM register_records WHERE register_key = 'permits_hse'`)).rows[0].c).toBe(before);
    await db.query('ROLLBACK');
  });
});

describe('site chain links (migration 1081)', () => {
  it('declares the five links, same site, no check yet, and runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '1081_site_chain_links.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    const r = await db.query(`SELECT register_key || '.' || field_code AS k, target_register, same_site, enforce FROM register_links WHERE sort_order BETWEEN 1210 AND 1250 ORDER BY sort_order`);
    expect(r.rows.map((x: { k: string }) => x.k)).toEqual(['acquisition.permit_id', 'acquisition.rf_design_id', 'rf_design.acquisition_id', 'readiness_handover.as_built_id', 'readiness_handover.snag_record_id']);
    expect(r.rows.every((x: { same_site: boolean; enforce: boolean }) => x.same_site && !x.enforce)).toBe(true);
    await db.query('ROLLBACK');
  });
});

describe('deliverable acceptance link (migration 1772)', () => {
  it('declares the reverse link of 1087, no check yet, and runs again without error', async () => {
    const sql = readFileSync(join(__dirname, '..', '..', '..', 'db', 'sql', '1772_deliverables_acceptance_link.sql'), 'utf8');
    await db.query('BEGIN');
    await db.query(sql);
    await db.query(sql);
    const r = await db.query(`SELECT target_register, same_site, enforce FROM register_links WHERE register_key = 'deliverables' AND field_code = 'acceptance_record_id'`);
    expect(r.rows).toEqual([{ target_register: 'acceptance_tests', same_site: false, enforce: false }]);
    await db.query('ROLLBACK');
  });
});

describe('merged links resolve at read time (migration 1001)', () => {
  const voided = (key: string, siteId: string, dupOf: string | null, data: Record<string, unknown>, entity?: string) => db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data, triage_duplicate_of)
     VALUES (coalesce($6::uuid, gen_random_uuid()), $1, $2, $3, false, true, 'voided', 1, 3, 0, $4, $5::jsonb, $7::uuid) RETURNING id, entity_id`,
    [key, siteId, REGION, adminId, JSON.stringify(data), entity ?? null, dupOf]);
  const linksOf = async (siteId: string) => {
    const r = await db.query(`SELECT site_linked_records($1::uuid) AS j`, [siteId]);
    const regs = r.rows[0].j as { register_key: string; items: { links: { field: string; entity_id?: string; state: string; label?: string; merged_from_entity_id?: string }[] }[] }[];
    return regs.find((x) => x.register_key === 'issues')?.items.flatMap((i) => i.links) ?? [];
  };

  it('shows the live survivor as merged, and one generic no-access entry for a cycle, a missing target and a chain over the cap', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}S`.toUpperCase() });
    const live = await insert('procurement', site.id, 'approved', { po_wo_no: `${PREFIX}-SURV`, order_status: 'Active' });
    const dup = await voided('procurement', site.id, live.rows[0].entity_id, { po_wo_no: `${PREFIX}-DUP` });
    await insert('issues', site.id, 'approved', { procurement_order_id: dup.rows[0].entity_id });
    let l = await linksOf(site.id);
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ entity_id: live.rows[0].entity_id, state: 'merged', merged_from_entity_id: dup.rows[0].entity_id });
    await db.query('ROLLBACK');

    await db.query('BEGIN');
    await beginAs(db, adminId);
    const s2 = await makeSite(db, REGION, { prefix: `${PREFIX}T`.toUpperCase() });
    const a = await voided('procurement', s2.id, null, { po_wo_no: `${PREFIX}-CA` });
    const b = await voided('procurement', s2.id, a.rows[0].entity_id, { po_wo_no: `${PREFIX}-CB` });
    await db.query(`UPDATE register_records SET triage_duplicate_of = $1::uuid WHERE id = $2`, [b.rows[0].entity_id, a.rows[0].id]);
    await insert('issues', s2.id, 'approved', { procurement_order_id: a.rows[0].entity_id });
    await insert('issues', s2.id, 'approved', { procurement_order_id: '00000000-0000-4000-8000-000000000002' });
    let prev = (await insert('procurement', s2.id, 'approved', { po_wo_no: `${PREFIX}-END` })).rows[0].entity_id as string;
    for (let i = 0; i < 7; i++) prev = (await voided('procurement', s2.id, prev, { po_wo_no: `${PREFIX}-H${i}` })).rows[0].entity_id as string;
    await insert('issues', s2.id, 'approved', { procurement_order_id: prev });
    l = await linksOf(s2.id);
    expect(l).toHaveLength(3);
    for (const x of l) expect(x).toEqual({ field: 'procurement_order_id', state: 'no_access' });
    await db.query('ROLLBACK');
  });
});

describe('physical re-pointing of merged links (migration 1662)', () => {
  const rec = (key: string, siteId: string, state: string, dupOf: string | null, data: Record<string, unknown>) => db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, is_current, state, current_level, levels_required, level_round, created_by, data, triage_duplicate_of)
     VALUES (gen_random_uuid(), $1, $2, $3, false, true, $4, 1, 3, 0, $5, $6::jsonb, $7::uuid) RETURNING id, entity_id`,
    [key, siteId, REGION, state, adminId, JSON.stringify(data), dupOf]);
  const field = async (id: string) => (await db.query(`SELECT data ->> 'procurement_order_id' AS v, version FROM register_records WHERE id = $1`, [id])).rows[0] as { v: string; version: number };

  it('previews without writing, applies only with the previewed count, logs every change and restores it', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}R`.toUpperCase() });
    const live = await rec('procurement', site.id, 'approved', null, { po_wo_no: `${PREFIX}-RS`, order_status: 'Active' });
    const dup = await rec('procurement', site.id, 'voided', live.rows[0].entity_id, { po_wo_no: `${PREFIX}-RD` });
    const a = await rec('issues', site.id, 'approved', null, { procurement_order_id: dup.rows[0].entity_id });
    const b = await rec('issues', site.id, 'approved', null, { procurement_order_id: dup.rows[0].entity_id });
    const other = await rec('issues', site.id, 'approved', null, { procurement_order_id: live.rows[0].entity_id });
    const v0 = (await field(a.rows[0].id)).version;

    const pv = (await db.query(`SELECT admin_link_repoint_preview('procurement', $1::uuid) AS j`, [dup.rows[0].entity_id])).rows[0].j as { ok: boolean; survivor: string; count: number; items: unknown[] };
    expect(pv).toMatchObject({ ok: true, survivor: live.rows[0].entity_id, count: 2 });
    expect(pv.items).toHaveLength(2);
    expect((await field(a.rows[0].id)).v).toBe(dup.rows[0].entity_id);
    expect((await db.query(`SELECT count(*)::int AS n FROM link_repoint_log`)).rows[0].n).toBe(0);

    await db.query('SAVEPOINT s1');
    await expect(db.query(`SELECT admin_link_repoint_apply('procurement', $1::uuid, 1, 'wrong count')`, [dup.rows[0].entity_id])).rejects.toThrow();
    await db.query('ROLLBACK TO SAVEPOINT s1');
    await db.query('SAVEPOINT s2');
    await expect(db.query(`SELECT admin_link_repoint_apply('procurement', $1::uuid, 2, '')`, [dup.rows[0].entity_id])).rejects.toThrow();
    await db.query('ROLLBACK TO SAVEPOINT s2');

    const ap = (await db.query(`SELECT admin_link_repoint_apply('procurement', $1::uuid, 2, 'merge cleanup') AS j`, [dup.rows[0].entity_id])).rows[0].j as { batch_id: string; changed: number };
    expect(ap.changed).toBe(2);
    expect((await field(a.rows[0].id)).v).toBe(live.rows[0].entity_id);
    expect((await field(b.rows[0].id)).v).toBe(live.rows[0].entity_id);
    expect((await field(other.rows[0].id)).v).toBe(live.rows[0].entity_id);
    expect((await field(a.rows[0].id)).version).toBe(v0 + 1);
    const log = await db.query(`SELECT old_target::text AS o, new_target::text AS n, reason FROM link_repoint_log WHERE batch_id = $1`, [ap.batch_id]);
    expect(log.rows).toHaveLength(2);
    expect(log.rows[0]).toEqual({ o: dup.rows[0].entity_id, n: live.rows[0].entity_id, reason: 'merge cleanup' });
    expect((await db.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'link_repoint_apply' AND entity_id = $1`, [ap.batch_id])).rows[0].n).toBe(1);
    expect(((await db.query(`SELECT admin_link_repoint_preview('procurement', $1::uuid) AS j`, [dup.rows[0].entity_id])).rows[0].j as { count: number }).count).toBe(0);

    await db.query(`UPDATE register_records SET data = jsonb_set(data, '{procurement_order_id}', to_jsonb($2::text)) WHERE id = $1`, [b.rows[0].id, '00000000-0000-4000-8000-0000000000aa']);
    const rs = (await db.query(`SELECT admin_link_repoint_restore($1::uuid, 'undo') AS j`, [ap.batch_id])).rows[0].j as { restored: number; skipped: number };
    expect(rs).toMatchObject({ restored: 1, skipped: 1 });
    expect((await field(a.rows[0].id)).v).toBe(dup.rows[0].entity_id);
    expect((await field(b.rows[0].id)).v).toBe('00000000-0000-4000-8000-0000000000aa');
    const lg = (await db.query(`SELECT admin_link_repoint_log(10) AS j`)).rows[0].j as { batches: { changed: number; restored: number }[] };
    expect(lg.batches[0]).toMatchObject({ changed: 2, restored: 1 });
    await db.query('ROLLBACK');
  });

  it('refuses a record that is not a merged duplicate and a caller who is not an admin, and the runtime role cannot read the log', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const site = await makeSite(db, REGION, { prefix: `${PREFIX}Q`.toUpperCase() });
    const live = await rec('procurement', site.id, 'approved', null, { po_wo_no: `${PREFIX}-QS` });
    const pv = (await db.query(`SELECT admin_link_repoint_preview('procurement', $1::uuid) AS j`, [live.rows[0].entity_id])).rows[0].j as { ok: boolean; code: string };
    expect(pv).toMatchObject({ ok: false, code: 'no_survivor' });
    await db.query('SAVEPOINT s1');
    await expect(db.query(`SELECT admin_link_repoint_apply('procurement', $1::uuid, 0, 'not a duplicate')`, [live.rows[0].entity_id])).rejects.toThrow();
    await db.query('ROLLBACK TO SAVEPOINT s1');
    await db.query('ROLLBACK');

    await db.query('BEGIN');
    await beginAs(db, null);
    await expect(db.query(`SELECT admin_link_repoint_log(5)`)).rejects.toThrow();
    await db.query('ROLLBACK');
    const g = await db.query(`SELECT has_table_privilege('pmis_app', 'link_repoint_log', 'SELECT') AS s, has_table_privilege('pmis_app', 'link_repoint_log', 'INSERT') AS i, has_table_privilege('pmis_app', 'link_repoint_log', 'UPDATE') AS u`);
    expect(g.rows[0]).toEqual({ s: false, i: false, u: false });
  });
});
