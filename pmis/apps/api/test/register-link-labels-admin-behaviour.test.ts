import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 4332 (links review gap 35): Settings > Register links edits the label fields and the target record type of a link, against a real
 * database. Every case runs inside a transaction that is rolled back, so no declaration or audit row stays in the shared database.
 */
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const ok = (target: string, lf: unknown) =>
  db.query(`SELECT register_link_label_fields_ok($1, $2::jsonb) AS b`, [target, JSON.stringify(lf)]);
const catalogue = () => db.query(`SELECT register_link_catalogue() AS j`);
const save = (links: unknown, reason = 'test save', version: number | null = null) =>
  db.query(`SELECT admin_register_link_catalogue_save($1::jsonb, $2, $3) AS j`, [JSON.stringify(links), reason, version]);

interface CatLink { from_register: string; field: string; to_register: string; target_record_type: string | null; label_fields: string[]; enabled: boolean; }

/** A refused statement aborts the transaction, so each one runs in a savepoint that is rolled back. */
const refused = async (run: () => Promise<unknown>, match?: RegExp): Promise<void> => {
  await db.query('SAVEPOINT refusal');
  if (match) await expect(run()).rejects.toThrow(match);
  else await expect(run()).rejects.toThrow();
  await db.query('ROLLBACK TO SAVEPOINT refusal');
};

describe('register link labels admin against the database (4332)', () => {
  it('register_link_label_fields_ok checks the syntax against the fields of the target register', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);  // door rule: the checker proves a signed person or job inside the database
    expect((await ok('procurement', ['po_wo_no'])).rows[0].b).toBe(true);
    expect((await ok('procurement', ['po_wo_no|pr_no', 'remark'])).rows[0].b).toBe(true);
    expect((await ok('procurement', ['@party'])).rows[0].b).toBe(true);
    expect((await ok('procurement', ['team_id>name'])).rows[0].b).toBe(true);
    // a plain token (and the field of field>key) must be a field of the target register
    expect((await ok('procurement', ['not_a_field'])).rows[0].b).toBe(false);
    expect((await ok('procurement', ['not_a_field>name'])).rows[0].b).toBe(false);
    // one to six tokens, the 0409 syntax only
    expect((await ok('procurement', [])).rows[0].b).toBe(false);
    expect((await ok('procurement', ['pr_no', 'pr_date', 'po_wo_no', 'po_wo_date', 'order_status', 'remark', 'scope'])).rows[0].b).toBe(false);
    expect((await ok('procurement', ['PO NO'])).rows[0].b).toBe(false);
    expect((await ok('procurement', 'pr_no')).rows[0].b).toBe(false);
    await db.query('ROLLBACK');
  });

  it('the catalogue answers the label fields and the target record type of each link, and needs a signed-in actor', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const j = (await catalogue()).rows[0].j as { links: CatLink[]; version: number; can_edit: boolean };
    const w = j.links.find((l) => l.from_register === 'warehouse' && l.field === 'procurement_order_id');
    expect(w).toMatchObject({ to_register: 'procurement', label_fields: ['po_wo_no|pr_no', '@party'] });
    expect(typeof j.version).toBe('number');
    expect(j.can_edit).toBe(true);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await expect(catalogue()).rejects.toThrow();
    await db.query('ROLLBACK');
  });

  it('the save applies a change of label fields and of target record type, bumps the rev and audits it', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = (await catalogue()).rows[0].j as { links: CatLink[]; version: number };
    const revBefore = (await db.query(`SELECT rev FROM register_links WHERE register_key = 'warehouse' AND field_code = 'procurement_order_id'`)).rows[0].rev as number;
    const links = before.links.map((l) => l.from_register === 'warehouse' && l.field === 'procurement_order_id'
      ? { ...l, label_fields: ['po_wo_no', 'order_status'] } : l);
    const after = (await save(links, 'label the order status too', before.version)).rows[0].j as { links: CatLink[]; version: number };
    const w = after.links.find((l) => l.from_register === 'warehouse' && l.field === 'procurement_order_id');
    expect(w?.label_fields).toEqual(['po_wo_no', 'order_status']);
    expect(after.version).toBeGreaterThan(before.version);
    expect((await db.query(`SELECT rev FROM register_links WHERE register_key = 'warehouse' AND field_code = 'procurement_order_id'`)).rows[0].rev).toBe(revBefore + 1);
    const audit = await db.query(`SELECT action, entity_type, entity_id, reason FROM audit_log WHERE action = 'register_links_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]).toMatchObject({ entity_type: 'setting', entity_id: 'register_links', reason: 'label the order status too' });
    await db.query('ROLLBACK');
  });

  it('the save refuses a bad label list, a bad record type, a stale version and an unchanged list, and changes nothing then', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = (await catalogue()).rows[0].j as { links: CatLink[]; version: number };
    const bad = (patch: Record<string, unknown>) => before.links.map((l) => l.from_register === 'warehouse' && l.field === 'procurement_order_id' ? { ...l, ...patch } : l);
    await refused(() => save(bad({ label_fields: ['not_a_field'] })), /label_fields/);
    await refused(() => save(bad({ label_fields: [] })));
    await refused(() => save(bad({ target_record_type: 'no_such_type' })), /unknown_record_type/);
    await refused(() => save(bad({ label_fields: ['pr_no'] }), 'stale', before.version + 5), /precondition_failed/);
    await refused(() => save(before.links), /already these/);
    // a refused list changes nothing
    const w = (await catalogue()).rows[0].j as { links: CatLink[]; version: number };
    expect(w.links.find((l) => l.from_register === 'warehouse' && l.field === 'procurement_order_id')?.label_fields).toEqual(['po_wo_no|pr_no', '@party']);
    expect(w.version).toBe(before.version);
    await db.query('ROLLBACK');
  });

  it('a new link takes the label fields given, or the code and name default, and a link missing from the list is refused', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const before = (await catalogue()).rows[0].j as { links: CatLink[]; version: number };
    // issues.root_cause and issues.corrective_action are text fields of the source register without a declared link yet
    const withNew = [...before.links,
      { from_register: 'issues', field: 'root_cause', to_register: 'procurement', label_fields: ['pr_no'] },
      { from_register: 'issues', field: 'corrective_action', to_register: 'procurement' }];
    const after = (await save(withNew)).rows[0].j as { links: CatLink[] };
    expect(after.links.find((l) => l.field === 'root_cause')?.label_fields).toEqual(['pr_no']);
    expect(after.links.find((l) => l.field === 'corrective_action')?.label_fields).toEqual(['code', 'name']);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    await beginAs(db, adminId);
    const cur = (await catalogue()).rows[0].j as { links: CatLink[]; version: number };
    await refused(() => save(cur.links.filter((l) => !(l.from_register === 'dismantle' && l.field === 'closing_rn_id'))), /no_delete/);
    await db.query('ROLLBACK');
  });

  it('only a settings admin saves', async () => {
    await db.query('BEGIN');
    const plain = await makeUser(db);
    await beginAs(db, plain.id);
    await refused(() => save([], 'x'));
    await db.query('ROLLBACK');
  });
});
