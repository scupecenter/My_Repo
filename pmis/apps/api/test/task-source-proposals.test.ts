import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { q } from './calc-helpers';
import { superDb } from './helpers';

/** AUTO-G12 (migration 8024): the proposed task-source rows for the other registers exist and are inactive, so nothing fires until the owner turns them on. */
let db: PgClient;
beforeAll(async () => {
  db = await superDb();
});
afterAll(async () => {
  await db.end();
});

describe('task source proposals (8024)', () => {
  it('seeds the four proposed rows inactive', async () => {
    const rows = await q<{ register_key: string; task_code: string; date_field: string; is_active: boolean }>(
      db,
      `SELECT register_key, task_code, date_field, is_active FROM register_task_sources WHERE (register_key, task_code) IN (('as_built','D15'),('dismantle','E1'),('dismantle','E2'),('readiness_handover','D17')) ORDER BY register_key, task_code`,
    );
    expect(rows.map((r) => `${r.register_key}:${r.task_code}:${r.date_field}`)).toEqual(['as_built:D15:as_built_date', 'dismantle:E1:rfd_date', 'dismantle:E2:work_end_date', 'readiness_handover:D17:hoto_package_actual_date']);
    expect(rows.every((r) => r.is_active === false)).toBe(true);
  });
  it('leaves the existing active rows alone', async () => {
    const rows = await q<{ n: string }>(db, `SELECT count(*)::text AS n FROM register_task_sources WHERE is_active AND register_key IN ('procurement','permits_hse','gecol','hlc')`);
    expect(Number(rows[0]!.n)).toBeGreaterThanOrEqual(11);
  });
});
