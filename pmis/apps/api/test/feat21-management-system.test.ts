import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  auditorIndependent, canCloseFinding, imsKpi, nextObligationCheck,
} from '../src/qc/management-system';

const root = join(__dirname, '..', '..', '..');
const sql = readFileSync(join(root, 'db/sql/202612312313_feat21_management_system.sql'), 'utf8');
const mirror = readFileSync(
  join(root, 'apps/api/prisma/migrations/202612312313_feat21_management_system/migration.sql'),
  'utf8');

describe('FEAT-21 management system', () => {
  it('accept: an auditor cannot audit their own unit', () => {
    expect(auditorIndependent({
      id: '1', leadAuditorId: 'u1', leadUnit: 'Quality', auditeeUnit: 'quality',
    })).toBe(false);
    expect(auditorIndependent({
      id: '1', leadAuditorId: 'u1', leadUnit: 'Quality', auditeeUnit: 'Operations',
    })).toBe(true);
  });

  it('accept: a finding closes only after an effectiveness check', () => {
    const base = {
      id: 'f1', grade: 'major' as const, dueAt: '2026-12-01', clauseRef: '8.5',
    };
    expect(canCloseFinding({ ...base, state: 'action', effectivenessResult: null })).toBe(false);
    expect(canCloseFinding({ ...base, state: 'effectiveness', effectivenessResult: 'fail' })).toBe(false);
    expect(canCloseFinding({ ...base, state: 'effectiveness', effectivenessResult: 'pass' })).toBe(true);
  });

  it('KPI and obligation next check', () => {
    const kpi = imsKpi({
      programmes: [{ state: 'done', plannedAt: null }, { state: 'planned', plannedAt: '2027-01-01' }],
      findings: [
        { id: 'a', grade: 'minor', state: 'open', effectivenessResult: null, dueAt: '2026-12-01', clauseRef: '8.5' },
        { id: 'b', grade: 'minor', state: 'open', effectivenessResult: null, dueAt: '2027-02-01', clauseRef: '8.5' },
      ],
      today: '2026-12-31',
    });
    expect(kpi).toEqual({ auditsOnPlan: 2, findingsOverdue: 1, repeatFindings: 1 });
    expect(nextObligationCheck('2026-12-31', 90)).toBe('2027-03-31');
  });

  it('migration+mirror identical; programme, findings, obligations, reviews, settings OFF', () => {
    expect(mirror).toBe(sql);
    for (const needle of [
      'audit_programme', 'audit_findings', 'compliance_obligations', 'management_reviews',
      'ims_actions', 'management_review_pack', 'effectiveness', 'auditor',
      'ims.programme', '"enabled":false', 'QUALITY_MANAGER', 'HSE_MANAGER',
      'RISK_MANAGER', 'QA_ASSURANCE', 'FORCE ROW LEVEL SECURITY', 'SECURITY DEFINER',
    ]) expect(sql).toContain(needle);
  });
});

// ---- execution proof as sham_app (real doors, rolled back) ----
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Client as PgClient } from 'pg';
import { afterAll, beforeAll } from 'vitest';
import { beginAs, startApp, superDb } from './helpers';
import { type Actor, plainAdmin } from './wf-helpers';
let execApp: NestExpressApplication; let execDb: PgClient; let execAdmin: Actor;
beforeAll(async () => { execApp = await startApp(); execDb = await superDb(); execAdmin = await plainAdmin(execApp, execDb); });
afterAll(async () => { await execDb.end(); await execApp.close(); });
async function asApp<T>(run: () => Promise<T>): Promise<T> {
  await execDb.query('SET LOCAL ROLE sham_app');
  try { return await run(); } finally { await execDb.query('RESET ROLE'); }
}
async function expectRefused(run: () => Promise<unknown>, re: RegExp) {
  await execDb.query('SAVEPOINT exec_refused');
  await expect(asApp(run)).rejects.toThrow(re);
  await execDb.query('ROLLBACK TO SAVEPOINT exec_refused');
}
describe('FEAT-21 execution proof as sham_app', () => {
  it('audit programme save when enabled, dashboard, direct empty, anon refused', async () => {
    await execDb.query('BEGIN');
    try {
      await beginAs(execDb, execAdmin.user.id, {});
      await execDb.query(`UPDATE settings SET value = value || '{"enabled":true}'::jsonb WHERE key = 'ims.programme'`);
      const saved = await asApp(async () => (await execDb.query(
        `SELECT public.audit_programme_save($1::jsonb, 'feat21 exec test') AS j`,
        [JSON.stringify({"code": "EXEC-AUD-1", "scope": "exec scope", "lead_unit": "quality", "auditee_unit": "operations", "status": "planned"})])).rows[0].j);
      expect(JSON.stringify(saved)).toContain('EXEC-AUD-1');
      const dash = await asApp(async () => (await execDb.query(`SELECT public.ims_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(dash)).toContain('EXEC-AUD-1');
      const direct = await asApp(async () => (await execDb.query(
        `SELECT count(*)::int AS n FROM public.audit_programme WHERE id = $1`, [saved.id])).rows[0].n);
      expect(direct).toBe(0);
      await beginAs(execDb, null, {});
      const anon = await asApp(async () => (await execDb.query(`SELECT public.ims_dashboard_json() AS j`)).rows[0].j);
      expect(JSON.stringify(anon)).not.toContain('EXEC-AUD-1');
      await expectRefused(() => execDb.query(
        `SELECT public.audit_programme_save($1::jsonb, 'feat21 anon')`,
        [JSON.stringify({"code": "EXEC-AUD-1", "scope": "exec scope", "lead_unit": "quality", "auditee_unit": "operations", "status": "planned"})]), /admin|actor|privilege/i);
    } finally { await execDb.query('ROLLBACK'); }
  });

});
