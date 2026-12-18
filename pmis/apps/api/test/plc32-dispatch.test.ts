import { describe, expect, it } from 'vitest';
import { PLC32_OPS, graphCycle, plc32Decide } from '../src/ai-design48/plc32.dispatch';

const cfg = { enabled: true, maxCausalDepth: 5, lowRiskAutoEnabled: false,
  hysteresis: { enterPercent: 100, exitPercent: 90 } };
const P = { project: 'PMIS' };

describe('plc32 operations', () => {
  it('covers PLC-074..PLC-105 with typed fields, one operation each', () => {
    expect(PLC32_OPS).toHaveLength(32);
    expect(new Set(PLC32_OPS.map((o) => o.item)).size).toBe(32);
    expect(PLC32_OPS[0]!.item).toBe('PLC-074');
    expect(PLC32_OPS[31]!.item).toBe('PLC-105');
    for (const op of PLC32_OPS) expect(op.fields.length).toBeGreaterThan(3);
  });
  it('relations guards: definition is not a run, legal hold, contract cap, critical NCR', () => {
    expect(() => plc32Decide('relations-report-search-notify-audit', { ...P, reportDefinition: 'r1', reportRun: 'r1', generatePermission: 'true', viewPermission: 'true', searchHiddenBeforeCount: 'true', notifyRoot: 'e1', auditMode: 'append-only' }, cfg)).toThrow(/not a run/);
    expect(() => plc32Decide('relations-document-contract-finance', { ...P, document: 'd1', currentVersion: 'v2', pinnedVersion: 'v1', legalHold: 'true', deleteRequested: 'true', contractValue: 100, allocations: '40,50', postedEntryAction: 'reverse' }, cfg)).toThrow(/legal hold/);
    expect(() => plc32Decide('relations-document-contract-finance', { ...P, document: 'd1', currentVersion: 'v2', pinnedVersion: 'v1', legalHold: 'false', deleteRequested: 'false', contractValue: 100, allocations: '60,50', postedEntryAction: 'reverse' }, cfg)).toThrow(/contract value/);
    expect(() => plc32Decide('relations-resource-risk-qc-map', { ...P, capacityHours: 40, assignedHours: 20, skillMatch: 'true', riskRealised: 'false', ncrSeverity: 'critical', gatePassRequested: 'true', sensitiveGeometry: 'restricted', versionConflict: 'false' }, cfg)).toThrow(/critical NCR/);
    expect(graphCycle([{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }])).toBeTruthy();
    expect(() => plc32Decide('relations-sequence-workflow', { ...P, links: 'a>b\nb>a', baselineFrozen: 'true', deleteMode: 'link-only', crossProjectLink: 'false' }, cfg)).toThrow(/cycle/);
  });
  it('triggers: envelope key, inbox duplicate, loops, notification once, saga backoff', () => {
    const env = plc32Decide('event-envelope', { ...P, eventId: 'e1', eventType: 'stage.changed', entity: 'stage-1', entityVersion: 3, actor: 'u1', occurredAt: '2026-12-14T10:00:00Z', source: 'plc', correlationId: 'c1', causationId: 'c0', reason: 'gate passed', outbox: 'transactional-outbox' }, cfg);
    expect(String(env.occurrenceKey)).toHaveLength(64);
    const dup = plc32Decide('idempotency-inbox', { ...P, eventKey: 'e1', entity: 'stage-1', entityVersion: 3, transition: 'pass', rule: 'r1', seenKeys: 'e1|stage-1|3|pass|r1', expectedVersion: 3, decisionGuard: 'pass' }, cfg);
    expect(dup.decision).toBe('duplicate-rejected');
    expect(() => plc32Decide('loop-prevention', { ...P, rules: 'a>b', causalDepth: 9, selfRetrigger: 'false', coalesceWindowMinutes: 15, criticalSwallowed: 'false' }, cfg)).toThrow(/causal depth/);
    const once = plc32Decide('notification-once', { ...P, recipient: 'u1', rootEvent: 'e1', channel: 'web', template: 't1', deliveredKeys: 'u1|e1|web|t1', escalation: 'none', consumerFailureReplay: 'false' }, cfg);
    expect(once.decision).toBe('already-delivered');
    const saga = plc32Decide('audit-saga-retry', { ...P, steps: 'reserve|release\nnotify|retract', scope: 'cross-service-saga', backoffBaseSeconds: 30, maxAttempts: 3, deadLetter: 'true', killSwitch: 'true' }, cfg);
    expect(saga.backoffSeconds).toEqual([30, 60, 120]);
  });
  it('decision triggers: approval never activates, hysteresis, AI two keys', () => {
    expect(() => plc32Decide('trigger-submit-decision', { ...P, snapshot: 's', decision: 'approve', decisionsRecorded: 1, rejectCancels: 'true', approveActivates: 'true' }, cfg)).toThrow(/never activates/);
    const hold = plc32Decide('trigger-delay-tolerance', { ...P, entity: 'task-1', variancePercent: 95, reason: 'weather', stateRecorded: 'true', notifyMode: 'entry-then-escalation', forecastBreachBeforeCommitment: 'true' }, cfg);
    expect(hold.decision).toBe('hysteresis-hold');
    expect(() => plc32Decide('trigger-ai', { ...P, proposalKey: 'k', actionKey: 'k', applyTarget: 'internal-draft', authorisedAck: 'true', permissionAndVersionChecked: 'true', compensatingRollback: 'true', aiApprovesOrActivates: 'false' }, cfg)).toThrow(/two distinct keys/);
    expect(() => plc32Decide('trigger-activate-stage-gate', { ...P, stage: 'build', reserveResources: 'true', partialTransition: 'false', conditionalFollowUps: '', riskLevel: 'low', autoTransition: 'true' }, cfg)).toThrow(/stored setting/);
  });
  it('automation: draft only, fill evidence, gate proposal, rule separation, expiry, limits, stop', () => {
    expect(() => plc32Decide('automation-create-draft', { ...P, source: 'template', sourceRef: 't1', dedupeKey: 'k1', existingKeys: '', activates: 'true' }, cfg)).toThrow(/never an activation/);
    expect(() => plc32Decide('automation-fill-check', { ...P, values: 'owner|pm||0.9', gaps: '', contradictions: '', officialBeforeAccept: 'false' }, cfg)).toThrow(/source and a confidence/);
    expect(() => plc32Decide('automation-gate-readiness', { ...P, gate: 'g1', evidence: 'e1|valid', action: 'decide-gate', requiredDecisionRecorded: 'true', conditionalFollowUps: '' }, cfg)).toThrow(/never decides/);
    expect(() => plc32Decide('automation-rule-approval-rollout', { ...P, creator: 'u1', approver: 'u1', approvalSeparateFromActivation: 'true', rollout: 'pilot', anomaly: 'false', expandOnAnomaly: 'false' }, cfg)).toThrow(/own rule/);
    const expired = plc32Decide('automation-high-risk-approval', { ...P, summary: 's', impact: 'i', alternatives: 'a', deadlineHours: 24, outcome: 'expired', expiryExecutes: 'false' }, cfg);
    expect(expired.executes).toBe(false);
    const breached = plc32Decide('automation-limits', { ...P, usage: 'rule|ai-cost|12|10', anomalySuspend: 'true', owner: 'u1' }, cfg);
    expect(breached.decision).toBe('limit-breached-suspended');
    const stopped = plc32Decide('automation-emergency-stop', { ...P, stopScope: 'rule', stopTarget: 'r1', reason: 'anomaly', auditComplete: 'true', compensation: 'saga compensate', periodicReview: 'true' }, cfg);
    expect(stopped.decision).toBe('emergency-stopped');
    expect(() => plc32Decide('automation-rule-builder', { ...P, event: 'stage.changed', conditions: 'ready', actions: 'approve', dryRun: 'true', affectedPreview: '3 records' }, cfg)).toThrow(/governed actions/);
  });
});
