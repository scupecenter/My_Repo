import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 12631 (Master decision 397): custom registers is one central PMO register, two perspectives,
 * mandatory project/plan/request/responsible/due linkage, no second register and no per-project copy. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770123)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770123)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification custom registers (12631)', () => {
  it('marks every custom register PMO-owned, one register, two perspectives', async () => {
    const d = await db.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE rules->>'owner_unit' = 'PMO'
                AND rules->'pmo_unification'->>'one_register' = 'true'
                AND rules->'pmo_unification'->>'project_filtered_view' = 'true')::int AS marked
       FROM register_definitions WHERE is_custom`,
    );
    expect(d.rows[0].marked).toBe(d.rows[0].total);
  });

  it('stamps new custom registers PMO-owned at write time', async () => {
    const t = await db.query(
      `SELECT tgname FROM pg_trigger
       WHERE tgname = 'trg_pmo_unification_custom_register' AND NOT tgisinternal`,
    );
    expect(t.rows).toHaveLength(1);
  });
});
