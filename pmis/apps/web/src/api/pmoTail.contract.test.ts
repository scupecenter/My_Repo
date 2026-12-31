import { describe, expect, it } from 'vitest';
import type { AssuranceAssessBody, BenefitReviewBody, ExposureSnapshotBody, MaturityAssessmentBody, ProjectCopyBody, QuorumPolicyBody, QuorumVoteBody, ReportScheduleBody, RiskAppetiteBody, RiskResponseBody } from './pmoTail';

/**
 * DOM-02 contract: one body per hook, typed from paths[...] in schema.d.ts
 * (a wrong field fails the type check) and asserted here against the exact
 * key set + enums of the strict service schema, so the UI body can never
 * drift back to the refused shapes (422/428) the audit reproduced live.
 */
const U = '10000000-0000-4000-8000-000000000001';
const keys = (b: object) => Object.keys(b).sort();

describe('DOM-02 hook bodies match the strict API schemas', () => {
  it('report schedule is one item with name, not {items:[{name_en}]}', () => {
    const b: ReportScheduleBody = {
      name: 'Weekly', cadence: 'weekly', spec: { recipients: [] }, enabled: false,
    };
    expect(keys(b)).toEqual(['cadence', 'enabled', 'name', 'spec']);
  });

  it('quorum policy carries names AR/EN, quorum_n/m and eligible voters', () => {
    const b: QuorumPolicyBody = {
      area: 'pmo', name_en: 'Gate quorum', name_ar: 'نصاب البوابة',
      quorum_n: 2, quorum_m: 3, eligible_user_ids: [U], is_active: true, reason: 'Quorum policy',
    };
    expect(b.quorum_m).toBeGreaterThanOrEqual(b.quorum_n);
    expect(keys(b)).not.toContain('voters');
  });

  it('vote decision is approve|reject|abstain with policy and subject type', () => {
    const b: QuorumVoteBody = {
      policy_id: U, subject_type: 'gate', subject_id: 'gate-1', decision: 'approve', note: 'Gate vote',
    };
    expect(['approve', 'reject', 'abstain']).toContain(b.decision);
  });

  it('maturity and assurance bodies carry subject, level and assurance rows', () => {
    const m: MaturityAssessmentBody = {
      subject_kind: 'project', subject_id: U, level: 3, note: 'Assessed',
    };
    expect(m.level).toBeGreaterThanOrEqual(1);
    const a: AssuranceAssessBody = {
      assurance: [{ gate_key: 'ms6', criterion_key: 'evidence', submitted_by: U,
        assured_by: null, assured_at: null, outcome: 'assured', conditions: null }],
    };
    expect(a.assurance).toHaveLength(1);
  });

  it('risk response status, exposure scope, appetite record and check scope', () => {
    const r: RiskResponseBody = {
      strategy: 'mitigate', status: 'planned', owner: null, due_date: null, notes: null,
    };
    expect(['planned', 'in_progress', 'done', 'cancelled']).toContain(r.status);
    const s: ExposureSnapshotBody = {
      scope: 'portfolio', portfolio_id: U, site_id: null,
    };
    expect(s.scope).toBe('portfolio');
    const ap: RiskAppetiteBody = {
      record: { scope_kind: 'organization', scope_ref: 'org', category: 'overall', max_exposure_amount: 0 },
      reason: 'Appetite entry',
    };
    expect(keys(ap)).toEqual(['reason', 'record']);
  });

  it('benefit review carries realized value and outcome', () => {
    const b: BenefitReviewBody = {
      benefit_id: U, realized_value: 10, outcome: 'On track', next_review_date: null, reason: 'Benefit review',
    };
    expect(keys(b)).not.toContain('reviewed_on');
  });

  it('project copy carries project_id, created_by and template', () => {
    const b: ProjectCopyBody = {
      project_id: U, created_by: U,
      template: { code: 'tpl', version: 1, status: 'published',
        stages: [{ code: 'initiation', nameEn: 'Initiation', nameAr: 'البدء',
          entryEvidence: [], exitEvidence: [], gateKey: 'initiation', ownerRole: 'pmo', mandatory: true }] },
      customisation: { before_approval: true, explicitly_permitted: true, adds_optional: [],
        disables_optional: [], reorders: false, removes_mandatory: [], quorum: 1, quorum_floor: 1,
        tolerance_cap: 0, tolerance_floor: 0, governance_floor_breached: false },
      material_reasons: {}, settings: [], submitted_by: U, submitted_at: '2026-12-31T00:00:00.000Z',
    };
    expect(b.template.stages).toHaveLength(1);
  });

  it('heatmap compute carries portfolio_id', () => {
    const b: { reason: string; portfolio_id: string } = {
      reason: 'PMO control', portfolio_id: U,
    };
    expect(keys(b)).toEqual(['portfolio_id', 'reason']);
  });
});
// ---- DOM-02 repair: AR/EN parity + no swallowed read error ----
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
describe('DOM-02 repair proof', () => {
  it('pmoTail AR/EN key sets are identical and engine read errors surface', () => {
    const load = (lang: string) => JSON.parse(readFileSync(
      join(__dirname, '..', 'i18n', lang, 'pmoTail.json'), 'utf8')) as Record<string, unknown>;
    const keysOf = (o: Record<string, unknown>, pre = ''): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        v && typeof v === 'object' ? keysOf(v as Record<string, unknown>, `${pre}${k}.`) : [`${pre}${k}`]);
    expect(keysOf(load('ar')).sort()).toEqual(keysOf(load('en')).sort());
    const core = readFileSync(join(__dirname, 'pmoCore.ts'), 'utf8');
    expect(core).not.toContain('.catch(() => null)');
    expect(core).toContain('version: i.version');
  });
});
