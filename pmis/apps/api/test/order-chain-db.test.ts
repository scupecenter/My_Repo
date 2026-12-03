import type { NestExpressApplication } from '@nestjs/platform-express';
import { randomBytes } from 'node:crypto';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { actor, makeSite } from './wf-helpers';

/** LNK-S3 behaviour: GET /registers/procurement/{entity_id}/chain over real rows. Region 4, a site of its own. */
const R = 4;
const PREFIX = `OC${randomBytes(3).toString('hex').toUpperCase()}`;
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => { app = await startApp(); db = await superDb(); });
afterAll(async () => { await db.end(); await app.close(); });

async function rec(key: string, siteId: string, data: Record<string, unknown>, state = 'approved'): Promise<{ id: string; entity: string }> {
  const r = await db.query(
    `INSERT INTO register_records (entity_id, version_no, register_key, site_id, region_id, state, is_current, data, current_level, level_round)
     VALUES (gen_random_uuid(), 1, $1, $2, $3, $4, true, $5::jsonb, 3, 1) RETURNING id, entity_id`, [key, siteId, R, state, JSON.stringify(data)]);
  return { id: r.rows[0].id as string, entity: r.rows[0].entity_id as string };
}

describe('GET /registers/procurement/{entity_id}/chain', () => {
  it('returns the order as root with the linked record as a node and one edge; a reader of procurement only does not see the other register', async () => {
    const site = await makeSite(db, R, { prefix: PREFIX });
    const order = await rec('procurement', site.id, { po_wo_no: `${PREFIX}-PO1` });
    const wh = await rec('warehouse', site.id, { procurement_order_id: order.entity });
    const both = await actor(app, db, { level: 'view', grants: [...G('procurement', 'view'), ...G('warehouse', 'view')], regions: [R], modules: null });
    const res = await both.api.call('get', `/registers/procurement/${order.entity}/chain`);
    expect(res.status).toBe(200);
    expect(res.body.root).toEqual({ register_key: 'procurement', entity_id: order.entity });
    const nodeIds = res.body.nodes.map((n: { record_id: string }) => n.record_id);
    expect(nodeIds).toContain(order.id);
    expect(nodeIds).toContain(wh.id);
    expect(res.body.edges.some((e: { field: string }) => e.field === 'procurement_order_id')).toBe(true);
    expect(res.body.capped).toBe(false);
    expect(res.body.capped_reason).toBeNull();
    expect(res.body.edges.every((e: { direction: string }) => ['to', 'from'].includes(e.direction))).toBe(true);

    const only = await actor(app, db, { level: 'view', grants: G('procurement', 'view'), regions: [R], modules: null });
    const r2 = await only.api.call('get', `/registers/procurement/${order.entity}/chain`);
    expect(r2.status).toBe(200);
    expect(r2.body.nodes.map((n: { record_id: string }) => n.record_id)).not.toContain(wh.id);
  });

  it('is 404 for an unknown order and for a caller whose regions do not include it, 422 for a bad id, 403 without the register', async () => {
    const site = await makeSite(db, R, { prefix: PREFIX });
    const order = await rec('procurement', site.id, { po_wo_no: `${PREFIX}-PO2` });
    const elsewhere = await actor(app, db, { level: 'view', grants: G('procurement', 'view'), regions: [R + 1], modules: null });
    expect((await elsewhere.api.call('get', `/registers/procurement/${order.entity}/chain`)).status).toBe(404);
    const ok = await actor(app, db, { level: 'view', grants: G('procurement', 'view'), regions: [R], modules: null });
    expect((await ok.api.call('get', '/registers/procurement/00000000-0000-4000-8000-000000000000/chain')).status).toBe(404);
    expect((await ok.api.call('get', '/registers/procurement/not-a-uuid/chain')).status).toBe(422);
    const none = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [R], modules: null });
    expect((await none.api.call('get', `/registers/procurement/${order.entity}/chain`)).status).toBe(403);
  });
});
