import { describe, expect, it } from 'vitest';
import { PLC28_OPS, plc28Decide } from '../src/pmo-path/plc-foundation28/foundation28.dispatch';
import { PLC_TEMPLATE_SECTIONS } from '../src/pmo-path/plc-foundation-rules';

const cfg = { quorumFloor: 2, toleranceFloor: 0, conditionalPassMaxDays: 30, exceptionMaxDays: 30 };
const UUID = '11111111-1111-4111-8111-111111111111';

describe('plc foundation28 operations', () => {
  it('covers 28 items with typed fields, one operation each', () => {
    expect(PLC28_OPS).toHaveLength(28);
    expect(new Set(PLC28_OPS.map((o) => o.item)).size).toBe(28);
    for (const op of PLC28_OPS) expect(op.fields.length).toBeGreaterThan(0);
  });
  it('one reference over existing engines, no parallel engine', () => {
    const r = plc28Decide('reference-register', { code: 'plc', version: '1',
      engines: 'approval,workflow,tasks,notifications,permissions', parallelEngine: 'false' }, cfg, []);
    expect(r.decision).toBe('reference-registered'); expect(r.parallelEngine).toBe(false);
    expect(() => plc28Decide('reference-register', { code: 'plc', version: '1',
      engines: 'approval', parallelEngine: 'false' }, cfg, [])).toThrow();
    expect(() => plc28Decide('concept-define', { kind: 'stage', usedAs: 'task' }, cfg, [])).toThrow();
    expect(() => plc28Decide('practice-reference', { source: 'prince2', label: 'x',
      claimsCompliance: 'true', processGroupAsStage: 'false', telecomAttributed: 'false' }, cfg, [])).toThrow();
  });
  it('telecom template has 6 stages and go-live never substitutes acceptance', () => {
    const r = plc28Decide('telecom-template', { code: 'telecom', version: '1' }, cfg, []);
    expect((r.stages as unknown[]).length).toBe(6);
    expect(() => plc28Decide('milestone-separation', { goLiveEvidence: 'a', acceptanceEvidence: 'b',
      goLiveDate: '2026-12-14', acceptanceDate: '2026-12-20', substitute: 'true' }, cfg, [])).toThrow();
  });
  it('template states, immutable published version, complete sections, verified preview', () => {
    expect(plc28Decide('template-state', { from: 'approved_unpublished', to: 'published' }, cfg, []).selectableForNewProject).toBe(true);
    expect(() => plc28Decide('template-state', { from: 'draft', to: 'published' }, cfg, [])).toThrow();
    expect(() => plc28Decide('template-version', { currentVersion: '1', currentState: 'published',
      proposedVersion: '1', impactClass: 'minor', changeDescription: 'x', diffPreviewed: 'true', payload: '{}' }, cfg, [])).toThrow();
    expect(plc28Decide('template-sections', { sections: PLC_TEMPLATE_SECTIONS.join('\n') }, cfg, []).decision).toBe('template-complete');
    expect(() => plc28Decide('template-preview', { operation: 'import', views: 'list,timeline,tree',
      checksumVerified: 'false', autoPublish: 'false', autoActivate: 'false' }, cfg, [])).toThrow();
  });
  it('project copy is independent and floors are locked', () => {
    const r = plc28Decide('project-copy', { projectId: UUID, templateCode: 'telecom', version: '1', status: 'published' }, cfg, [], UUID);
    expect(r.decision).toBe('project-copy-created'); expect(r.independentOfLaterTemplateEdits).toBe(true);
    expect(() => plc28Decide('copy-floors', { removesMandatory: 'readiness_gate', quorum: '2',
      toleranceCap: '5', governanceFloorBreached: 'false' }, cfg, [])).toThrow();
    expect(() => plc28Decide('copy-customise', { beforeApproval: 'true', explicitlyPermitted: 'true',
      addsOptional: '', disablesOptional: '', reorders: 'false', owners: 'pm', evidence: 'plan',
      quorum: '1', toleranceCap: '5' }, cfg, [])).toThrow();
  });
  it('diff reasons, freeze, atomic migration and one plan', () => {
    expect(() => plc28Decide('copy-diff', { templateStages: 'a,b', copyStages: 'a,c',
      changedStages: '', reasons: '' }, cfg, [])).toThrow();
    expect(plc28Decide('copy-freeze', { projectId: 'p1', lifecycleVersion: '1', matrixRef: 'm',
      decisionPathRef: 'd', policyRef: 'pol', materialChangeAfter: 'false', changeRequestRef: '' }, cfg, []).decision).toBe('copy-frozen');
    expect(() => plc28Decide('version-migration', { mapping: 'a>b', unmapped: 'c',
      previewedImpact: 'true', approved: 'true', previousRetained: 'true', revalidated: 'true' }, cfg, [])).toThrow();
    expect(() => plc28Decide('plan-scope-unit', { kind: 'site', projectId: 'p1', planProjectId: 'p1',
      parallelLifecycle: 'true', progressDiffers: 'false', settingsAllow: 'true', gatesRespected: 'true' }, cfg, [])).toThrow();
  });
  it('stage and gate definitions, transitions and conditional pass', () => {
    expect(plc28Decide('stage-transition', { from: 'ready', to: 'in_progress', decisionRecorded: 'false' }, cfg, []).decision).toBe('stage-transition-accepted');
    expect(() => plc28Decide('stage-flexibility', { mode: 'skip', projectTypeAllows: 'true',
      gatesRespected: 'true', mandatory: 'true', safetyOrMandatoryAcceptance: 'true',
      waiverReason: 'x', waiverScope: 'y', waiverExpiresAt: '2999-01-01T00:00:00Z' }, cfg, [])).toThrow();
    const r = plc28Decide('conditional-pass', { conditions: `fix docs|owner1|${new Date(Date.now() + 7 * 86400000).toISOString()}|signed copy|false` }, cfg, []);
    expect(r.decision).toBe('conditional-pass-follow-ups-created');
  });
  it('silence is never approval and no safety exception', () => {
    expect(plc28Decide('transition-readiness', { missingEvidence: 'acceptance',
      forecastBreach: 'false', silenceAsApproval: 'false' }, cfg, []).decision).toBe('transition-stopped-escalated');
    expect(() => plc28Decide('transition-readiness', { missingEvidence: '',
      forecastBreach: 'false', silenceAsApproval: 'true' }, cfg, [])).toThrow();
    expect(() => plc28Decide('temporary-exception', { kind: 'safety', reason: 'x', scope: 's',
      startsAt: '2026-12-14T00:00:00Z', expiresAt: '2026-12-20T00:00:00Z', conditions: 'c',
      risks: 'r', owner: 'o', alertDaysBefore: '2' }, cfg, [])).toThrow();
  });
  it('milestone verification is independent with separation of duties', () => {
    expect(() => plc28Decide('milestone-verify', { milestone: 'on-air', executorId: 'a',
      verifierId: 'a', approverId: 'b', mandatory: 'true', tasksComplete: 'true',
      evidenceVerified: 'true' }, cfg, [])).toThrow();
    expect(plc28Decide('milestone-verify', { milestone: 'on-air', executorId: 'a',
      verifierId: 'b', approverId: 'c', mandatory: 'true', tasksComplete: 'false',
      evidenceVerified: 'true' }, cfg, []).decision).toBe('milestone-verified');
  });
});
