import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4138 (records review P1): risks residual assessment, contingency and materialized-into;
 * change control impact assessment, implementation, rollback, requester and the change document. */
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

describe('risks and change control P1 fields (4138)', () => {
  it('seeds the new risks fields', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'risks' AND code IN
       ('residual_probability','residual_impact','residual_score','contingency_cost','contingency_time_days','materialized_record') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['contingency_cost', 'contingency_time_days', 'materialized_record', 'residual_impact', 'residual_probability', 'residual_score']);
    expect(by.residual_probability).toBe('number');
    expect(by.residual_score).toBe('number');
  });

  it('seeds the new change control fields', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'change_control' AND code IN
       ('change_file','requester','cost_impact','schedule_impact_days','scope_impact','risk_impact','implementation_date','implementer','verification_date','closure_date','rollback_plan') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['change_file', 'closure_date', 'cost_impact', 'implementation_date', 'implementer', 'requester', 'risk_impact', 'rollback_plan', 'schedule_impact_days', 'scope_impact', 'verification_date']);
    expect(by.change_file).toBe('file');
    expect(by.requester).toBe('user');
    expect(by.implementer).toBe('user');
    expect(by.cost_impact).toBe('number');
  });
});
