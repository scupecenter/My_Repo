import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G, PROC, approveFlex, createRec, team } from './reg-helpers';
import { Actor, actor, plainAdmin } from './wf-helpers';

/**
 * Migration 7263 (RULE-59, contract 0.15.7263): the lines of a Procurement order (quantity and unit cost per item), the source of the receive prefill.
 * GET / PUT /registers/procurement/{entity_id}/lines. Region 8, register-cell lock 770103.
 */
let app: NestExpressApplication;
let db: PgClient;
let admin: Actor;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  admin = await plainAdmin(app, db);
  // Region 8 is spec-pinned (7263) but not seed data: the seed carries regions 1 to 7. Create it like plan-freezes does.
  await db.query(`INSERT INTO regions (id, code, name_en) VALUES (8, 'TEST8', 'Test 8') ON CONFLICT (id) DO NOTHING`);
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770103)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770103)');
});
afterAll(async () => {
  // the shared database keeps its 7 seeded regions: drop this suite's region 8 and everything under it (same list as plan-freezes)
  await db.query(`DELETE FROM procurement_records WHERE region_id = 8`);
  await db.query(`DELETE FROM baseline_entries WHERE region_id = 8`);
  await db.query(`DELETE FROM task_instances WHERE region_id = 8`);
  await db.query(`DELETE FROM notifications WHERE region_id = 8`);
  await db.query(`DELETE FROM status_updates WHERE region_id = 8`);
  await db.query(`DELETE FROM watches WHERE region_id = 8`);
  await db.query(`DELETE FROM progress_snapshots WHERE region_id = 8`);
  await db.query(`DELETE FROM site_snapshots WHERE region_id = 8`);
  await db.query(`DELETE FROM task_delay_periods WHERE region_id = 8`);
  await db.query(`DELETE FROM site_drafts WHERE region_id = 8`);
  await db.query(`DELETE FROM daily_plan_rows WHERE region_id = 8`);
  await db.query(`DELETE FROM daily_plans WHERE region_id = 8`);
  await db.query(`DELETE FROM doc_sequences WHERE region_id = 8`);
  await db.query(`DELETE FROM sla_rules WHERE region_id = 8`);
  await db.query(`DELETE FROM warehouse_region_vendors WHERE region_id = 8`);
  await db.query(`DELETE FROM saved_view_region_targets WHERE region_id = 8`);
  await db.query(`DELETE FROM task_cover_decisions WHERE region_id = 8`);
  await db.query(`DELETE FROM delegation_regions WHERE region_id = 8`);
  await db.query(`DELETE FROM role_default_regions WHERE region_id = 8`);
  // assignments that granted region 8 go whole (an assignment may not end with zero regions); the region rows cascade
  await db.query(`DELETE FROM user_role_assignments WHERE id IN (SELECT assignment_id FROM user_role_assignment_regions WHERE region_id = 8)`);
  await db.query(`DELETE FROM region_aliases WHERE region_id = 8`);
  // this suite's orders are register_records with a region-8 site; they must go before the sites (register_records_site_fkey)
  await db.query(`DELETE FROM order_lines WHERE order_id IN (SELECT entity_id FROM register_records WHERE region_id = 8)`);
  await db.query(`DELETE FROM register_records WHERE region_id = 8`);
  await db.query(`DELETE FROM sites WHERE region_id = 8`);
  await db.query(`DELETE FROM regions WHERE id = 8`);
  await db.end();
  await app.close();
});

const R = 8;
const path = (entityId: string) => `/registers/procurement/${entityId}/lines`;
const U = randomUUID().slice(0, 8);

async function approvedOrder(state: 'approved' | 'draft' = 'approved') {
  const proc = await team(app, db, 'procurement', 'procurement', R);
  const rec = await createRec(proc, { ...PROC, pr_no: `PR-OL-${U}-${randomUUID().slice(0, 4)}` });
  if (state === 'draft') return { proc, entityId: rec.entity_id as string };
  await approveFlex(proc, rec.id, rec.version);
  return { proc, entityId: rec.entity_id as string };
}

async function makeItem(tag: string): Promise<string> {
  // the item code pattern takes capitals only: ^[A-Z0-9][A-Z0-9_-]{1,40}$
  const res = await admin.api.call('post', '/warehouse/items', { code: `OL-${tag}-${randomUUID().slice(0, 6).toUpperCase()}`, name_en: 'Order line item', uom: 'pcs', reason: 'order lines test' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
}

describe('Procurement order lines (7263)', () => {
  it('saves and lists the lines; a kept row bumps its version; the save is validated and audited', async () => {
    const { proc, entityId } = await approvedOrder();
    const item = await makeItem('A');
    const save = await proc.entry.api.call('put', path(entityId), { lines: [{ item_id: item, qty: 10, unit_cost: 2.5 }], reason: 'First price list' });
    expect(save.status, JSON.stringify(save.body)).toBe(200);
    expect(save.body.items).toMatchObject([{ order_id: entityId, item_id: item, qty: 10, unit_cost: 2.5, version: 1 }]);
    const list = await proc.entry.api.call('get', path(entityId));
    expect(list.status).toBe(200);
    expect(list.body.items).toHaveLength(1);
    const again = await proc.entry.api.call('put', path(entityId), { lines: [{ item_id: item, qty: 20, unit_cost: 3 }], reason: 'Supplier updated the price' });
    expect(again.status).toBe(200);
    expect(again.body.items[0]).toMatchObject({ qty: 20, unit_cost: 3, version: 2 });
    const audits = await db.query(`SELECT action FROM audit_log WHERE entity_type = 'order_lines' AND entity_id = $1 AND action = 'order_lines_save'`, [entityId]);
    expect(audits.rows.length).toBeGreaterThanOrEqual(2);
  });

  it('refuses a bad set and an order that is not approved and active', async () => {
    const { proc, entityId } = await approvedOrder();
    const item = await makeItem('B');
    const short = await proc.entry.api.call('put', path(entityId), { lines: [{ item_id: item, qty: 1 }], reason: 'x' });
    expect(short.status).toBe(422);
    const dup = await proc.entry.api.call('put', path(entityId), { lines: [{ item_id: item, qty: 1 }, { item_id: item, qty: 2 }], reason: 'Duplicate rows' });
    expect(dup.status).toBe(422);
    expect(JSON.stringify(dup.body)).toContain('duplicate');
    const zero = await proc.entry.api.call('put', path(entityId), { lines: [{ item_id: item, qty: 0 }], reason: 'Zero quantity' });
    expect(JSON.stringify(zero.body)).toContain('not_positive');
    const unknown = await proc.entry.api.call('put', path(entityId), { lines: [{ item_id: randomUUID(), qty: 1 }], reason: 'No such item' });
    expect(JSON.stringify(unknown.body)).toContain('unknown_item');
    const draft = await approvedOrder('draft');
    const notActive = await draft.proc.entry.api.call('put', path(draft.entityId), { lines: [{ item_id: item, qty: 1 }], reason: 'Draft order' });
    expect(notActive.status).toBe(422);
    expect(JSON.stringify(notActive.body)).toContain('order_not_active');
  });

  it('a viewer lists but cannot save; a caller without the Procurement view gets 403', async () => {
    const { proc, entityId } = await approvedOrder();
    const item = await makeItem('C');
    await proc.entry.api.call('put', path(entityId), { lines: [{ item_id: item, qty: 5, unit_cost: 1 }], reason: 'Seeded lines' });
    const list = await proc.review.api.call('get', path(entityId));
    expect(list.status).toBe(200);
    const denied = await proc.review.api.call('put', path(entityId), { lines: [{ item_id: item, qty: 6 }], reason: 'Viewer cannot save' });
    expect(denied.status).toBe(403);
    const outsider = await actor(app, db, { level: 'entry', grants: G('warehouse', 'view', 'create', 'edit'), regions: [R], modules: null });
    const forbidden = await outsider.api.call('get', path(entityId));
    expect(forbidden.status).toBe(403);
  });
});
