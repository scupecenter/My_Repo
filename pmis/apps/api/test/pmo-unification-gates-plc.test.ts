import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 12633 (Master decision 397, item 21): gates, PLC and initiation is one central PMO register,
 * two perspectives, mandatory project/plan/request/responsible/due linkage, no second register. */
let app: NestExpressApplication;
let db: PgClient;
beforeAll(async () => {
  app = await startApp();
  db = await superDb();
});
beforeEach(async () => {
  await db.query('SELECT pg_advisory_lock(770127)');
});
afterEach(async () => {
  await db.query('SELECT pg_advisory_unlock(770127)');
});
afterAll(async () => {
  await db.end();
  await app.close();
});

describe('PMO unification gates-plc (12633)', () => {
  it('carries the mandatory linkage columns on the one central table(s)', async () => {
    const present = await db.query(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name IN ('pmo_stage_gate_decisions','pmo_stage_gate_definitions')`,
    );
    // On a carrier base that predates a table the guarded migration is a no-op for it;
    // once the carrier restacks on main the table exists and every linkage column must be there.
    for (const row of present.rows) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
           AND column_name IN ('project_ref','plan_item_ref','pmo_request_ref','responsible_ref','due_date')`,
        [row.table_name],
      );
      expect(c.rows).toHaveLength(5);
    }
    // The steering-committee link rides the decisions register when it exists.
    if (present.rows.some((r: { table_name: string }) => r.table_name === 'pmo_stage_gate_decisions')) {
      const c = await db.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'pmo_stage_gate_decisions'
           AND column_name = 'committee_decision_ref'`);
      expect(c.rows).toHaveLength(1);
    }
  });
  it('keeps the 12633 prisma migration and its db/sql mirror byte-identical', () => {
    const mig = readFileSync(
      join(__dirname, '..', 'prisma', 'migrations', '12633_pmo_unification_gates_plc', 'migration.sql'), 'utf8');
    const mirror = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'sql', '12633_pmo_unification_gates_plc.sql'), 'utf8');
    expect(mig).toBe(mirror);
  });
});
