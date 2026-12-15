/**
 * Project Life Cycle (PLC) trigger and full-automation wiring —
 * PLC-079..PLC-105 (carrier #3916, the PLC core/automation carrier).
 *
 * The pure rules already live in plc-event-contract.ts (PLC-079/080/
 * 082/083/086/101) and plc-relations-automation.ts (PLC-081, PLC-084,
 * PLC-085, PLC-087..PLC-100, PLC-102..PLC-105); they had no API
 * surface. This module composes them, compute-only: every door returns
 * a plan/decision and writes nothing. Execution stays with the one
 * existing door per concern (automation intake/outbox, approval and
 * quorum, tasks, the central notification unit, Ask) — no parallel
 * engine, no second decision calculator, no new queue or dedupe store
 * (Instinct binding notes honoured).
 *
 * Guards encoded by the composed rules, not merely documented:
 * - one root event, deterministic idempotency, duplicate = no-op;
 * - rule graph acyclic, bounded causation depth, no self-retrigger,
 *   critical events never coalesced away;
 * - approval never activates; silence/expiry is never approval;
 * - AI is proposal/Diff/internal-draft only, never external, never
 *   an automatic approval; no impactful external write in release 1;
 * - automation creates drafts and proposals, never a baseline change,
 *   never a silent decision; high-risk actions become approval
 *   requests; emergency stop is audited with rollback/compensation.
 */

import {
  PLC_EVENT_NAME,
  PLC_EVENT_SOURCE,
  PLC_REFUSED_KINDS,
  buildPlcCompensation,
  buildPlcTransitionEvent,
  simulatePlcTransitionEvent,
  type PlcFlowCandidate,
  type PlcTransitionInput,
} from './plc-event-contract';
import {
  PLC_GENERATED_KINDS,
  PLC_RELATIONS_AUTOMATION_ITEMS,
  plcAiTriggerGuard,
  plcAnomalyDetectionPlan,
  plcApprovalRoutingPlan,
  plcAutomationDraftCreation,
  plcAutomationFillProposal,
  plcAutomationGenerationPlan,
  plcAutomationLimits,
  plcCoalesceEvents,
  plcDraftTriggerPlan,
  plcEmergencyStopPlan,
  plcExternalSyncPlan,
  plcFollowUpAutomationPlan,
  plcGateReadinessPlan,
  plcHighRiskApprovalRequest,
  plcMilestoneTaskTriggerPlan,
  plcReschedulePlan,
  plcRuleActivationPlan,
  plcSubmitDecisionTriggerPlan,
  plcSyncTriggerPlan,
  plcToleranceTriggerState,
  plcVersionRevocationPlan,
  validatePlcRuleGraph,
} from './plc-relations-automation';

/** Every item in this slice, in order: PLC-079..PLC-105 (27 items). */
export const PLC_AUTOMATION_ITEMS = Array.from(
  { length: 27 },
  (_, i) => `PLC-${String(79 + i).padStart(3, '0')}`,
);

const EVENT_ITEMS: Record<string, string> = {
  'PLC-079': 'buildPlcTransitionEvent (full envelope, transactional outbox contract)',
  'PLC-080': 'buildPlcTransitionEvent occurrenceKey + duplicate decision',
  'PLC-082': 'simulatePlcTransitionEvent (one notification per explicit recipient)',
  'PLC-083': 'buildPlcCompensation (new authorised decision, original kept)',
  'PLC-086': 'buildPlcTransitionEvent low-risk stage transition only; refused kinds keep governed paths',
  'PLC-101': 'simulatePlcTransitionEvent dry-run (writes nothing)',
};

function req(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function need<T>(v: T | undefined, field: string): T {
  req(v !== undefined, `${field} is required for this operation`);
  return v as T;
}

/** GET /pmo/plc/automation — the numbered trigger/automation reference. */
export function plcAutomationCatalogue() {
  return {
    items: [...PLC_AUTOMATION_ITEMS],
    itemRules: Object.fromEntries(
      PLC_AUTOMATION_ITEMS.map((id) => [
        id,
        EVENT_ITEMS[id] ?? PLC_RELATIONS_AUTOMATION_ITEMS[id],
      ]),
    ),
    event: {
      source: PLC_EVENT_SOURCE,
      name: PLC_EVENT_NAME,
      refusedKinds: [...PLC_REFUSED_KINDS],
      emittedAfterSaveInSameTransaction: true,
      intakeDoor: 'automation_emit_event (existing, merged)',
    },
    generatedKinds: [...PLC_GENERATED_KINDS],
    guards: {
      oneRootEventNoDuplicates: true,
      approvalNeverActivates: true,
      silenceOrExpiryIsNeverApproval: true,
      aiProposalDiffDraftOnly: true,
      noImpactfulExternalWriteInFirstRelease: true,
      automationNeverChangesBaseline: true,
      parallelEngine: false,
      secondDecisionCalculator: false,
      writes: false,
    },
    doors: [
      'GET /pmo/plc/automation',
      'POST /pmo/plc/automation/event/preview',
      'POST /pmo/plc/automation/trigger/plan',
      'POST /pmo/plc/automation/plan',
    ],
  };
}

export interface PlcEventPreviewInput {
  transition: PlcTransitionInput;
  flows?: PlcFlowCandidate[];
  seenOccurrenceKeys?: string[];
  compensation?: {
    originalDecisionId: string;
    compensationDecisionId: string;
    authorisedBy: string;
    reason: string;
  };
}

/**
 * POST /pmo/plc/automation/event/preview — PLC-079/080/082/083/086/101.
 * Builds the one confirmed event, decides duplicate vs apply-once
 * against the caller's seen keys, dry-run simulates matching flows
 * (one notification per explicit recipient) and, when asked, builds a
 * compensation record. Writes nothing; the caller emits through the
 * existing intake door inside the transition's transaction.
 */
export function plcAutomationEventPreview(i: PlcEventPreviewInput) {
  const event = buildPlcTransitionEvent(i.transition);
  const duplicate = (i.seenOccurrenceKeys ?? []).includes(event.occurrenceKey);
  const simulation = simulatePlcTransitionEvent(event, i.flows ?? []);
  return {
    items: ['PLC-079', 'PLC-080', 'PLC-082', 'PLC-083', 'PLC-086', 'PLC-101'],
    event,
    idempotency: {
      occurrenceKey: event.occurrenceKey,
      decision: duplicate ? 'duplicate_noop' : 'apply_once',
    },
    simulation,
    compensation: i.compensation ? buildPlcCompensation(i.compensation) : null,
    writes: false,
  };
}

export type PlcTriggerOperation =
  | 'rule_graph' | 'draft' | 'submit_decision' | 'milestone_task'
  | 'tolerance' | 'version_revocation' | 'sync' | 'ai';

export interface PlcTriggerPlanInput {
  operation: PlcTriggerOperation;
  rules?: Array<{ ruleId: string; emitsEvent: string; listensTo: string }>;
  causationDepth?: number;
  maxDepth?: number;
  events?: Array<{ id: string; critical: boolean; groupKey: string }>;
  templateStageCodes?: string[];
  gaps?: string[];
  submit?: boolean;
  action?: 'submit' | 'approve' | 'reject' | 'return';
  decisionAlreadyRecorded?: boolean;
  rejectReason?: string;
  rootEventId?: string;
  verified?: boolean;
  stalled?: boolean;
  alreadyProcessedRootEventIds?: string[];
  entityId?: string;
  cause?: string;
  value?: number;
  enterAt?: number;
  exitAt?: number;
  currentlyInBreach?: boolean;
  forecastBreach?: boolean;
  currentVersions?: number;
  revokedApproverId?: string;
  approverId?: string;
  operationId?: string;
  seenOperationIds?: string[];
  openCriticalNcr?: boolean;
  externalWrite?: boolean;
  escalationLevel?: number;
  escalationPeriodHours?: number;
  proposalKey?: string;
  actionKey?: string;
  authorizedAck?: boolean;
  permissionOk?: boolean;
  versionOk?: boolean;
  external?: boolean;
  autoApprove?: boolean;
}

const TRIGGER_ITEM: Record<PlcTriggerOperation, string> = {
  rule_graph: 'PLC-081',
  draft: 'PLC-084',
  submit_decision: 'PLC-085',
  milestone_task: 'PLC-087',
  tolerance: 'PLC-088',
  version_revocation: 'PLC-089',
  sync: 'PLC-090',
  ai: 'PLC-091',
};

/** POST /pmo/plc/automation/trigger/plan — PLC-081/084/085/087..091. */
export function plcAutomationTriggerPlan(i: PlcTriggerPlanInput) {
  let plan: unknown;
  switch (i.operation) {
    case 'rule_graph':
      plan = {
        graph: validatePlcRuleGraph({
          rules: need(i.rules, 'rules'),
          causationDepth: need(i.causationDepth, 'causationDepth'),
          maxDepth: need(i.maxDepth, 'maxDepth'),
        }),
        coalesced: plcCoalesceEvents(i.events ?? []),
      };
      break;
    case 'draft':
      plan = plcDraftTriggerPlan({
        templateStageCodes: need(i.templateStageCodes, 'templateStageCodes'),
        gaps: i.gaps ?? [],
        submit: i.submit,
      });
      break;
    case 'submit_decision':
      plan = plcSubmitDecisionTriggerPlan({
        action: need(i.action, 'action'),
        decisionAlreadyRecorded: i.decisionAlreadyRecorded,
        rejectReason: i.rejectReason,
      });
      break;
    case 'milestone_task':
      plan = plcMilestoneTaskTriggerPlan({
        rootEventId: need(i.rootEventId, 'rootEventId'),
        verified: need(i.verified, 'verified'),
        stalled: i.stalled,
        alreadyProcessedRootEventIds: i.alreadyProcessedRootEventIds,
      });
      break;
    case 'tolerance':
      plan = plcToleranceTriggerState({
        entityId: need(i.entityId, 'entityId'),
        cause: need(i.cause, 'cause'),
        value: need(i.value, 'value'),
        enterAt: need(i.enterAt, 'enterAt'),
        exitAt: need(i.exitAt, 'exitAt'),
        currentlyInBreach: need(i.currentlyInBreach, 'currentlyInBreach'),
        forecastBreach: i.forecastBreach,
      });
      break;
    case 'version_revocation':
      plan = plcVersionRevocationPlan({
        currentVersions: need(i.currentVersions, 'currentVersions'),
        revokedApproverId: i.revokedApproverId,
        approverId: i.approverId,
      });
      break;
    case 'sync':
      plan = plcSyncTriggerPlan({
        operationId: need(i.operationId, 'operationId'),
        seenOperationIds: i.seenOperationIds,
        openCriticalNcr: i.openCriticalNcr,
        externalWrite: i.externalWrite,
        escalationLevel: need(i.escalationLevel, 'escalationLevel'),
        escalationPeriodHours: need(i.escalationPeriodHours, 'escalationPeriodHours'),
      });
      break;
    case 'ai':
      plan = plcAiTriggerGuard({
        proposalKey: need(i.proposalKey, 'proposalKey'),
        actionKey: i.actionKey,
        authorizedAck: i.authorizedAck,
        permissionOk: i.permissionOk,
        versionOk: i.versionOk,
        external: i.external,
        autoApprove: i.autoApprove,
      });
      break;
    default:
      throw new Error(`unknown trigger operation: ${String(i.operation)}`);
  }
  return { item: TRIGGER_ITEM[i.operation], operation: i.operation, plan, writes: false };
}

export type PlcAutomationOperation =
  | 'draft_creation' | 'fill_proposal' | 'generation' | 'approval_routing'
  | 'gate_readiness' | 'follow_up' | 'anomaly' | 'reschedule'
  | 'external_sync' | 'rule_activation' | 'high_risk' | 'limits'
  | 'emergency_stop';

export interface PlcAutomationPlanInput {
  operation: PlcAutomationOperation;
  source?: 'approved_request' | 'template' | 'signed_external' | 'previewed_import';
  idempotencyKey?: string;
  seenIdempotencyKeys?: string[];
  similarExistingId?: string;
  activate?: boolean;
  fields?: Array<{ field: string; value: unknown; source: string; confidence: number }>;
  contradictions?: string[];
  sourceConflicts?: string[];
  gaps?: string[];
  humanAcceptedBy?: string;
  humanAuthorized?: boolean;
  kinds?: string[];
  impactfulSave?: boolean;
  impactPreviewed?: boolean;
  quorum?: number;
  approverIds?: string[];
  versionFrozen?: boolean;
  rejectReason?: string;
  routingAction?: 'route' | 'reject' | 'activate';
  activationDecisionId?: string;
  validEvidence?: number;
  requiredEvidence?: number;
  decisionRecorded?: boolean;
  lowRiskStepBySetting?: boolean;
  conditionalPass?: boolean;
  exceptionId?: string;
  expiringEvidenceOrException?: boolean;
  trigger?: 'stage' | 'milestone' | 'gate' | 'decision' | 'due_date';
  rootEventId?: string;
  ownerId?: string;
  slaHours?: number;
  seenRootEventIds?: string[];
  signals?: Array<'delay' | 'effort' | 'cost' | 'duration' | 'risk' | 'dependency' | 'repeated_pattern'>;
  changeBaseline?: boolean;
  silentDecision?: boolean;
  scenarios?: Array<{ id: string; criticalPathDeltaDays: number; capacityOk: boolean; skillOk: boolean; hardConstraintHit?: boolean }>;
  executeScenarioId?: string;
  permissionOk?: boolean;
  rollbackReady?: boolean;
  signed?: boolean;
  attempt?: number;
  maxAttempts?: number;
  conflict?: boolean;
  outage?: boolean;
  impactfulWrite?: boolean;
  creatorId?: string;
  approverId?: string;
  stage?: 'pilot' | 'limited' | 'full';
  errorRate?: number;
  errorLimit?: number;
  summary?: string;
  impact?: string;
  alternatives?: string[];
  deadlineIso?: string;
  nowIso?: string;
  approvedBy?: string;
  projectId?: string;
  userId?: string;
  ruleId?: string;
  usedInWindow?: number;
  limitInWindow?: number;
  costUsed?: number;
  costLimit?: number;
  anomaly?: boolean;
  scope?: 'system' | 'project' | 'type' | 'rule';
  scopeId?: string;
  partialFailure?: boolean;
  reason?: string;
}

const AUTOMATION_ITEM: Record<PlcAutomationOperation, string> = {
  draft_creation: 'PLC-092',
  fill_proposal: 'PLC-093',
  generation: 'PLC-094',
  approval_routing: 'PLC-095',
  gate_readiness: 'PLC-096',
  follow_up: 'PLC-097',
  anomaly: 'PLC-098',
  reschedule: 'PLC-099',
  external_sync: 'PLC-100',
  rule_activation: 'PLC-102',
  high_risk: 'PLC-103',
  limits: 'PLC-104',
  emergency_stop: 'PLC-105',
};

/** POST /pmo/plc/automation/plan — PLC-092..PLC-100, PLC-102..PLC-105. */
export function plcAutomationPlan(i: PlcAutomationPlanInput) {
  let plan: unknown;
  switch (i.operation) {
    case 'draft_creation':
      plan = plcAutomationDraftCreation({
        source: need(i.source, 'source'),
        idempotencyKey: need(i.idempotencyKey, 'idempotencyKey'),
        seenIdempotencyKeys: i.seenIdempotencyKeys,
        similarExistingId: i.similarExistingId,
        activate: i.activate,
      });
      break;
    case 'fill_proposal':
      plan = plcAutomationFillProposal({
        fields: need(i.fields, 'fields'),
        contradictions: i.contradictions ?? [],
        sourceConflicts: i.sourceConflicts ?? [],
        gaps: i.gaps ?? [],
        humanAcceptedBy: i.humanAcceptedBy,
        humanAuthorized: i.humanAuthorized,
      });
      break;
    case 'generation':
      plan = plcAutomationGenerationPlan({
        kinds: need(i.kinds, 'kinds'),
        impactfulSave: i.impactfulSave,
        impactPreviewed: i.impactPreviewed,
      });
      break;
    case 'approval_routing':
      plan = plcApprovalRoutingPlan({
        quorum: need(i.quorum, 'quorum'),
        approverIds: need(i.approverIds, 'approverIds'),
        versionFrozen: need(i.versionFrozen, 'versionFrozen'),
        rejectReason: i.rejectReason,
        action: need(i.routingAction, 'routingAction'),
        activationDecisionId: i.activationDecisionId,
      });
      break;
    case 'gate_readiness':
      plan = plcGateReadinessPlan({
        validEvidence: need(i.validEvidence, 'validEvidence'),
        requiredEvidence: need(i.requiredEvidence, 'requiredEvidence'),
        decisionRecorded: need(i.decisionRecorded, 'decisionRecorded'),
        lowRiskStepBySetting: i.lowRiskStepBySetting,
        conditionalPass: i.conditionalPass,
        exceptionId: i.exceptionId,
        expiringEvidenceOrException: i.expiringEvidenceOrException,
      });
      break;
    case 'follow_up':
      plan = plcFollowUpAutomationPlan({
        trigger: need(i.trigger, 'trigger'),
        rootEventId: need(i.rootEventId, 'rootEventId'),
        ownerId: need(i.ownerId, 'ownerId'),
        slaHours: need(i.slaHours, 'slaHours'),
        seenRootEventIds: i.seenRootEventIds,
      });
      break;
    case 'anomaly':
      plan = plcAnomalyDetectionPlan({
        signals: need(i.signals, 'signals'),
        changeBaseline: i.changeBaseline,
        silentDecision: i.silentDecision,
      });
      break;
    case 'reschedule':
      plan = plcReschedulePlan({
        scenarios: need(i.scenarios, 'scenarios'),
        executeScenarioId: i.executeScenarioId,
        permissionOk: i.permissionOk,
        rollbackReady: i.rollbackReady,
      });
      break;
    case 'external_sync':
      plan = plcExternalSyncPlan({
        signed: need(i.signed, 'signed'),
        idempotencyKey: need(i.idempotencyKey, 'idempotencyKey'),
        attempt: need(i.attempt, 'attempt'),
        maxAttempts: need(i.maxAttempts, 'maxAttempts'),
        conflict: i.conflict,
        outage: i.outage,
        impactfulWrite: i.impactfulWrite,
      });
      break;
    case 'rule_activation':
      plan = plcRuleActivationPlan({
        creatorId: need(i.creatorId, 'creatorId'),
        approverId: i.approverId,
        stage: need(i.stage, 'stage'),
        errorRate: need(i.errorRate, 'errorRate'),
        errorLimit: need(i.errorLimit, 'errorLimit'),
        activate: i.activate,
      });
      break;
    case 'high_risk':
      plan = plcHighRiskApprovalRequest({
        summary: need(i.summary, 'summary'),
        impact: need(i.impact, 'impact'),
        alternatives: need(i.alternatives, 'alternatives'),
        deadlineIso: need(i.deadlineIso, 'deadlineIso'),
        nowIso: need(i.nowIso, 'nowIso'),
        approvedBy: i.approvedBy,
      });
      break;
    case 'limits':
      plan = plcAutomationLimits({
        projectId: need(i.projectId, 'projectId'),
        userId: need(i.userId, 'userId'),
        ruleId: need(i.ruleId, 'ruleId'),
        usedInWindow: need(i.usedInWindow, 'usedInWindow'),
        limitInWindow: need(i.limitInWindow, 'limitInWindow'),
        costUsed: need(i.costUsed, 'costUsed'),
        costLimit: need(i.costLimit, 'costLimit'),
        anomaly: i.anomaly,
      });
      break;
    case 'emergency_stop':
      plan = plcEmergencyStopPlan({
        scope: need(i.scope, 'scope'),
        scopeId: i.scopeId,
        partialFailure: i.partialFailure,
        reason: need(i.reason, 'reason'),
      });
      break;
    default:
      throw new Error(`unknown automation operation: ${String(i.operation)}`);
  }
  return { item: AUTOMATION_ITEM[i.operation], operation: i.operation, plan, writes: false };
}
