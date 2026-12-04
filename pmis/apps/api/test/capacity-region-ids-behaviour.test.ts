import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { beginAs, makeAdmin, makeUser, superDb } from './helpers';

/**
 * Migration 4182 (gap 32): a capacity plan crew region is checked against the regions table, not the literal 1 to 7. Cases run inside a
 * transaction that is rolled back, so no region, setting or audit row stays in the shared database.
 */
let db: PgClient;
let adminId: string;

beforeAll(async () => {
  db = await superDb();
  adminId = (await makeAdmin(db)).id;
});
afterAll(async () => {
  await db.end();
});

const plan = (regionId: number) => ({
  skills: [{ code: 'rig', name_en: 'Rigging', name_ar: '' }],
  crews: [{ id: 'c1', region_id: regionId, name: 'Crew One', size: 5, skills: ['rig'] }],
  efforts: [{ task_code: 'T1', skill: 'rig', person_days: 10 }],
  days_per_week: 5, utilization_pct: 80, horizon_weeks: 8,
});
const setPlan = (body: unknown, reason = 'test', version: number | null = null) =>
  db.query(`SELECT admin_set_capacity_plan($1::jsonb, $2, $3) AS j`, [JSON.stringify(body), reason, version]);

describe('capacity plan crew regions against the database (4182)', () => {
  it('a crew in a region added in Lists is accepted, the plan is saved and audited', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await db.query(`INSERT INTO regions (id, code, name_en) VALUES (88, 'TEST88', 'Test 88')`);
    const r = await setPlan(plan(88));
    expect(r.rows[0].j).toBeTruthy();
    const cfg = await db.query(`SELECT value FROM settings WHERE key = 'capacity.plan'`);
    expect((cfg.rows[0]!.value as { crews: { region_id: number }[] }).crews[0]!.region_id).toBe(88);
    const audit = await db.query(`SELECT action FROM audit_log WHERE action = 'capacity_plan_update' ORDER BY id DESC LIMIT 1`);
    expect(audit.rows[0]?.action).toBe('capacity_plan_update');
    await db.query('ROLLBACK');
  });

  it('a crew in a region that does not exist is refused and nothing is written', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await expect(setPlan(plan(99999))).rejects.toThrow();
    const cfg = await db.query(`SELECT value FROM settings WHERE key = 'capacity.plan'`);
    expect(JSON.stringify(cfg.rows[0]?.value ?? {})).not.toContain('99999');
    await db.query('ROLLBACK');
  });

  it('regions 1 to 7 behave as before, a stale version is refused and only a settings admin saves', async () => {
    await db.query('BEGIN');
    await beginAs(db, adminId);
    await setPlan(plan(7));
    const etag = (await db.query(`SELECT settings_etag('capacity.plan') AS v`)).rows[0].v as number;
    await expect(setPlan(plan(7), 'stale', etag + 5)).rejects.toThrow(/precondition_failed/);
    await db.query('ROLLBACK');
    await db.query('BEGIN');
    const plain = await makeUser(db);
    await beginAs(db, plain.id);
    await expect(setPlan(plan(7))).rejects.toThrow();
    await db.query('ROLLBACK');
  });
});
