import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 12611 (Master decision 397, items 14): issues and quality are one central PMO register each,
 * two perspectives, mandatory project/plan/request/responsible/due linkage, no second register. */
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

describe('PMO unification issues and quality (12611)', () => {
  it('marks the register PMO-owned, one register, two perspectives', async () => {
    const d = await db.query(
      `SELECT register_key, rules->>'owner_unit' AS owner_unit,
              rules->'pmo_unification'->>'one_register' AS one_register,
              rules->'pmo_unification'->>'project_filtered_view' AS filtered
       FROM register_definitions WHERE register_key IN ('issues','quality') ORDER BY register_key`,
    );
    expect(d.rows).toHaveLength(2);
    for (const r of d.rows) {
      expect(r.owner_unit).toBe('PMO');
      expect(r.one_register).toBe('true');
      expect(r.filtered).toBe('true');
    }
  });

  it('seeds the mandatory linkage fields on the one register', async () => {
    const f = await db.query(
      `SELECT register_key, code FROM register_fields
       WHERE register_key IN ('issues','quality')
         AND code IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_user','due_date')`,
    );
    expect(f.rows).toHaveLength(10);
  });
});
