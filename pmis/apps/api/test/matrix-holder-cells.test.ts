import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4148 (records review 2026-12-05, G-C1): the eight registers without any Matrix cell get default global L1/L3 cells
 * with no holder, so approval stops falling through B10 to System Admins and the owner names holders in Settings. */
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

const REGS = ['incidents', 'lessons_learned', 'invoices', 'tools_equipment', 'contract_boq', 'warranty_dlp', 'car_dispatcher', 'financial_advances'];

describe('matrix holder cells (4148)', () => {
  it('seeds a default L1 and L3 cell per register, with no assignee', async () => {
    const c = await db.query(
      `SELECT register_key, level FROM matrix_cells
       WHERE register_key = ANY ($1::text[]) AND task_def_id IS NULL AND region_id IS NULL AND retired_at IS NULL ORDER BY register_key, level`,
      [REGS],
    );
    expect(c.rows.length).toBe(16);
    const a = await db.query(
      `SELECT count(*)::int AS n FROM matrix_cell_assignees a JOIN matrix_cells c2 ON c2.id = a.cell_id
       WHERE c2.register_key = ANY ($1::text[]) AND c2.task_def_id IS NULL AND c2.region_id IS NULL AND c2.retired_at IS NULL`,
      [REGS],
    );
    expect(a.rows[0].n).toBe(0);
  });
});
