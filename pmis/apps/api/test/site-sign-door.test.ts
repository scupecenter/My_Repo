import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/** ISDP-04 Site Sign doors (migration 12233), straight against the database as the application role (sham_app):
 * create a POD, list/summary/DN/claims reads, a manual claim, and refusal of a region user with no warehouse
 * grant in both layers (database doors and API service). Both application roles hold the same SELECT/EXECUTE. */
let app: NestExpressApplication;
let db: Pg;
let maker: Actor;
let outsider: Actor;
let siteId: string;
let itemId: string;
let movementId: string;
const tag = `${process.pid}${Date.now().toString(36)}`.toUpperCase();

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  maker = await actor(app, db, { level: 'entry', grants: G('warehouse', 'view', 'create', 'edit'), regions: [1], modules: null });
  // Inside region 1, but no warehouse grant at all: the read doors must refuse, region alone is not enough.
  outsider = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });
  const site = await db.query(
    `INSERT INTO sites (site_code, name, region_id, workflow_version_id, updated_at)
     SELECT $1, 'site sign door test', 1, id, now() FROM workflow_definitions WHERE version = 1 RETURNING id`,
    [`ZZ-SS-${tag}`],
  );
  siteId = site.rows[0].id;
  const item = await db.query(
    `INSERT INTO warehouse_items (item_code, item_group, name, name_ar) VALUES ($1, 'SS', 'Site sign probe', 'اختبار') RETURNING id`,
    [`SS-${tag}`],
  );
  itemId = item.rows[0].id;
  const mv = await db.query(
    `INSERT INTO wh_movements (entity_id, record_id, record_type, kind, status, site_id, region_id, is_global, doc_no, posted_at)
     VALUES (gen_random_uuid(), gen_random_uuid(), 'te_dn', 'issue', 'posted', $1, 1, false, $2, now()) RETURNING id`,
    [siteId, `DN-SS-${tag}`],
  );
  movementId = mv.rows[0].id;
  await db.query('INSERT INTO wh_movement_lines (movement_id, item_id, qty) VALUES ($1, $2, -2)', [movementId, itemId]);
});
afterAll(async () => {
  await db.end();
  await app.close();
});

async function tx(fn: (c: PgClient) => Promise<void>): Promise<void> {
  const c = new PgClient({ connectionString: process.env.TEST_DATABASE_URL });
  await c.connect();
  try {
    await c.query('BEGIN');
    await fn(c);
  } finally {
    await c.query('ROLLBACK');
    await c.end();
  }
}

describe('site sign doors (direct database)', () => {
  it('creates a POD, lists it, summarises, opens the DN and raises a claim', async () => {
    await tx(async (c) => {
      await beginAs(c, maker.user.id);
      const pod = (await c.query('SELECT site_sign_create($1::jsonb) AS r', [
        JSON.stringify({
          movement_id: movementId,
          signer_name: 'Door Test Signer',
          signature_hash: 'sig-door-test',
          client_op_id: `ss-door-${tag.toLowerCase()}`,
          lines: [{ item_id: itemId, received_qty: 1 }],
        }),
      ])).rows[0].r;
      expect(pod.pod_no).toMatch(/^POD-/);
      expect(pod.status).toBe('partial');
      expect(pod.lines).toHaveLength(1);

      const list = (await c.query('SELECT site_sign_list(NULL, $1::uuid, 200) AS r', [siteId])).rows[0].r as { id: string }[];
      expect(list.some((x) => x.id === pod.id)).toBe(true);

      const summary = (await c.query('SELECT site_sign_summary() AS r')).rows[0].r;
      expect(summary.partial).toBeGreaterThanOrEqual(1);

      const dn = (await c.query('SELECT site_sign_dn($1::uuid) AS r', [movementId])).rows[0].r;
      expect(dn.receipts.some((x: { id: string }) => x.id === pod.id)).toBe(true);

      // The short receipt auto-opened a claim; a manual claim joins it.
      const claim = (await c.query('SELECT site_sign_claim_create($1::jsonb) AS r', [
        JSON.stringify({ receipt_id: pod.id, kind: 'other', description: 'Door test manual claim' }),
      ])).rows[0].r;
      expect(claim.claim_no).toMatch(/^CLM-/);
      const claims = (await c.query("SELECT site_sign_claims_list('open', 200) AS r")).rows[0].r as { id: string; receipt_id: string }[];
      expect(claims.some((x) => x.id === claim.id)).toBe(true);
      expect(claims.filter((x) => x.receipt_id === pod.id).length).toBeGreaterThanOrEqual(2);
    });
  });

  it('refuses every read door (and create/claim) for a region user with no warehouse grant', async () => {
    await tx(async (c) => {
      await beginAs(c, outsider.user.id);
      const calls: [string, unknown[]][] = [
        ['SELECT site_sign_list(NULL, $1::uuid, 200) AS r', [siteId]],
        ['SELECT site_sign_summary() AS r', []],
        ['SELECT site_sign_dn($1::uuid) AS r', [movementId]],
        ['SELECT site_sign_claims_list(NULL, 200) AS r', []],
        ['SELECT site_sign_receipt_json($1::uuid) AS r', [movementId]],
        ['SELECT site_sign_boq_qty($1::uuid, NULL) AS r', [itemId]],
        ['SELECT site_sign_create($1::jsonb) AS r', [JSON.stringify({ movement_id: movementId, signer_name: 'No', signature_hash: 'x', lines: [{ item_id: itemId, received_qty: 1 }] })]],
        ['SELECT site_sign_claim_create($1::jsonb) AS r', [JSON.stringify({ receipt_id: movementId, description: 'No grant claim' })]],
      ];
      for (const [sql, params] of calls) {
        await c.query('SAVEPOINT s');
        await expect(c.query(sql, params), sql).rejects.toBeTruthy();
        await c.query('ROLLBACK TO s');
      }
    });
  });

  it('grants SELECT and EXECUTE to the application role, writes to neither role', async () => {
    // The migration grants both sham_app and pmis_app alike (asserted in site-sign-wiring); the deployment
    // sweep (9403) then consolidates the pmis_app alias rights into sham_app, the role that actually connects.
    const tables = ['site_sign_receipts', 'site_sign_lines', 'site_sign_claims', 'site_sign_links'];
    const doors = [
      'site_sign_settings_json()', 'admin_save_site_sign_settings(jsonb, text, integer)', 'site_sign_create(jsonb)',
      'site_sign_receipt_json(uuid)', 'site_sign_list(text, uuid, integer)', 'site_sign_dn(uuid)', 'site_sign_summary()',
      'site_sign_boq_qty(uuid, text)', 'site_sign_claim_create(jsonb)',
      'site_sign_claim_set_status(uuid, text, text, integer)', 'site_sign_claims_list(text, integer)', 'site_sign_require_view()',
    ];
    for (const t of tables) {
      const r = await db.query(
        `SELECT has_table_privilege('sham_app', 'public.' || $1, 'SELECT') AS sel,
                has_table_privilege('sham_app', 'public.' || $1, 'INSERT') AS ins,
                has_table_privilege('sham_app', 'public.' || $1, 'UPDATE') AS upd,
                has_table_privilege('sham_app', 'public.' || $1, 'DELETE') AS del,
                has_table_privilege('pmis_app', 'public.' || $1, 'INSERT') AS pins,
                has_table_privilege('pmis_app', 'public.' || $1, 'UPDATE') AS pupd,
                has_table_privilege('pmis_app', 'public.' || $1, 'DELETE') AS pdel`,
        [t],
      );
      expect(r.rows[0], t).toEqual({ sel: true, ins: false, upd: false, del: false, pins: false, pupd: false, pdel: false });
    }
    for (const d of doors) {
      const r = await db.query(`SELECT has_function_privilege('sham_app', 'public.' || $1, 'EXECUTE') AS ok`, [d]);
      expect(r.rows[0].ok, `sham_app ${d}`).toBe(true);
    }
  });

  it('refuses the API reads for the same user, serves them to the warehouse viewer', async () => {
    for (const path of ['/warehouse/site-sign', '/warehouse/site-sign/summary', `/warehouse/site-sign/dn/${movementId}`, '/warehouse/site-sign/claims']) {
      expect((await outsider.api.call('get', path)).status, path).toBe(403);
      expect((await maker.api.call('get', path)).status, path).toBe(200);
    }
  });
});
