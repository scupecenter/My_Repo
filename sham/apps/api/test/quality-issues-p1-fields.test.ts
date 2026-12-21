import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startApp, superDb } from './helpers';

/** Migration 4137 (records review P1): quality evidence file, re-inspection date, rework cost, inspector;
 * issues priority, impact, escalation and evidence file. severity/result/activity and issue_status stay on their 056 lists. */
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

describe('quality and issues P1 fields (4137)', () => {
  it('seeds the new quality fields', async () => {
    const f = await db.query(
      `SELECT code, field_type FROM register_fields WHERE register_key = 'quality' AND code IN ('inspector','evidence_file','reinspection_date','rework_cost') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r.field_type]));
    expect(Object.keys(by).sort()).toEqual(['evidence_file', 'inspector', 'reinspection_date', 'rework_cost']);
    expect(by.inspector).toBe('user');
    expect(by.evidence_file).toBe('file');
    expect(by.rework_cost).toBe('number');
  });

  it('seeds the new issues fields and the IssuePriority catalogue, pending and open', async () => {
    const f = await db.query(
      `SELECT code, field_type, list_catalogue FROM register_fields WHERE register_key = 'issues' AND code IN ('priority','impact','escalated_to','escalation_date','evidence_file') ORDER BY code`,
    );
    const by = Object.fromEntries(f.rows.map((r) => [r.code, r]));
    expect(Object.keys(by).sort()).toEqual(['escalated_to', 'escalation_date', 'evidence_file', 'impact', 'priority']);
    expect(by.priority).toMatchObject({ field_type: 'list_code', list_catalogue: 'IssuePriority' });
    expect(by.escalated_to.field_type).toBe('user');
    const c = await db.query(`SELECT status, allow_other FROM list_catalogues WHERE code = 'IssuePriority'`);
    expect(c.rows).toEqual([{ status: 'pending', allow_other: true }]);
    const v = await db.query(`SELECT code FROM list_values WHERE catalogue_code = 'IssuePriority' ORDER BY sort_order`);
    expect(v.rows.map((r) => r.code)).toEqual(['Low', 'Medium', 'High', 'Critical']);
  });

  it('leaves the 056 list catalogues of both registers untouched', async () => {
    const f = await db.query(
      `SELECT register_key, code, list_catalogue FROM register_fields WHERE (register_key, code) IN
       (('quality','severity'),('quality','result'),('quality','activity'),('issues','issue_status')) ORDER BY 1, 2`,
    );
    expect(f.rows).toEqual([
      { register_key: 'issues', code: 'issue_status', list_catalogue: 'IssueStatus' },
      { register_key: 'quality', code: 'activity', list_catalogue: 'QCActivity' },
      { register_key: 'quality', code: 'result', list_catalogue: 'QIResult' },
      { register_key: 'quality', code: 'severity', list_catalogue: 'Severity' },
    ]);
  });
});
