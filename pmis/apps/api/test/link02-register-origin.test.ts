import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { makeSite, plainAdmin, type Actor } from './wf-helpers';

/** LINK-02: a generated draft lands in every active register; origin, not custom. */
let app: NestExpressApplication; let db: PgClient; let admin: Actor;
beforeAll(async () => { app = await startApp(); db = await superDb(); admin = await plainAdmin(app, db); });
afterAll(async () => { await db.end(); await app.close(); });

describe('LINK-02 register origin', () => {
  it('creates one automation draft in every active register with no custom-field error', async () => {
    await db.query('BEGIN');
    try {
      const site = await makeSite(db, 5, { prefix: 'L02' });
      await beginAs(db, admin.user.id, {});
      const regs = (await db.query(
        `SELECT register_key, site_scoped FROM register_definitions
          WHERE is_active AND enabled ORDER BY register_key`)).rows as { register_key: string; site_scoped: boolean }[];
      expect(regs.length).toBeGreaterThan(10);
      await db.query('SET LOCAL ROLE sham_app');
      for (const r of regs) {
        const id = (await db.query(
          `SELECT automation_create_draft($1::text, NULL, $2::uuid, $3::int, '{}'::jsonb,
             jsonb_build_object('automation', jsonb_build_object('flow_id', 'link02-test')), $4::uuid, NULL) AS id`,
          [r.register_key, r.site_scoped ? site.id : null, r.site_scoped ? 5 : null, admin.user.id])).rows[0].id;
        const row = (await db.query(
          `SELECT custom, origin, source FROM register_records WHERE id = $1`, [id])).rows[0];
        expect(row.custom).not.toHaveProperty('automation');
        expect(row.origin.automation.flow_id).toBe('link02-test');
        expect(row.source).toBe('automation');
      }
      await db.query('RESET ROLE');
    } finally { await db.query('ROLLBACK'); }
  });

  it('wh_auto dedupe reads origin: a short item gives one PR draft, repeat gives none new', async () => {
    await db.query('BEGIN');
    try {
      const site = await makeSite(db, 5, { prefix: 'L02W' });
      await beginAs(db, admin.user.id, {});
      await db.query('SET LOCAL ROLE sham_app');
      const first = (await db.query(
        `SELECT wh_auto_record_ensure('procurement', $1::uuid, 5, '{}'::jsonb, 'link02-wh') AS id`,
        [site.id])).rows[0].id;
      const again = (await db.query(
        `SELECT wh_auto_record_ensure('procurement', $1::uuid, 5, '{}'::jsonb, 'link02-wh') AS id`,
        [site.id])).rows[0].id;
      expect(again).toBe(first);
      const n = (await db.query(
        `SELECT count(*)::int AS n FROM register_records
          WHERE origin -> 'wh_auto' ->> 'dedupe' = 'link02-wh'`)).rows[0].n;
      expect(n).toBe(1);
    } finally { await db.query('ROLLBACK'); }
  });

  it('custom_validate strips reserved keys but still refuses unknown fields', async () => {
    await db.query('BEGIN');
    try {
      await beginAs(db, admin.user.id, {});
      await db.query('SET LOCAL ROLE sham_app');
      await expect(db.query(
        `SELECT automation_create_draft('risks', NULL, NULL, NULL, '{}'::jsonb,
           '{"automation":{"flow_id":"x"},"link_rule":{"dedupe":"y"},"wh_auto":{"dedupe":"z"}}'::jsonb,
           $1::uuid, NULL)`, [admin.user.id])).resolves.toBeTruthy();
      await db.query('RESET ROLE');
      await expect(db.query(
        `UPDATE register_records SET custom = '{"no_such_field_xyz": 1}'::jsonb
          WHERE origin -> 'automation' ->> 'flow_id' = 'x'`))
        .rejects.toThrow(/unknown custom field/);
    } finally { await db.query('ROLLBACK'); }
  });
});
