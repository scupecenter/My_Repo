import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4200 (records review 2026-12-05, G-C2 + G-C7): permits_hse_om gets default global L1/L3 matrix cells with no
 * holder (same shape as 4148), and as_built/dismantle/warehouse/warranty_dlp get register_task_sources rows so register
 * approval closes workflow tasks D15/E2/E3/B14. */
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
  it('links the four registers to their workflow tasks with a stamping date field', async () => {
    const r = await db.query(
      `SELECT register_key, task_code, date_field FROM register_task_sources
       WHERE (register_key, task_code) IN (('as_built','D15'), ('dismantle','E2'), ('warehouse','E3'), ('warranty_dlp','B14'))
       ORDER BY register_key`,
    );
    expect(r.rows).toEqual([
      { register_key: 'as_built', task_code: 'D15', date_field: 'as_built_date' },
      { register_key: 'dismantle', task_code: 'E2', date_field: 'work_end_date' },
      { register_key: 'warehouse', task_code: 'E3', date_field: 'doc_date' },
      { register_key: 'warranty_dlp', task_code: 'B14', date_field: 'start_date' },
    ]);
    const t = await db.query(
      `SELECT count(*)::int AS n FROM task_definitions WHERE code = ANY (ARRAY['D15','E2','E3','B14'])`,
    );
    expect(t.rows[0].n).toBe(4);
  });
});
