import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4200 (records review 2026-12-05, G-C2 + G-C7): permits_hse_om gets default global L1/L3 matrix cells with no
 * holder (same shape as 4148), and no task source rows are seeded here (E3 and B14 are open questions). */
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

describe('om matrix cells (4200, G-C2)', () => {
  it('seeds a default L1 and L3 cell for permits_hse_om, with no assignee', async () => {
    const c = await db.query(
      `SELECT level FROM matrix_cells
       WHERE register_key = 'permits_hse_om' AND task_def_id IS NULL AND region_id IS NULL AND retired_at IS NULL ORDER BY level`,
    );
    expect(c.rows.map((r) => r.level)).toEqual([1, 3]);
    const a = await db.query(
      `SELECT count(*)::int AS n FROM matrix_cell_assignees a JOIN matrix_cells c2 ON c2.id = a.cell_id
       WHERE c2.register_key = 'permits_hse_om' AND c2.task_def_id IS NULL AND c2.region_id IS NULL AND c2.retired_at IS NULL`,
    );
    expect(a.rows[0].n).toBe(0);
  });
});

describe('register task sources (4200, G-C7)', () => {
  it('does not seed task sources: warehouse E3, warranty_dlp B14, as_built D15 (4275) and dismantle E2 are not rows of 4200', async () => {
    const sql = readFileSync(join(__dirname, '../../../db/sql/4200_om_cells_task_sources.sql'), 'utf8');
    expect(sql).not.toMatch(/INSERT INTO register_task_sources/);
    expect(readFileSync(join(__dirname, '../prisma/migrations/4200_om_cells_task_sources/migration.sql'), 'utf8')).toBe(sql);
    const r = await db.query(`SELECT 1 FROM register_task_sources WHERE (register_key, task_code) IN (('dismantle','E2'), ('warehouse','E3'), ('warranty_dlp','B14'))`);
    expect(r.rowCount).toBe(0);
  });
});
