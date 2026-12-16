import type { NestExpressApplication } from '@nestjs/platform-express';
import { Client as PgClient } from 'pg';
import type { Client as Pg } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { G } from './reg-helpers';
import { Actor, actor } from './wf-helpers';

/** WH-2 order-lines door (migration 1484), straight against the database as the application role (sham_app). */
let app: NestExpressApplication;
let db: Pg;
let scopedEditor: Actor;
let globalEditor: Actor;
let noGrant: Actor;
let globalOrderId: string;

beforeAll(async () => {
  app = await startApp();
  db = await superDb();
  scopedEditor = await actor(app, db, { level: 'entry', grants: G('procurement', 'view', 'edit'), regions: [1], modules: null });
  globalEditor = await actor(app, db, { level: 'entry', grants: G('procurement', 'view', 'edit'), regions: null, modules: null });
  noGrant = await actor(app, db, { level: 'view', grants: G('sites', 'view'), regions: [1], modules: null });
  // A global Procurement order still in entry: region_id is NULL.
  const r = await db.query(
    `INSERT INTO register_records (entity_id, register_key, site_id, region_id, is_global, state, is_current, data)
     VALUES (gen_random_uuid(), 'procurement', NULL, NULL, true, 'entry', true, '{}'::jsonb) RETURNING entity_id`,
  );
  globalOrderId = r.rows[0].entity_id;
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

describe('po-receipt-check-door door (no signed-in actor)', () => {
  it('refuses a session with no signed-in actor and no job context', async () => {
    const bare = await superDb();
    try {
      for (const call of ["po_receipt_check_json()"]) {
        await expect(bare.query(`SELECT ${call}`), call).rejects.toThrow(/sign in or job context required/);
      }
    } finally {
      await bare.end();
    }
  });

  it('refuses order lines on a global order (region NULL) for scoped and grant-less editors, allows the all-regions editor', async () => {
    await tx(async (c) => {
      for (const who of [scopedEditor, noGrant]) {
        await beginAs(c, who.user.id);
        await c.query('SAVEPOINT s');
        await expect(
          c.query('SELECT proc_save_order_lines($1::uuid, $2::jsonb, 1, $3) AS r', [globalOrderId, '[]', 'global order lines test']),
        ).rejects.toThrow(/Procurement edit right is needed/);
        await c.query('ROLLBACK TO s');
      }
      await beginAs(c, globalEditor.user.id);
      const saved = await c.query('SELECT proc_save_order_lines($1::uuid, $2::jsonb, 1, $3) AS r', [
        globalOrderId,
        '[]',
        'global order lines test',
      ]);
      expect(saved.rows[0].r).toEqual([]);
    });
  });
});
