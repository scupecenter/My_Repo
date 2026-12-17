/**
 * PLC relations/triggers/full-automation rules (carrier #3916):
 * PLC-074..078, PLC-081, PLC-084, PLC-085, PLC-087..100, PLC-102..105.
 * Pure: no database, no writes. One root event, no duplicates; AI is
 * proposal/Diff/draft only; no external write in the first release;
 * silence/expiry is never approval; approval never activates.
 */
import { describe, expect, it } from 'vitest';
import {
  PLC_RELATIONS_AUTOMATION_ITEMS,
  plcAiContextGuard,
  plcAiTriggerGuard,
  plcAnomalyDetectionPlan,
  plcApprovalRoutingPlan,
  plcAuditEntry,
  plcAutomationDraftCreation,
  plcAutomationFillProposal,
  plcAutomationGenerationPlan,
  plcAutomationLimits,
  plcCoalesceEvents,
  plcContractAllocation,
  plcDocumentLink,
  plcDraftTriggerPlan,
  plcEmergencyStopPlan,
  plcExternalStagingDecision,
  plcExternalSyncPlan,
  plcFinanceEntry,
  plcFollowUpAutomationPlan,
  plcGateReadinessPlan,
  plcHighRiskApprovalRequest,
  plcMapSnapshot,
  plcMilestoneTaskTriggerPlan,
  plcMobileSyncDecision,
  plcNotificationKey,
  plcQcGateBlock,
  plcReportAccess,
  plcReschedulePlan,
  plcResourceAssignment,
  plcRiskToIssue,
  plcRuleActivationPlan,
  plcSearchVisibility,
  plcSubmitDecisionTriggerPlan,
  plcSyncTriggerPlan,
  plcToleranceTriggerState,
  plcVersionGuard,
  plcVersionRevocationPlan,
  plcWorkflowVersionGuard,
  validatePlcRelationLink,
  validatePlcRuleGraph,
  validatePlcSequenceGraph,
} from '../src/pmo-path/plc-relations-automation';

describe('plc relations/automation registry', () => {
  it('covers exactly the 26 assigned items', () => {
    expect(Object.keys(PLC_RELATIONS_AUTOMATION_ITEMS)).toHaveLength(26);
    expect(PLC_RELATIONS_AUTOMATION_ITEMS['PLC-074']).toContain('plcNotificationKey');
    expect(PLC_RELATIONS_AUTOMATION_ITEMS['PLC-105']).toContain('plcEmergencyStopPlan');
  });
});

describe('plc relations', () => {
  it('PLC-074 report/search/notification/audit stay separate and deduped', () => {
    const a = plcReportAccess({ canViewDefinition: true, canGenerate: false, canViewResult: true, canExport: false });
    expect(a.canGenerate).toBe(false);
    expect(a.definitionIsNotResult).toBe(true);
    const s = plcSearchVisibility([
      { id: '1', authorized: true, tombstoned: false },
      { id: '2', authorized: false, tombstoned: false },
      { id: '3', authorized: true, tombstoned: true },
    ]);
    expect(s).toEqual({ visible: ['1'], count: 1 });
    const k = { recipientId: 'u1', rootEventId: 'e1', channel: 'in_app', templateCode: 'gate' };
    expect(plcNotificationKey(k)).toBe(plcNotificationKey(k));
    expect(plcNotificationKey({ ...k, channel: 'email' })).not.toBe(plcNotificationKey(k));
    expect(() => plcAuditEntry({ entityId: 'x', before: 1, after: 2, reason: 'r', correlationId: 'c', operation: 'delete' }))
      .toThrow(/append-only/);
    expect(() => validatePlcRelationLink({
      fromProjectId: 'p1', toProjectId: 'p2', fromAuthorized: true, toAuthorized: true, relationType: 'links',
    })).toThrow(/cross-project/);
  });

  it('PLC-075 AI proposal-only, mobile conflict human, external staging only', () => {
    expect(plcAiContextGuard({ requesterAuthorized: true, claims: [{ text: 'late', sourceRef: 'task:1' }] }).mode)
      .toBe('proposal_only');
    expect(() => plcAiContextGuard({ requesterAuthorized: true, claims: [{ text: 'late' }] })).toThrow(/source/);
    expect(plcMobileSyncDecision({ deviceId: 'd', userId: 'u', baseVersion: 1, currentVersion: 2 }).decision)
      .toBe('conflict_human_decision');
    expect(plcExternalStagingDecision({ sourceKey: 'ext', signatureValid: true, targetApproved: true }).decision)
      .toBe('propose_diff_only');
    expect(() => plcExternalStagingDecision({ sourceKey: 'ext', signatureValid: true, targetApproved: false, writeBack: true }))
      .toThrow(/no external write/);
  });

  it('PLC-076 sequence acyclic, baseline frozen, decision corrected later only', () => {
    expect(validatePlcSequenceGraph({ edges: [{ from: 'a', to: 'b' }] }).endpointsPreservedOnRelationDelete).toBe(true);
    expect(() => validatePlcSequenceGraph({ edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }] })).toThrow(/cycle/);
    expect(() => validatePlcSequenceGraph({ edges: [], baselineFrozen: true, editBaseline: true })).toThrow(/frozen/);
    expect(() => plcWorkflowVersionGuard({ activeVersionsForPurpose: 2 })).toThrow(/one active/);
    expect(() => plcWorkflowVersionGuard({ activeVersionsForPurpose: 1, rewriteDecision: true })).toThrow(/later decision/);
  });

  it('PLC-077 document/contract/finance guards', () => {
    expect(plcDocumentLink({ currentVersions: 1, pinnedVersion: 3 }).pinnedVersion).toBe(3);
    expect(() => plcDocumentLink({ currentVersions: 2, pinnedVersion: 3 })).toThrow(/one current/);
    expect(() => plcDocumentLink({ currentVersions: 1, pinnedVersion: 3, legalHold: true, delete: true })).toThrow(/legal hold/);
    expect(plcContractAllocation({ contractValue: 100, allocations: [40, 30] }).remaining).toBe(30);
    expect(() => plcContractAllocation({ contractValue: 100, allocations: [101] })).toThrow(/exceed/);
    expect(() => plcContractAllocation({ contractValue: 100, allocations: [], closed: true, newCommitment: true })).toThrow(/closed/);
    expect(() => plcFinanceEntry({ budget: 10, actual: 11 })).toThrow(/budget/);
    expect(() => plcFinanceEntry({ budget: 10, actual: 5, posted: true, delete: true })).toThrow(/reversed/);
  });

  it('PLC-078 resource/risk/QC/map/version guards', () => {
    expect(plcResourceAssignment({ capacityHours: 8, assignedHours: 8, skillMatch: true, calendarAvailable: true }).historyPreserved).toBe(true);
    expect(() => plcResourceAssignment({ capacityHours: 8, assignedHours: 9, skillMatch: true, calendarAvailable: true })).toThrow(/capacity/);
    expect(plcRiskToIssue({ riskId: 'r1', realized: true }).decision).toBe('create_linked_issue');
    expect(() => plcRiskToIssue({ riskId: 'r1', realized: true, close: true })).toThrow(/verification/);
    expect(plcQcGateBlock({ openCriticalNcr: true }).gateBlocked).toBe(true);
    expect(plcMapSnapshot({ authorized: true, sensitive: true }).decision).toBe('restricted');
    expect(() => plcVersionGuard({ expectedRowVersion: 1, currentRowVersion: 2 })).toThrow(/version conflict/);
  });
});

describe('plc triggers', () => {
  it('PLC-081 rule graph acyclic, depth bounded, critical stays immediate', () => {
    expect(validatePlcRuleGraph({
      rules: [{ ruleId: 'a', emitsEvent: 'e1', listensTo: 'e0' }, { ruleId: 'b', emitsEvent: 'e2', listensTo: 'e1' }],
      causationDepth: 2, maxDepth: 5,
    }).ok).toBe(true);
    expect(() => validatePlcRuleGraph({
      rules: [{ ruleId: 'a', emitsEvent: 'e1', listensTo: 'e1' }], causationDepth: 1, maxDepth: 5,
    })).toThrow(/self-retrigger/);
    expect(() => validatePlcRuleGraph({ rules: [], causationDepth: 9, maxDepth: 5 })).toThrow(/depth/);
    const c = plcCoalesceEvents([
      { id: '1', critical: true, groupKey: 'g' },
      { id: '2', critical: false, groupKey: 'g' },
      { id: '3', critical: false, groupKey: 'g' },
    ]);
    expect(c.immediate.map((e) => e.id)).toEqual(['1']);
    expect(c.groups.g).toHaveLength(2);
  });

  it('PLC-084 draft trigger: children, coalesced autosave, no silent submit', () => {
    const p = plcDraftTriggerPlan({ templateStageCodes: ['intake', 'planning'], gaps: ['owner'] });
    expect(p.externalNotification).toBe(false);
    expect(p.submitted).toBe(false);
    expect(p.gaps).toEqual(['owner']);
    expect(() => plcDraftTriggerPlan({ templateStageCodes: ['intake'], gaps: [], submit: true })).toThrow(/silently/);
  });

  it('PLC-085 submit/decision trigger: freeze, one decision, approval not activation', () => {
    expect(plcSubmitDecisionTriggerPlan({ action: 'submit' }).freezeSnapshot).toBe(true);
    const rej = plcSubmitDecisionTriggerPlan({ action: 'reject', rejectReason: 'incomplete' });
    expect(rej.cancelReservationsAndTempTasks).toBe(true);
    expect(plcSubmitDecisionTriggerPlan({ action: 'approve' }).activates).toBe(false);
    expect(() => plcSubmitDecisionTriggerPlan({ action: 'approve', decisionAlreadyRecorded: true })).toThrow(/one decision/);
    expect(() => plcSubmitDecisionTriggerPlan({ action: 'reject' })).toThrow(/reason/);
  });

  it('PLC-087 milestone/task trigger applies once per root event', () => {
    const p = plcMilestoneTaskTriggerPlan({ rootEventId: 'e1', verified: true });
    expect(p.openNext).toBe(true);
    expect(p.recomputeCriticalPath).toBe(true);
    expect(() => plcMilestoneTaskTriggerPlan({ rootEventId: 'e1', verified: true, alreadyProcessedRootEventIds: ['e1'] }))
      .toThrow(/duplicate root event/);
    expect(plcMilestoneTaskTriggerPlan({ rootEventId: 'e2', verified: false, stalled: true }).blocked).toBe(true);
  });

  it('PLC-088 tolerance hysteresis: entry once, then escalation only', () => {
    const base = { entityId: 't1', cause: 'delay', enterAt: 10, exitAt: 8 };
    expect(plcToleranceTriggerState({ ...base, value: 11, currentlyInBreach: false }).notify).toBe('entry');
    expect(plcToleranceTriggerState({ ...base, value: 12, currentlyInBreach: true }).notify).toBe('escalation_only');
    expect(plcToleranceTriggerState({ ...base, value: 9, currentlyInBreach: true }).state).toBe('in_breach');
    expect(plcToleranceTriggerState({ ...base, value: 7, currentlyInBreach: true }).state).toBe('clear');
    expect(plcToleranceTriggerState({ ...base, value: 5, currentlyInBreach: false, forecastBreach: true }).notify).toBe('entry');
  });

  it('PLC-089 revocation invalidates and blocks the revoked approver', () => {
    const p = plcVersionRevocationPlan({ currentVersions: 1, revokedApproverId: 'u1', approverId: 'u1' });
    expect(p.approvalAllowed).toBe(false);
    expect(p.invalidate).toContain('mobile_bundles');
    expect(() => plcVersionRevocationPlan({ currentVersions: 2 })).toThrow(/one current/);
  });

  it('PLC-090 sync trigger replay-safe, NCR blocks, no external write', () => {
    expect(plcSyncTriggerPlan({ operationId: 'op1', escalationLevel: 1, escalationPeriodHours: 24 }).decision).toBe('apply_once');
    expect(plcSyncTriggerPlan({ operationId: 'op1', seenOperationIds: ['op1'], escalationLevel: 1, escalationPeriodHours: 24 }).decision)
      .toBe('duplicate_noop');
    expect(plcSyncTriggerPlan({ operationId: 'op2', openCriticalNcr: true, escalationLevel: 2, escalationPeriodHours: 12 }).gateBlocked).toBe(true);
    expect(() => plcSyncTriggerPlan({ operationId: 'op3', externalWrite: true, escalationLevel: 0, escalationPeriodHours: 1 }))
      .toThrow(/no external write/);
  });

  it('PLC-091 AI trigger two keys, internal draft only', () => {
    expect(plcAiTriggerGuard({ proposalKey: 'p1' }).decision).toBe('proposal_only');
    expect(plcAiTriggerGuard({
      proposalKey: 'p1', actionKey: 'a1', authorizedAck: true, permissionOk: true, versionOk: true,
    }).decision).toBe('apply_internal_draft');
    expect(() => plcAiTriggerGuard({ proposalKey: 'p1', actionKey: 'p1', authorizedAck: true, permissionOk: true, versionOk: true }))
      .toThrow(/two separate keys/);
    expect(() => plcAiTriggerGuard({ proposalKey: 'p1', external: true })).toThrow(/externally/);
    expect(() => plcAiTriggerGuard({ proposalKey: 'p1', autoApprove: true })).toThrow(/never approves/);
  });
});

describe('plc full automation', () => {
  it('PLC-092 draft creation deduped, similar proposes link, never activates', () => {
    expect(plcAutomationDraftCreation({ source: 'template', idempotencyKey: 'k1' }).decision).toBe('create_draft');
    expect(plcAutomationDraftCreation({ source: 'template', idempotencyKey: 'k1', seenIdempotencyKeys: ['k1'] }).decision)
      .toBe('duplicate_noop');
    const sim = plcAutomationDraftCreation({ source: 'approved_request', idempotencyKey: 'k2', similarExistingId: 'p9' });
    expect(sim.decision).toBe('propose_link');
    expect(sim.merges).toBe(false);
    expect(() => plcAutomationDraftCreation({ source: 'template', idempotencyKey: 'k3', activate: true })).toThrow(/never activates/);
  });

  it('PLC-093 fill proposals unofficial until authorized human accepts', () => {
    const input = {
      fields: [{ field: 'owner', value: 'u1', source: 'request:1', confidence: 0.9 }],
      contradictions: [], sourceConflicts: [], gaps: [],
    };
    expect(plcAutomationFillProposal(input).official).toBe(false);
    expect(plcAutomationFillProposal({ ...input, humanAcceptedBy: 'u2', humanAuthorized: true }).official).toBe(true);
    expect(plcAutomationFillProposal({ ...input, gaps: ['budget'] }).ready).toBe(false);
  });

  it('PLC-094 generation drafts with impact preview before impactful save', () => {
    expect(plcAutomationGenerationPlan({ kinds: ['stage', 'gate', 'wbs', 'task'] }).draftOnly).toBe(true);
    expect(() => plcAutomationGenerationPlan({ kinds: ['stage'], impactfulSave: true })).toThrow(/impact preview/);
    expect(() => plcAutomationGenerationPlan({ kinds: ['nope'] })).toThrow(/unknown generated kind/);
  });

  it('PLC-095 approval routing: quorum, frozen version, approval not activation', () => {
    const p = plcApprovalRoutingPlan({ quorum: 2, approverIds: ['a', 'b', 'c'], versionFrozen: true, action: 'route' });
    expect(p.approvalActivates).toBe(false);
    expect(() => plcApprovalRoutingPlan({ quorum: 2, approverIds: ['a'], versionFrozen: true, action: 'route' })).toThrow(/quorum/);
    expect(() => plcApprovalRoutingPlan({ quorum: 1, approverIds: ['a'], versionFrozen: true, action: 'reject' })).toThrow(/reason/);
    expect(() => plcApprovalRoutingPlan({ quorum: 1, approverIds: ['a'], versionFrozen: true, action: 'activate' })).toThrow(/own decision/);
  });

  it('PLC-096 gate readiness from valid evidence, conditional needs exception', () => {
    expect(plcGateReadinessPlan({ validEvidence: 3, requiredEvidence: 3, decisionRecorded: false }).transition).toBe('proposed');
    expect(plcGateReadinessPlan({ validEvidence: 1, requiredEvidence: 3, decisionRecorded: false }).transition).toBe('blocked');
    expect(plcGateReadinessPlan({
      validEvidence: 3, requiredEvidence: 3, decisionRecorded: true, lowRiskStepBySetting: true,
    }).transition).toBe('low_risk_step');
    expect(() => plcGateReadinessPlan({ validEvidence: 3, requiredEvidence: 3, decisionRecorded: true, conditionalPass: true }))
      .toThrow(/exception/);
  });

  it('PLC-097 follow-ups owned, SLA-bound, deduplicated', () => {
    const p = plcFollowUpAutomationPlan({ trigger: 'gate', rootEventId: 'e1', ownerId: 'u1', slaHours: 48 });
    expect(p.creates).toContain('notification');
    expect(plcFollowUpAutomationPlan({
      trigger: 'gate', rootEventId: 'e1', ownerId: 'u1', slaHours: 48, seenRootEventIds: ['e1'],
    }).decision).toBe('duplicate_noop');
  });

  it('PLC-098 anomaly drafts remediation, baseline untouched', () => {
    const p = plcAnomalyDetectionPlan({ signals: ['delay', 'cost', 'delay'] });
    expect(p.detected).toEqual(['delay', 'cost']);
    expect(p.baselineChanged).toBe(false);
    expect(() => plcAnomalyDetectionPlan({ signals: [], changeBaseline: true })).toThrow(/baseline/);
  });

  it('PLC-099 reschedule scenarios, hard constraint stops and escalates', () => {
    const scenarios = [
      { id: 's1', criticalPathDeltaDays: -2, capacityOk: true, skillOk: true },
      { id: 's2', criticalPathDeltaDays: -5, capacityOk: true, skillOk: true, hardConstraintHit: true },
    ];
    expect(plcReschedulePlan({ scenarios }).decision).toBe('scenarios_only');
    expect(plcReschedulePlan({ scenarios, executeScenarioId: 's2', permissionOk: true, rollbackReady: true }).decision)
      .toBe('stop_and_escalate');
    expect(plcReschedulePlan({ scenarios, executeScenarioId: 's1', permissionOk: true, rollbackReady: true }).decision)
      .toBe('execute_low_risk');
    expect(() => plcReschedulePlan({ scenarios, executeScenarioId: 's1' })).toThrow(/permission/);
  });

  it('PLC-100 external sync signed, bounded, human conflict, no impactful write', () => {
    expect(plcExternalSyncPlan({ signed: true, idempotencyKey: 'k', attempt: 1, maxAttempts: 3 }).decision).toBe('sync');
    expect(plcExternalSyncPlan({ signed: false, idempotencyKey: 'k', attempt: 1, maxAttempts: 3 }).decision).toBe('reject_unsigned');
    expect(plcExternalSyncPlan({ signed: true, idempotencyKey: 'k', attempt: 1, maxAttempts: 3, conflict: true }).decision)
      .toBe('human_conflict');
    expect(plcExternalSyncPlan({ signed: true, idempotencyKey: 'k', attempt: 1, maxAttempts: 3, outage: true }).decision)
      .toBe('pause_affected_rule_only');
    expect(() => plcExternalSyncPlan({ signed: true, idempotencyKey: 'k', attempt: 4, maxAttempts: 3 })).toThrow(/bounded retry/);
    expect(() => plcExternalSyncPlan({ signed: true, idempotencyKey: 'k', attempt: 1, maxAttempts: 3, impactfulWrite: true }))
      .toThrow(/first release/);
  });

  it('PLC-102 rule approval separated from staged activation, error limit stops', () => {
    expect(plcRuleActivationPlan({ creatorId: 'a', approverId: 'b', stage: 'pilot', errorRate: 0.01, errorLimit: 0.05 }).decision)
      .toBe('approved_not_active');
    expect(plcRuleActivationPlan({
      creatorId: 'a', approverId: 'b', stage: 'limited', errorRate: 0.01, errorLimit: 0.05, activate: true,
    }).decision).toBe('activate_stage');
    expect(plcRuleActivationPlan({ creatorId: 'a', approverId: 'b', stage: 'full', errorRate: 0.2, errorLimit: 0.05, activate: true }).decision)
      .toBe('stop_expansion');
    expect(() => plcRuleActivationPlan({ creatorId: 'a', approverId: 'a', stage: 'pilot', errorRate: 0, errorLimit: 0.05 }))
      .toThrow(/creator cannot approve/);
  });

  it('PLC-103 high-risk action waits; expiry is not approval', () => {
    const base = {
      summary: 's', impact: 'i', alternatives: ['manual'],
      deadlineIso: '2026-12-15T00:00:00Z',
    };
    expect(plcHighRiskApprovalRequest({ ...base, nowIso: '2026-12-14T00:00:00Z' }).decision).toBe('awaiting_approval');
    const expired = plcHighRiskApprovalRequest({ ...base, nowIso: '2026-12-16T00:00:00Z' });
    expect(expired.decision).toBe('expired_not_approved');
    expect(expired.executesOnExpiry).toBe(false);
  });

  it('PLC-104 limits per project/user/rule, anomaly suspends and notifies', () => {
    const base = { projectId: 'p', userId: 'u', ruleId: 'r', usedInWindow: 1, limitInWindow: 10, costUsed: 1, costLimit: 10 };
    expect(plcAutomationLimits(base).decision).toBe('allow');
    expect(plcAutomationLimits({ ...base, usedInWindow: 10 }).decision).toBe('rate_limited');
    expect(plcAutomationLimits({ ...base, costUsed: 10 }).decision).toBe('cost_limited');
    expect(plcAutomationLimits({ ...base, anomaly: true }).decision).toBe('suspend_and_notify_owner');
  });

  it('PLC-105 emergency stop scoped, audited, saga recovery, periodic review', () => {
    const p = plcEmergencyStopPlan({ scope: 'project', scopeId: 'p1', partialFailure: true, reason: 'runaway' });
    expect(p.audit).toBe('full');
    expect(p.recovery).toEqual(['rollback', 'compensation', 'saga']);
    expect(p.periodicReview).toContain('value');
    expect(() => plcEmergencyStopPlan({ scope: 'rule', reason: 'x' })).toThrow(/scope id/);
  });
});
