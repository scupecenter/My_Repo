import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { plainAdmin, type Actor } from './wf-helpers';

/** FEAT-03: asset/pm_plan kinds resolve on real tables; om_ticket never raises. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('FEAT-03 entity kinds', () => {
  it('an asset links to contract, document and work order; all three on its graph; QR href opens it', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      const asset = (await db.query(
        `INSERT INTO asset_lifecycle (code, asset_ref, title_en, status, created_by)
         VALUES ('FEAT03-1', 'FEAT03-1', 'Tower asset', 'in_service', $1) RETURNING id`, [admin.user.id])).rows[0].id;
      await db.query('SET LOCAL ROLE sham_app');
      const ref = (await db.query(`SELECT * FROM entity_ref('asset', $1)`, [asset])).rows;
      expect(ref).toHaveLength(1);
      expect(ref[0].label).toContain('FEAT03-1');
      expect(ref[0].href).toBe(`/assets/${asset}`);
      expect((await db.query(`SELECT entity_ref_valid('asset', $1::text) AS ok`, [asset])).rows[0].ok).toBe(true);
      await db.query('RESET ROLE');
      await db.query(
        `INSERT INTO link_types (code, name_en, name_ar, from_kind, to_kind, source) VALUES
           ('feat03_doc', 'Documented by', 'موثّق بـ', 'asset', 'document', 'manual'),
           ('feat03_wo', 'Work order', 'أمر عمل', 'asset', 'register_record', 'manual')
         ON CONFLICT (code) DO NOTHING`);
      for (const [type, kind] of [['covered_by', 'contract'], ['feat03_doc', 'document'], ['feat03_wo', 'register_record']] as const) {
        await db.query(
          `INSERT INTO record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref)
           VALUES ($1, 'asset', $2, $3, gen_random_uuid(), 'feat03')`, [type, asset, kind]);
      }
      await db.query('SET LOCAL ROLE sham_app');
      const graph = (await db.query(`SELECT entity_graph('asset', $1) AS j`, [asset])).rows[0].j;
      expect(graph.present).toBe(true);
      expect(graph.edges).toHaveLength(3);
      // om_ticket: inactive until its table lands; reads answer, never raise.
      const ticket = await db.query(`SELECT * FROM entity_ref('om_ticket', gen_random_uuid())`);
      expect(ticket.rows).toHaveLength(0);
      const valid = await db.query(
        `SELECT entity_ref_valid('om_ticket', gen_random_uuid()::text) AS ok`);
      expect(valid.rows[0].ok).toBe(false);
      await db.query('RESET ROLE');
      const plan = (await db.query(
        `INSERT INTO om_pm_plans (code, title_en, status, created_by) VALUES ('FEAT03-PM', 'PM', 'active', $1) RETURNING id`, [admin.user.id])).rows[0].id;
      await db.query('SET LOCAL ROLE sham_app');
      expect((await db.query(`SELECT * FROM entity_ref('pm_plan', $1)`, [plan])).rows).toHaveLength(1);
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });
});
