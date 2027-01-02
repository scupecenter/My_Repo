import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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
    // the migration names no holder: it never writes matrix_cell_assignees (other test files may add assignees to these cells in the shared database)
    const sql = readFileSync(resolve(__dirname, '../../../db/sql/202701021656_matrix_holder_cells.sql'), 'utf8');
    expect(sql).not.toMatch(/matrix_cell_assignees/);
  });
});
