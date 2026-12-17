/** Requirement trace / charter / handover-closure (carrier #3916). Pure. */
import { describe, expect, it } from 'vitest';
import {
  assessPlcHandoverClosure,
  assessPlcRequirementTrace,
  buildPlcGeneratedCharter,
  planPlcRequirementVersionChange,
  plcTraceCatalogue,
  plcTraceSettingsFromStored,
  type PlcRequirementTrace,
} from '../src/pmo-path/plc-requirement-trace';

const trace: PlcRequirementTrace = {
  projectId: 'p1', requirementId: 'r1', requirementCode: 'REQ-001', version: 1,
  approved: true, approvalDecisionId: 'dec-approve-1',
  stageCode: 'execution_integration', gateKey: 'integration_gate',
  wbsPackageCode: 'WBS-1.2', taskIds: ['task-1'],
  evidence: [{ id: 'ev-test-1', kind: 'test', requirementVersion: 1, pinnedVersion: 3, status: 'verified' }],
  acceptanceDecision: { id: 'dec-accept-1', requirementVersion: 1, verdict: 'accepted', deciderId: 'u2', decidedAt: '2026-12-14T10:00:00Z' },
  configurationBaseline: { template: 2, settings: 5, baseline: 1 },
};

describe('plc requirement traceability (topic 1)', () => {
  it('complete chain: approved requirement -> stage/gate -> WBS/task -> evidence -> acceptance', () => {
    const r = assessPlcRequirementTrace(trace);
    expect(r.complete).toBe(true);
    expect(r.countingEvidenceIds).toEqual(['ev-test-1']);
    expect(r.acceptanceCounts).toBe(true);
    expect(r.configurationBaseline).toEqual({ template: 2, settings: 5, baseline: 1 });
  });
  it('names every missing link instead of hiding it', () => {
    const r = assessPlcRequirementTrace({ ...trace, approved: false, approvalDecisionId: undefined,
      stageCode: undefined, wbsPackageCode: undefined, taskIds: [], evidence: [], acceptanceDecision: null });
    expect(r.complete).toBe(false);
    expect(r.gaps.length).toBeGreaterThanOrEqual(5);
  });
  it('version change preserves prior decision, flags evidence for re-review, counts nothing old', () => {
    const r = planPlcRequirementVersionChange({ previous: trace, newVersion: 2,
      changeRequestId: 'chg-1', changeApproved: true });
    expect(r.complete).toBe(false);
    expect(r.countingEvidenceIds).toEqual([]);
    expect(r.evidenceNeedingReReviewIds).toEqual(['ev-test-1']);
    expect(r.acceptanceCounts).toBe(false);
    expect(r.preservedPriorDecision?.id).toBe('dec-accept-1');
    expect(r.newAcceptanceRequired).toBe(true);
    expect(r.gaps.join(' ')).toMatch(/re-review/);
    expect(() => planPlcRequirementVersionChange({ previous: trace, newVersion: 2,
      changeRequestId: 'chg-1', changeApproved: false })).toThrow(/approved change/);
    expect(() => planPlcRequirementVersionChange({ previous: trace, newVersion: 3,
      changeRequestId: 'chg-1', changeApproved: true })).toThrow(/must be 2/);
  });
  it('locked settings cannot be relaxed by a stored layer', () => {
    const s = plcTraceSettingsFromStored({ oldVersionEvidenceCountsForNewVersion: true,
      goLiveSubstitutesTechnicalAcceptance: true, evidenceReReviewDays: 7 });
    expect(s.oldVersionEvidenceCountsForNewVersion).toBe(false);
    expect(s.goLiveSubstitutesTechnicalAcceptance).toBe(false);
    expect(s.evidenceReReviewDays).toBe(7);
  });
});

describe('plc generated charter (topic 4) and handover/closure (topic 3)', () => {
  it('charter is a generated view over the frozen pack, never edited in place', () => {
    const c = buildPlcGeneratedCharter({ projectId: 'p1', projectCode: 'PMIS-1', title: 'Rollout',
      ownerId: 'u1', scopeIn: ['sites'], stageCode: 'initiation_planning', lifecycleVersion: 2,
      decisionPackFingerprint: 'fp-1', feasibilityVerdict: 'continue',
      feasibilityJustification: 'updated demand and funding', requirementCodes: ['REQ-001'] });
    expect(c.issuable).toBe(true); expect(c.editableInPlace).toBe(false);
    const bad = buildPlcGeneratedCharter({ projectId: 'p1', projectCode: 'PMIS-1', title: 'Rollout',
      stageCode: 'initiation_planning', lifecycleVersion: 2, decisionPackFingerprint: 'fp-1' });
    expect(bad.issuable).toBe(false);
    expect((bad.gaps as string[]).join(' ')).toMatch(/PLC-073/);
  });
  it('requirement -> acceptance -> handover -> closure, go-live never substitutes acceptance', () => {
    const base = { projectId: 'p1', traces: [trace],
      operationalGoLive: { evidenceId: 'ev-live', date: '2026-12-20', operationsOwnerId: 'ops-1' },
      benefitsFollowUp: { ownerId: 'u3', reviewDate: '2027-03-01' } };
    const noAcceptance = assessPlcHandoverClosure(base);
    expect(noAcceptance.readyForHandover).toBe(true);
    expect(noAcceptance.readyForClosure).toBe(false);
    expect((noAcceptance.blockers as string[]).join(' ')).toMatch(/never substitutes/);
    const ready = assessPlcHandoverClosure({ ...base,
      technicalAcceptance: { evidenceId: 'ev-acc', date: '2026-12-22', decisionId: 'dec-acc' } });
    expect(ready.readyForClosure).toBe(true);
    const conditioned = assessPlcHandoverClosure({ ...base,
      technicalAcceptance: { evidenceId: 'ev-acc', date: '2026-12-22', decisionId: 'dec-acc' },
      openConditions: [{ id: 'cond-1', ownerId: 'u4', dueAt: '2027-01-01' }] });
    expect(conditioned.readyForClosure).toBe(false);
    expect(() => assessPlcHandoverClosure({ ...base,
      liveExceptions: [{ id: 'ex-1', kind: 'safety', expiresAt: '2027-01-01' }] })).toThrow(/PLC-025/);
  });
  it('catalogue records tailoring, templates and the deleted configuration candidate', () => {
    const c = plcTraceCatalogue();
    expect(c.configurationManagement).toMatch(/candidate deleted/);
    expect(c.tailoring).toMatch(/PLC-007\/010-015/);
    expect(c.officialTemplates).toMatch(/PLC context only/);
  });
});
