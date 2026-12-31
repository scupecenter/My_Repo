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
