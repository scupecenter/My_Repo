/** PLC trigger/automation wiring (carrier #3916). Pure: no database, no writes. */
import { describe, expect, it } from 'vitest';
import {
  PLC_AUTOMATION_ITEMS,
  plcAutomationCatalogue,
  plcAutomationEventPreview,
  plcAutomationPlan,
  plcAutomationTriggerPlan,
} from '../src/pmo-path/plc-automation-wiring';

const projectId = '11111111-1111-4111-8111-111111111111';
const decisionId = '22222222-2222-4222-8222-222222222222';
const actorId = '33333333-3333-4333-8333-333333333333';
const recipientId = '44444444-4444-4444-8444-444444444444';

function transition(overrides: Record<string, unknown> = {}) {
  return {
    projectId,
    lifecycleVersion: 3,
    decisionId,
    fromStage: 'design_readiness',
    toStage: 'build',
    actorId,
    reason: 'readiness evidence accepted',
    occurredAt: '2026-12-14T10:00:00Z',
    recipientIds: [recipientId, recipientId],
    ...overrides,
  };
}

describe('plc automation wiring: catalogue and event (PLC-079..086, PLC-101)', () => {
  it('catalogue covers PLC-079..PLC-105 with no parallel engine', () => {
    const c = plcAutomationCatalogue();
    expect(c.items).toEqual([...PLC_AUTOMATION_ITEMS]);
    expect(c.items).toHaveLength(27);
    expect(c.items[0]).toBe('PLC-079');
    expect(c.items[26]).toBe('PLC-105');
    expect(Object.keys(c.itemRules)).toHaveLength(27);
    expect(c.guards.parallelEngine).toBe(false);
    expect(c.guards.secondDecisionCalculator).toBe(false);
    expect(c.event.refusedKinds).toContain('gate_approval');
  });

  it('event preview: deterministic key, duplicate is a no-op, one notification per recipient', () => {
    const flows = [{
      code: 'notify_stage',
      enabled: true,
      trigger: { kind: 'engine_event', source: 'pmo', event: 'plc_stage_transitioned' },
      actions: [{ type: 'notify' }],
    }];
    const first = plcAutomationEventPreview({ transition: transition(), flows });
    expect(first.idempotency.decision).toBe('apply_once');
    expect(first.simulation.dryRun).toBe(true);
    expect(first.simulation.notificationRecipients).toEqual([recipientId]);
    expect(first.writes).toBe(false);
    const again = plcAutomationEventPreview({
      transition: transition(),
      flows,
      seenOccurrenceKeys: [first.idempotency.occurrenceKey],
    });
    expect(again.idempotency.decision).toBe('duplicate_noop');
    expect(again.idempotency.occurrenceKey).toBe(first.idempotency.occurrenceKey);
  });

  it('refused kinds and same-stage transitions never ride the low-risk event', () => {
    expect(() => plcAutomationEventPreview({ transition: transition({ kind: 'activation' }) }))
      .toThrow(/refused/);
    expect(() => plcAutomationEventPreview({ transition: transition({ toStage: 'design_readiness' }) }))
      .toThrow(/two different stages/);
  });

  it('compensation is a new decision; the original is never deleted', () => {
    const r = plcAutomationEventPreview({
      transition: transition(),
      compensation: {
        originalDecisionId: decisionId,
        compensationDecisionId: actorId,
        authorisedBy: recipientId,
        reason: 'stage entered in error',
      },
    });
    expect(r.compensation).toMatchObject({ type: 'plc_compensation', deletes_original: false });
    expect(() => plcAutomationEventPreview({
      transition: transition(),
      compensation: {
        originalDecisionId: decisionId,
        compensationDecisionId: decisionId,
        authorisedBy: recipientId,
        reason: 'rewrite',
      },
    })).toThrow(/new decision/);
  });
});

describe('plc automation wiring: triggers (PLC-081, PLC-084, PLC-085, PLC-087..091)', () => {
  it('PLC-081 rule graph is acyclic, bounded, no self-retrigger; critical never coalesced', () => {
    const ok = plcAutomationTriggerPlan({
      operation: 'rule_graph',
      rules: [
        { ruleId: 'a', emitsEvent: 'stage_done', listensTo: 'gate_passed' },
        { ruleId: 'b', emitsEvent: 'task_open', listensTo: 'stage_done' },
      ],
      causationDepth: 2,
      maxDepth: 5,
      events: [
        { id: 'e1', critical: true, groupKey: 'g' },
        { id: 'e2', critical: false, groupKey: 'g' },
      ],
    });
    expect(ok.item).toBe('PLC-081');
    expect((ok.plan as any).coalesced.immediate).toHaveLength(1);
    expect(() => plcAutomationTriggerPlan({
      operation: 'rule_graph',
      rules: [{ ruleId: 'x', emitsEvent: 'loop', listensTo: 'loop' }],
      causationDepth: 1,
      maxDepth: 5,
    })).toThrow(/self-retrigger/);
    expect(() => plcAutomationTriggerPlan({
      operation: 'rule_graph',
      rules: [
        { ruleId: 'a', emitsEvent: 'e_b', listensTo: 'e_a' },
        { ruleId: 'b', emitsEvent: 'e_a', listensTo: 'e_b' },
      ],
      causationDepth: 1,
      maxDepth: 5,
    })).toThrow();
  });

  it('PLC-084 draft trigger never submits silently; PLC-085 approval never activates', () => {
    expect(plcAutomationTriggerPlan({
      operation: 'draft', templateStageCodes: ['intake', 'build'], gaps: ['owner'],
    }).plan).toMatchObject({ submitted: false, externalNotification: false });
    expect(() => plcAutomationTriggerPlan({
      operation: 'draft', templateStageCodes: ['intake'], submit: true,
    })).toThrow(/never submits/);
    expect(plcAutomationTriggerPlan({ operation: 'submit_decision', action: 'approve' }).plan)
      .toMatchObject({ activates: false, oneDecision: true });
    expect(() => plcAutomationTriggerPlan({ operation: 'submit_decision', action: 'reject' }))
      .toThrow(/reason/);
    expect(() => plcAutomationTriggerPlan({
      operation: 'submit_decision', action: 'approve', decisionAlreadyRecorded: true,
    })).toThrow(/one decision/);
  });

  it('PLC-087 duplicate root event refused; PLC-088 hysteresis entry notifies once', () => {
    expect(plcAutomationTriggerPlan({
      operation: 'milestone_task', rootEventId: 'root-1', verified: true,
    }).plan).toMatchObject({ openNext: true, dedupeKey: 'plc-087:root-1' });
    expect(() => plcAutomationTriggerPlan({
      operation: 'milestone_task', rootEventId: 'root-1', verified: true,
      alreadyProcessedRootEventIds: ['root-1'],
    })).toThrow(/duplicate root/);
    expect(plcAutomationTriggerPlan({
      operation: 'tolerance', entityId: 'p1', cause: 'cost', value: 12,
      enterAt: 10, exitAt: 8, currentlyInBreach: false,
    }).plan).toMatchObject({ state: 'in_breach', notify: 'entry' });
    expect(plcAutomationTriggerPlan({
      operation: 'tolerance', entityId: 'p1', cause: 'cost', value: 9,
      enterAt: 10, exitAt: 8, currentlyInBreach: true,
    }).plan).toMatchObject({ state: 'in_breach', notify: 'escalation_only' });
  });

  it('PLC-089 revoked approver cannot approve; PLC-090 no external write, NCR blocks', () => {
    expect(plcAutomationTriggerPlan({
      operation: 'version_revocation', currentVersions: 1,
      revokedApproverId: 'u1', approverId: 'u1',
    }).plan).toMatchObject({ approvalAllowed: false, reassign: true });
    expect(plcAutomationTriggerPlan({
      operation: 'sync', operationId: 'op-1', seenOperationIds: ['op-1'],
      openCriticalNcr: true, escalationLevel: 1, escalationPeriodHours: 24,
    }).plan).toMatchObject({ decision: 'duplicate_noop', gateBlocked: true, externalWrite: false });
    expect(() => plcAutomationTriggerPlan({
      operation: 'sync', operationId: 'op-2', externalWrite: true,
      escalationLevel: 0, escalationPeriodHours: 24,
    })).toThrow(/no external write/);
  });

  it('PLC-091 AI is proposal-only without a second key; never external or auto-approving', () => {
    expect(plcAutomationTriggerPlan({ operation: 'ai', proposalKey: 'k1' }).plan)
      .toMatchObject({ decision: 'proposal_only' });
    expect(plcAutomationTriggerPlan({
      operation: 'ai', proposalKey: 'k1', actionKey: 'k2',
      authorizedAck: true, permissionOk: true, versionOk: true,
    }).plan).toMatchObject({ decision: 'apply_internal_draft' });
    expect(() => plcAutomationTriggerPlan({ operation: 'ai', proposalKey: 'k1', external: true }))
      .toThrow(/never executes externally/);
    expect(() => plcAutomationTriggerPlan({ operation: 'ai', proposalKey: 'k1', autoApprove: true }))
      .toThrow(/never approves/);
  });
});

describe('plc automation wiring: full automation (PLC-092..100, PLC-102..105)', () => {
  it('PLC-092 draft creation dedupes and never activates; similar record proposes a link', () => {
    expect(plcAutomationPlan({
      operation: 'draft_creation', source: 'template', idempotencyKey: 'i1',
    }).plan).toMatchObject({ decision: 'create_draft', activates: false });
    expect(plcAutomationPlan({
      operation: 'draft_creation', source: 'template', idempotencyKey: 'i1',
      seenIdempotencyKeys: ['i1'],
    }).plan).toMatchObject({ decision: 'duplicate_noop' });
    expect(plcAutomationPlan({
      operation: 'draft_creation', source: 'approved_request', idempotencyKey: 'i2',
      similarExistingId: 'p9',
    }).plan).toMatchObject({ decision: 'propose_link', merges: false });
    expect(() => plcAutomationPlan({
      operation: 'draft_creation', source: 'template', idempotencyKey: 'i3', activate: true,
    })).toThrow(/never activates/);
  });

  it('PLC-093 fill proposals are unofficial until an authorised human accepts', () => {
    const base = {
      operation: 'fill_proposal' as const,
      fields: [{ field: 'owner', value: 'u1', source: 'request', confidence: 0.9 }],
    };
    expect(plcAutomationPlan(base).plan).toMatchObject({ official: false, ready: true });
    expect(plcAutomationPlan({ ...base, humanAcceptedBy: 'u2', humanAuthorized: true }).plan)
      .toMatchObject({ official: true });
    expect(() => plcAutomationPlan({
      operation: 'fill_proposal',
      fields: [{ field: 'owner', value: 'u1', source: '', confidence: 0.9 }],
    })).toThrow(/source/);
  });

  it('PLC-094 generation is draft-only and previews impact; PLC-095 routing needs frozen version', () => {
    expect(plcAutomationPlan({ operation: 'generation', kinds: ['stage', 'wbs', 'task'] }).plan)
      .toMatchObject({ draftOnly: true });
    expect(() => plcAutomationPlan({
      operation: 'generation', kinds: ['stage'], impactfulSave: true,
    })).toThrow(/impact preview/);
    expect(plcAutomationPlan({
      operation: 'approval_routing', quorum: 2, approverIds: ['a', 'b', 'c'],
      versionFrozen: true, routingAction: 'route',
    }).plan).toMatchObject({ approvalActivates: false });
    expect(() => plcAutomationPlan({
      operation: 'approval_routing', quorum: 1, approverIds: ['a'],
      versionFrozen: false, routingAction: 'route',
    })).toThrow(/frozen/);
    expect(() => plcAutomationPlan({
      operation: 'approval_routing', quorum: 1, approverIds: ['a'],
      versionFrozen: true, routingAction: 'activate',
    })).toThrow(/own decision/);
  });

  it('PLC-096 gate readiness from valid evidence; PLC-097 follow-up dedupes by root event', () => {
    expect(plcAutomationPlan({
      operation: 'gate_readiness', validEvidence: 1, requiredEvidence: 3, decisionRecorded: false,
    }).plan).toMatchObject({ ready: false, transition: 'blocked' });
    expect(plcAutomationPlan({
      operation: 'gate_readiness', validEvidence: 3, requiredEvidence: 3, decisionRecorded: true,
      lowRiskStepBySetting: true,
    }).plan).toMatchObject({ ready: true, transition: 'low_risk_step' });
    expect(plcAutomationPlan({
      operation: 'follow_up', trigger: 'gate', rootEventId: 'r1', ownerId: 'u1', slaHours: 48,
      seenRootEventIds: ['r1'],
    }).plan).toMatchObject({ decision: 'duplicate_noop' });
  });

  it('PLC-098 anomaly never changes baseline; PLC-099 hard constraint stops and escalates', () => {
    expect(plcAutomationPlan({ operation: 'anomaly', signals: ['delay', 'delay', 'cost'] }).plan)
      .toMatchObject({ detected: ['delay', 'cost'], baselineChanged: false });
    expect(() => plcAutomationPlan({
      operation: 'anomaly', signals: ['delay'], changeBaseline: true,
    })).toThrow(/never changes a baseline/);
    expect(plcAutomationPlan({
      operation: 'reschedule',
      scenarios: [{ id: 's1', criticalPathDeltaDays: 2, capacityOk: false, skillOk: true }],
      executeScenarioId: 's1', permissionOk: true, rollbackReady: true,
    }).plan).toMatchObject({ decision: 'stop_and_escalate' });
  });

  it('PLC-100 external sync is signed, bounded, human on conflict, no impactful write', () => {
    expect(plcAutomationPlan({
      operation: 'external_sync', signed: false, idempotencyKey: 'x1', attempt: 1, maxAttempts: 3,
    }).plan).toMatchObject({ decision: 'reject_unsigned' });
    expect(plcAutomationPlan({
      operation: 'external_sync', signed: true, idempotencyKey: 'x1', attempt: 1,
      maxAttempts: 3, conflict: true,
    }).plan).toMatchObject({ decision: 'human_conflict' });
    expect(() => plcAutomationPlan({
      operation: 'external_sync', signed: true, idempotencyKey: 'x1', attempt: 1,
      maxAttempts: 3, impactfulWrite: true,
    })).toThrow(/out of the first release/);
  });

  it('PLC-102 creator cannot approve own rule; PLC-103 expiry is never approval', () => {
    expect(() => plcAutomationPlan({
      operation: 'rule_activation', creatorId: 'u1', approverId: 'u1',
      stage: 'pilot', errorRate: 0, errorLimit: 0.1,
    })).toThrow(/cannot approve own/);
    expect(plcAutomationPlan({
      operation: 'rule_activation', creatorId: 'u1', approverId: 'u2',
      stage: 'pilot', errorRate: 0, errorLimit: 0.1,
    }).plan).toMatchObject({ decision: 'approved_not_active' });
    expect(plcAutomationPlan({
      operation: 'high_risk', summary: 's', impact: 'i', alternatives: ['a'],
      deadlineIso: '2026-12-14T09:00:00Z', nowIso: '2026-12-14T10:00:00Z',
    }).plan).toMatchObject({ decision: 'expired_not_approved', executesOnExpiry: false });
  });

  it('PLC-104 limits suspend on anomaly; PLC-105 emergency stop is audited with recovery', () => {
    expect(plcAutomationPlan({
      operation: 'limits', projectId: 'p1', userId: 'u1', ruleId: 'r1',
      usedInWindow: 1, limitInWindow: 10, costUsed: 1, costLimit: 10, anomaly: true,
    }).plan).toMatchObject({ decision: 'suspend_and_notify_owner' });
    expect(plcAutomationPlan({
      operation: 'emergency_stop', scope: 'project', scopeId: 'p1',
      partialFailure: true, reason: 'runaway rule',
    }).plan).toMatchObject({
      stopped: true, audit: 'full', recovery: ['rollback', 'compensation', 'saga'],
    });
    expect(() => plcAutomationPlan({
      operation: 'emergency_stop', scope: 'rule', reason: 'x',
    })).toThrow(/scope id/);
  });
});
