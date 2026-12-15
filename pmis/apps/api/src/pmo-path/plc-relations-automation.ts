/**
 * Project Life Cycle (PLC) relations, triggers and full-automation rules —
 * PLC-074..078, PLC-081, PLC-084, PLC-085, PLC-087..100, PLC-102..105
 * (carrier #3916, the PLC core/automation carrier).
 *
 * Pure rule core, in the same style as plc-core.ts and
 * plc-event-contract.ts in this carrier: no database, no writes, no new
 * engine. Every function is a decision/plan the owning surface executes
 * through the one existing door for its concern (approval, workflow,
 * tasks, notifications #3889, Ask #3799, audit). Binding guards from the
 * design review are encoded, not merely documented:
 * - one root event, no duplicates: every plan carries a deterministic
 *   dedupe/idempotency key and refuses a second effect for the same key;
 * - AI is proposal/Diff/draft only: nothing here lets an AI value become
 *   official, approve, activate, or write outside the system;
 * - no external write in the first release: external/sync plans stage,
 *   verify and propose; an impactful external write is refused;
 * - silence or an expired deadline is never approval and never execution;
 * - approval never activates; activation is its own governed step.
 */

function req(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function nonEmpty(v: string | undefined | null, msg: string): string {
  req(typeof v === 'string' && v.trim().length > 0, msg);
  return (v as string).trim();
}

/** Item registry: every item in this slice maps to its rule entry point. */
export const PLC_RELATIONS_AUTOMATION_ITEMS: Record<string, string> = {
  'PLC-074': 'plcReportAccess/plcSearchVisibility/plcNotificationKey/plcAuditEntry',
  'PLC-075': 'plcAiContextGuard/plcMobileSyncDecision/plcExternalStagingDecision',
  'PLC-076': 'validatePlcSequenceGraph/plcWorkflowVersionGuard',
  'PLC-077': 'plcDocumentLink/plcContractAllocation/plcFinanceEntry',
  'PLC-078': 'plcResourceAssignment/plcRiskToIssue/plcQcGateBlock/plcMapSnapshot/plcVersionGuard',
  'PLC-081': 'validatePlcRuleGraph/plcCoalesceEvents',
  'PLC-084': 'plcDraftTriggerPlan',
  'PLC-085': 'plcSubmitDecisionTriggerPlan',
  'PLC-087': 'plcMilestoneTaskTriggerPlan',
  'PLC-088': 'plcToleranceTriggerState',
  'PLC-089': 'plcVersionRevocationPlan',
  'PLC-090': 'plcSyncTriggerPlan',
  'PLC-091': 'plcAiTriggerGuard',
  'PLC-092': 'plcAutomationDraftCreation',
  'PLC-093': 'plcAutomationFillProposal',
  'PLC-094': 'plcAutomationGenerationPlan',
  'PLC-095': 'plcApprovalRoutingPlan',
  'PLC-096': 'plcGateReadinessPlan',
  'PLC-097': 'plcFollowUpAutomationPlan',
  'PLC-098': 'plcAnomalyDetectionPlan',
  'PLC-099': 'plcReschedulePlan',
  'PLC-100': 'plcExternalSyncPlan',
  'PLC-102': 'plcRuleActivationPlan',
  'PLC-103': 'plcHighRiskApprovalRequest',
  'PLC-104': 'plcAutomationLimits',
  'PLC-105': 'plcEmergencyStopPlan',
};

/* ------------------------------------------------------------------ */
/* PLC-074: Report/Dashboard, Search, Notification, Audit relations    */
/* ------------------------------------------------------------------ */

export interface PlcReportAccessInput {
  canViewDefinition: boolean;
  canGenerate: boolean;
  canViewResult: boolean;
  canExport: boolean;
}
/** A report definition, its generated result and its export are three
 *  separate permissions; holding one never implies another (PLC-074). */
export function plcReportAccess(i: PlcReportAccessInput): PlcReportAccessInput & { definitionIsNotResult: true } {
  return { ...i, definitionIsNotResult: true };
}

export interface PlcSearchHit { id: string; authorized: boolean; tombstoned: boolean }
/** Search is a derived index: unauthorized and tombstoned hits are hidden
 *  BEFORE display and BEFORE counting; a tombstone applies immediately. */
export function plcSearchVisibility(hits: PlcSearchHit[]): { visible: string[]; count: number } {
  const visible = hits.filter((h) => h.authorized && !h.tombstoned).map((h) => h.id);
  return { visible, count: visible.length };
}

/** One notification per recipient + root event + channel + template.
 *  The same key redelivered is a duplicate, never a second send. */
export function plcNotificationKey(i: {
  recipientId: string; rootEventId: string; channel: string; templateCode: string;
}): string {
  return ['plc-notify', nonEmpty(i.recipientId, 'recipient required'),
    nonEmpty(i.rootEventId, 'root event required'),
    nonEmpty(i.channel, 'channel required'),
    nonEmpty(i.templateCode, 'template required')].join(':');
}

export interface PlcAuditEntry {
  entityId: string; before: unknown; after: unknown; reason: string;
  correlationId: string; appendOnly: true;
}
/** Audit is append-only with before/after, reason and correlation;
 *  an edit or a delete of an audit row is refused outright. */
export function plcAuditEntry(i: {
  entityId: string; before: unknown; after: unknown; reason: string;
  correlationId: string; operation?: 'append' | 'edit' | 'delete';
}): PlcAuditEntry {
  req((i.operation ?? 'append') === 'append', 'audit is append-only: edit/delete refused');
  return {
    entityId: nonEmpty(i.entityId, 'entity required'), before: i.before, after: i.after,
    reason: nonEmpty(i.reason, 'audit reason required'),
    correlationId: nonEmpty(i.correlationId, 'correlation required'), appendOnly: true,
  };
}

/** Typed relation link shared by PLC-074..078: both ends checked for
 *  existence, permission, scope and pinned version; no free-text link;
 *  a link into another project/stage is refused server-side. */
export function validatePlcRelationLink(i: {
  fromProjectId: string; toProjectId: string; fromStageId?: string; toStageId?: string;
  fromAuthorized: boolean; toAuthorized: boolean; pinnedVersion?: number;
  relationType: string;
}): { ok: true; relationType: string; pinnedVersion: number | null } {
  nonEmpty(i.relationType, 'typed relation required, free text refused');
  req(i.fromProjectId === i.toProjectId, 'cross-project relation refused');
  if (i.fromStageId && i.toStageId) req(i.fromStageId === i.toStageId, 'cross-stage relation refused');
  req(i.fromAuthorized && i.toAuthorized, 'both relation ends must be authorized');
  return { ok: true, relationType: i.relationType, pinnedVersion: i.pinnedVersion ?? null };
}

/* ------------------------------------------------------------------ */
/* PLC-075: AI/Ask, Mobile/Connect, External relations                 */
/* ------------------------------------------------------------------ */

/** AI context is built under the requester's own permission; every claim
 *  carries a source; a proposal is never a fact and never official. */
export function plcAiContextGuard(i: {
  requesterAuthorized: boolean;
  claims: Array<{ text: string; sourceRef?: string }>;
}): { mode: 'proposal_only'; claims: Array<{ text: string; sourceRef: string }> } {
  req(i.requesterAuthorized, 'AI context requires requester permission');
  const claims = i.claims.map((c) => ({
    text: nonEmpty(c.text, 'claim text required'),
    sourceRef: nonEmpty(c.sourceRef, 'every AI claim needs a source'),
  }));
  return { mode: 'proposal_only', claims };
}

/** Mobile/Connect sync names device, user and base version; a conflict
 *  is surfaced for a human decision, never resolved silently. */
export function plcMobileSyncDecision(i: {
  deviceId: string; userId: string; baseVersion: number; currentVersion: number;
}): { decision: 'apply' | 'conflict_human_decision'; silentResolve: false } {
  nonEmpty(i.deviceId, 'device required'); nonEmpty(i.userId, 'user required');
  return {
    decision: i.baseVersion === i.currentVersion ? 'apply' : 'conflict_human_decision',
    silentResolve: false,
  };
}

/** External data lands in staging, is verified under a source key, and
 *  never overwrites an approved record; no external write, first release. */
export function plcExternalStagingDecision(i: {
  sourceKey: string; signatureValid: boolean; targetApproved: boolean; writeBack?: boolean;
}): { decision: 'stage_for_review' | 'reject_unverified' | 'propose_diff_only'; externalWrite: false } {
  nonEmpty(i.sourceKey, 'external source key required');
  req(!i.writeBack, 'no external write in the first release');
  if (!i.signatureValid) return { decision: 'reject_unverified', externalWrite: false };
  return { decision: i.targetApproved ? 'propose_diff_only' : 'stage_for_review', externalWrite: false };
}

/* ------------------------------------------------------------------ */
/* PLC-076: Task/Milestone-Sequence, Workflow/Approval relations       */
/* ------------------------------------------------------------------ */

export interface PlcSequenceEdge { from: string; to: string }
/** Sequence graph has no cycles; deleting a relation never deletes its
 *  endpoints; a frozen baseline network is never edited in place. */
export function validatePlcSequenceGraph(i: {
  edges: PlcSequenceEdge[]; baselineFrozen?: boolean; editBaseline?: boolean;
}): { ok: true; endpointsPreservedOnRelationDelete: true } {
  req(!(i.baselineFrozen && i.editBaseline), 'frozen baseline network cannot be edited');
  const adj = new Map<string, string[]>();
  for (const e of i.edges) {
    req(e.from !== e.to, 'sequence self-loop refused');
    adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
  }
  const state = new Map<string, number>();
  const visit = (n: string): void => {
    req(state.get(n) !== 1, 'sequence cycle refused');
    if (state.get(n) === 2) return;
    state.set(n, 1);
    for (const m of adj.get(n) ?? []) visit(m);
    state.set(n, 2);
  };
  for (const n of adj.keys()) visit(n);
  return { ok: true, endpointsPreservedOnRelationDelete: true };
}

/** One active workflow version per purpose; a fixed decision is only
 *  corrected by a later decision, never rewritten. */
export function plcWorkflowVersionGuard(i: {
  activeVersionsForPurpose: number; rewriteDecision?: boolean;
}): { ok: true; correction: 'later_decision_only' } {
  req(i.activeVersionsForPurpose <= 1, 'one active workflow version per purpose');
  req(!i.rewriteDecision, 'a decision is corrected by a later decision, never rewritten');
  return { ok: true, correction: 'later_decision_only' };
}

/* ------------------------------------------------------------------ */
/* PLC-077: Document, Contract, Finance relations                      */
/* ------------------------------------------------------------------ */

/** A document has one current version at its owner; approval pins a
 *  specific version; a legal hold blocks deletion/archival removal. */
export function plcDocumentLink(i: {
  currentVersions: number; pinnedVersion: number; legalHold?: boolean; delete?: boolean;
}): { ok: true; pinnedVersion: number } {
  req(i.currentVersions === 1, 'exactly one current document version');
  req(Number.isInteger(i.pinnedVersion) && i.pinnedVersion > 0, 'approval pins a specific version');
  req(!(i.legalHold && i.delete), 'legal hold blocks deletion');
  return { ok: true, pinnedVersion: i.pinnedVersion };
}

/** Contract allocations never exceed the contract value; amendments are
 *  versioned; a closed contract takes no new commitment. */
export function plcContractAllocation(i: {
  contractValue: number; allocations: number[]; closed?: boolean; newCommitment?: boolean;
}): { ok: true; allocated: number; remaining: number } {
  req(!(i.closed && i.newCommitment), 'closed contract takes no new commitment');
  const allocated = i.allocations.reduce((a, b) => a + b, 0);
  req(allocated <= i.contractValue, 'allocations exceed contract value');
  return { ok: true, allocated, remaining: i.contractValue - allocated };
}

/** Finance: budget is the ceiling, actuals sit under it; a posted entry
 *  is reversed by a reversing entry, never deleted. */
export function plcFinanceEntry(i: {
  budget: number; actual: number; posted?: boolean; delete?: boolean;
}): { ok: true; correction: 'reversing_entry_only' } {
  req(i.actual <= i.budget, 'actual exceeds budget ceiling');
  req(!(i.posted && i.delete), 'posted entry is reversed, never deleted');
  return { ok: true, correction: 'reversing_entry_only' };
}

/* ------------------------------------------------------------------ */
/* PLC-078: Resource, Risk/Issue, QC/NCR, Map relations                */
/* ------------------------------------------------------------------ */

/** Resource assignment checks capacity, skill and calendar, and keeps
 *  the assignment history instead of overwriting it. */
export function plcResourceAssignment(i: {
  capacityHours: number; assignedHours: number; skillMatch: boolean; calendarAvailable: boolean;
}): { ok: true; historyPreserved: true } {
  req(i.assignedHours <= i.capacityHours, 'assignment exceeds capacity');
  req(i.skillMatch, 'skill mismatch');
  req(i.calendarAvailable, 'calendar unavailable');
  return { ok: true, historyPreserved: true };
}

/** A realized risk becomes an Issue linked to the original risk;
 *  closure requires verification, not a status flip. */
export function plcRiskToIssue(i: {
  riskId: string; realized: boolean; closeVerified?: boolean; close?: boolean;
}): { decision: 'create_linked_issue' | 'stay_risk'; originalLink: string } {
  const riskId = nonEmpty(i.riskId, 'risk required');
  req(!(i.close && !i.closeVerified), 'issue closure requires verification');
  return { decision: i.realized ? 'create_linked_issue' : 'stay_risk', originalLink: riskId };
}

/** A critical NCR blocks its gate; a re-inspection is a NEW result,
 *  never an edit of the failed one. */
export function plcQcGateBlock(i: {
  openCriticalNcr: boolean; editFailedResult?: boolean;
}): { gateBlocked: boolean; reinspection: 'new_result_only' } {
  req(!i.editFailedResult, 're-inspection is a new result, never an edit');
  return { gateBlocked: i.openCriticalNcr, reinspection: 'new_result_only' };
}

/** Map geometry follows permission; sensitive geometry stays restricted;
 *  a report takes a snapshot, not a live editable copy. */
export function plcMapSnapshot(i: {
  authorized: boolean; sensitive: boolean; sensitiveAuthorized?: boolean;
}): { decision: 'snapshot' | 'restricted' } {
  req(i.authorized, 'map geometry requires permission');
  if (i.sensitive && !i.sensitiveAuthorized) return { decision: 'restricted' };
  return { decision: 'snapshot' };
}

/** Row/content/baseline/snapshot versions are distinct; an optimistic
 *  lock conflict stops a write over a human edit. */
export function plcVersionGuard(i: {
  expectedRowVersion: number; currentRowVersion: number;
}): { ok: true } {
  req(i.expectedRowVersion === i.currentRowVersion,
    'version conflict: write over a concurrent human edit refused');
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* PLC-081: loop prevention                                            */
/* ------------------------------------------------------------------ */

export interface PlcRuleEdge { ruleId: string; emitsEvent: string; listensTo: string }
/** Rule graph is acyclic, causation depth is bounded, and a rule never
 *  re-triggers itself directly or through a chain. */
export function validatePlcRuleGraph(i: {
  rules: PlcRuleEdge[]; causationDepth: number; maxDepth: number;
}): { ok: true } {
  req(i.causationDepth <= i.maxDepth, 'causation depth limit exceeded');
  for (const r of i.rules) req(r.emitsEvent !== r.listensTo, 'rule self-retrigger refused');
  const edges = i.rules.flatMap((a) => i.rules
    .filter((b) => a.emitsEvent === b.listensTo)
    .map((b) => ({ from: a.ruleId, to: b.ruleId })));
  validatePlcSequenceGraph({ edges });
  return { ok: true };
}

/** Nearby events coalesce and noise is grouped, but a critical event
 *  stays immediate and is never swallowed by a group. */
export function plcCoalesceEvents<T extends { id: string; critical: boolean; groupKey: string }>(
  events: T[],
): { immediate: T[]; groups: Record<string, T[]> } {
  const immediate = events.filter((e) => e.critical);
  const groups: Record<string, T[]> = {};
  for (const e of events.filter((x) => !x.critical)) {
    groups[e.groupKey] = [...(groups[e.groupKey] ?? []), e];
  }
  return { immediate, groups };
}

/* ------------------------------------------------------------------ */
/* PLC-084 / PLC-085: draft and decision triggers                      */
/* ------------------------------------------------------------------ */

/** Draft create/save trigger: children and links come from the template,
 *  autosave coalesces, no external notification, a prior version can be
 *  restored, and gaps are reported — never a silent submit. */
export function plcDraftTriggerPlan(i: {
  templateStageCodes: string[]; gaps: string[]; submit?: boolean;
}): {
  children: string[]; autosave: 'coalesced'; externalNotification: false;
  restorePriorVersion: true; gaps: string[]; submitted: false;
} {
  req(!i.submit, 'draft trigger never submits silently');
  req(i.templateStageCodes.length > 0, 'template stages required');
  return {
    children: [...i.templateStageCodes], autosave: 'coalesced',
    externalNotification: false, restorePriorVersion: true,
    gaps: [...i.gaps], submitted: false,
  };
}

/** Submit/approve/reject/return trigger: the snapshot freezes, one
 *  workflow and one decision start, rejection cancels reservations and
 *  temporary tasks, and approval does NOT activate. */
export function plcSubmitDecisionTriggerPlan(i: {
  action: 'submit' | 'approve' | 'reject' | 'return';
  decisionAlreadyRecorded?: boolean; rejectReason?: string;
}): {
  freezeSnapshot: boolean; startWorkflow: boolean; oneDecision: true;
  cancelReservationsAndTempTasks: boolean; activates: false;
} {
  req(!i.decisionAlreadyRecorded, 'one decision only: duplicate decision refused');
  if (i.action === 'reject' || i.action === 'return') {
    nonEmpty(i.rejectReason, 'reject/return requires a reason');
  }
  return {
    freezeSnapshot: i.action === 'submit',
    startWorkflow: i.action === 'submit',
    oneDecision: true,
    cancelReservationsAndTempTasks: i.action === 'reject',
    activates: false,
  };
}

/* ------------------------------------------------------------------ */
/* PLC-087..091: operational triggers                                  */
/* ------------------------------------------------------------------ */

/** Milestone/task/dependency trigger: one verification, WBS/stage/site
 *  rollups update, the next item opens, a stall blocks, and the critical
 *  path is recomputed — once per root event. */
export function plcMilestoneTaskTriggerPlan(i: {
  rootEventId: string; verified: boolean; stalled?: boolean;
  alreadyProcessedRootEventIds?: string[];
}): {
  dedupeKey: string; updateRollups: string[]; openNext: boolean;
  blocked: boolean; recomputeCriticalPath: true;
} {
  const root = nonEmpty(i.rootEventId, 'root event required');
  req(!(i.alreadyProcessedRootEventIds ?? []).includes(root),
    'duplicate root event: trigger already applied');
  return {
    dedupeKey: `plc-087:${root}`,
    updateRollups: ['wbs', 'stage', 'site'],
    openNext: i.verified && !i.stalled,
    blocked: Boolean(i.stalled),
    recomputeCriticalPath: true,
  };
}

/** Delay/tolerance trigger: one state per entity+cause with hysteresis;
 *  entry notifies once, then only escalation speaks; a forecast breach
 *  escalates BEFORE any commitment is made. */
export function plcToleranceTriggerState(i: {
  entityId: string; cause: string; value: number; enterAt: number; exitAt: number;
  currentlyInBreach: boolean; forecastBreach?: boolean;
}): { state: 'in_breach' | 'clear'; notify: 'entry' | 'escalation_only' | 'none'; stateKey: string } {
  req(i.exitAt < i.enterAt, 'hysteresis exit must sit below entry');
  const inBreach = i.currentlyInBreach ? i.value > i.exitAt : i.value >= i.enterAt;
  return {
    state: inBreach || i.forecastBreach ? 'in_breach' : 'clear',
    notify: !i.currentlyInBreach && (inBreach || i.forecastBreach) ? 'entry'
      : i.currentlyInBreach && inBreach ? 'escalation_only' : 'none',
    stateKey: `plc-088:${nonEmpty(i.entityId, 'entity required')}:${nonEmpty(i.cause, 'cause required')}`,
  };
}

/** Version-change / right-revocation trigger: one current version,
 *  sessions/cache/search/mobile bundles invalidated, work reassigned,
 *  and a revoked right can no longer approve. */
export function plcVersionRevocationPlan(i: {
  currentVersions: number; revokedApproverId?: string; approverId?: string;
}): { invalidate: string[]; reassign: true; approvalAllowed: boolean } {
  req(i.currentVersions === 1, 'exactly one current version');
  return {
    invalidate: ['sessions', 'cache', 'search_index', 'mobile_bundles'],
    reassign: true,
    approvalAllowed: !(i.revokedApproverId && i.revokedApproverId === i.approverId),
  };
}

/** Sync/external/contract/finance/QC/risk trigger: a unique operation,
 *  a replay-safe batch, a reversing entry for posted finance, a critical
 *  NCR blocks, escalation by level+period, no external write. */
export function plcSyncTriggerPlan(i: {
  operationId: string; seenOperationIds?: string[]; openCriticalNcr?: boolean;
  externalWrite?: boolean; escalationLevel: number; escalationPeriodHours: number;
}): {
  decision: 'apply_once' | 'duplicate_noop'; gateBlocked: boolean;
  financeCorrection: 'reversing_entry_only'; externalWrite: false;
  escalation: { level: number; periodHours: number };
} {
  const op = nonEmpty(i.operationId, 'unique operation required');
  req(!i.externalWrite, 'no external write in the first release');
  req(i.escalationLevel >= 0 && i.escalationPeriodHours > 0, 'escalation level/period required');
  return {
    decision: (i.seenOperationIds ?? []).includes(op) ? 'duplicate_noop' : 'apply_once',
    gateBlocked: Boolean(i.openCriticalNcr),
    financeCorrection: 'reversing_entry_only', externalWrite: false,
    escalation: { level: i.escalationLevel, periodHours: i.escalationPeriodHours },
  };
}

/** AI trigger: proposal and action are two separate keys; applying to an
 *  internal draft needs an authorized acknowledgement plus permission and
 *  version checks; rollback is compensating; never external, never an
 *  automatic approval. */
export function plcAiTriggerGuard(i: {
  proposalKey: string; actionKey?: string; authorizedAck?: boolean;
  permissionOk?: boolean; versionOk?: boolean; external?: boolean; autoApprove?: boolean;
}): { decision: 'proposal_only' | 'apply_internal_draft'; rollback: 'compensating' } {
  nonEmpty(i.proposalKey, 'proposal key required');
  req(!i.external, 'AI never executes externally');
  req(!i.autoApprove, 'AI never approves automatically');
  if (!i.actionKey) return { decision: 'proposal_only', rollback: 'compensating' };
  req(i.actionKey !== i.proposalKey, 'proposal and action are two separate keys');
  req(Boolean(i.authorizedAck && i.permissionOk && i.versionOk),
    'applying an AI draft needs authorized ack, permission and version checks');
  return { decision: 'apply_internal_draft', rollback: 'compensating' };
}

/* ------------------------------------------------------------------ */
/* PLC-092..100: full automation                                       */
/* ------------------------------------------------------------------ */

/** Automation creates a PLC draft from an approved request, a template, a
 *  signed external source or a previewed import — no activation, no
 *  duplicate; a similar record gets a link proposal, never a merge. */
export function plcAutomationDraftCreation(i: {
  source: 'approved_request' | 'template' | 'signed_external' | 'previewed_import';
  idempotencyKey: string; seenIdempotencyKeys?: string[];
  similarExistingId?: string; activate?: boolean;
}): { decision: 'create_draft' | 'duplicate_noop' | 'propose_link'; activates: false; merges: false } {
  req(!i.activate, 'automation draft creation never activates');
  const key = nonEmpty(i.idempotencyKey, 'idempotency key required');
  if ((i.seenIdempotencyKeys ?? []).includes(key)) {
    return { decision: 'duplicate_noop', activates: false, merges: false };
  }
  if (i.similarExistingId) return { decision: 'propose_link', activates: false, merges: false };
  return { decision: 'create_draft', activates: false, merges: false };
}

/** Fill/propose automation reports gaps, contradictions, source conflicts
 *  and readiness with source+confidence; no value is official before an
 *  authorized human accepts it. */
export function plcAutomationFillProposal(i: {
  fields: Array<{ field: string; value: unknown; source: string; confidence: number }>;
  contradictions: string[]; sourceConflicts: string[]; gaps: string[];
  humanAcceptedBy?: string; humanAuthorized?: boolean;
}): { official: boolean; proposals: number; gaps: string[]; contradictions: string[]; sourceConflicts: string[]; ready: boolean } {
  for (const f of i.fields) {
    nonEmpty(f.source, 'every proposed value needs a source');
    req(f.confidence >= 0 && f.confidence <= 1, 'confidence must be within 0..1');
  }
  const official = Boolean(i.humanAcceptedBy && i.humanAuthorized);
  return {
    official, proposals: i.fields.length, gaps: [...i.gaps],
    contradictions: [...i.contradictions], sourceConflicts: [...i.sourceConflicts],
    ready: i.gaps.length === 0 && i.contradictions.length === 0 && i.sourceConflicts.length === 0,
  };
}

export const PLC_GENERATED_KINDS = [
  'stage', 'gate', 'milestone', 'wbs', 'task', 'sequence', 'workflow',
  'risk_draft', 'decision_draft', 'document_draft', 'meeting_draft',
  'follow_up', 'linked_report',
] as const;
/** Generation automation builds linked drafts of every PLC kind, with an
 *  impact preview before any impactful save. */
export function plcAutomationGenerationPlan(i: {
  kinds: string[]; impactfulSave?: boolean; impactPreviewed?: boolean;
}): { kinds: string[]; draftOnly: true; impactPreviewRequired: boolean } {
  for (const k of i.kinds) {
    req((PLC_GENERATED_KINDS as readonly string[]).includes(k), `unknown generated kind: ${k}`);
  }
  req(!(i.impactfulSave && !i.impactPreviewed),
    'impact preview required before an impactful save');
  return { kinds: [...i.kinds], draftOnly: true, impactPreviewRequired: Boolean(i.impactfulSave) };
}

/** Approval routing automation: matrix + quorum, frozen version,
 *  delegation and substitutes, reminder then escalation; rejection needs
 *  a reason; approval never activates; activation is atomic and is
 *  reversed only by a decision. */
export function plcApprovalRoutingPlan(i: {
  quorum: number; approverIds: string[]; versionFrozen: boolean;
  rejectReason?: string; action: 'route' | 'reject' | 'activate';
  activationDecisionId?: string;
}): {
  routeTo: string[]; reminderThenEscalation: true; approvalActivates: false;
  activation: 'atomic_reversible_by_decision' | 'not_requested';
} {
  req(i.versionFrozen, 'approval routes against a frozen version');
  req(i.quorum >= 1 && i.quorum <= i.approverIds.length, 'quorum must fit the approver matrix');
  if (i.action === 'reject') nonEmpty(i.rejectReason, 'rejection requires a reason');
  if (i.action === 'activate') nonEmpty(i.activationDecisionId, 'activation needs its own decision');
  return {
    routeTo: [...i.approverIds], reminderThenEscalation: true, approvalActivates: false,
    activation: i.action === 'activate' ? 'atomic_reversible_by_decision' : 'not_requested',
  };
}

/** Gate-readiness automation: readiness comes from valid evidence; the
 *  transition is proposed, or a low-risk operational step runs by setting
 *  only after the required decision; a conditional pass needs an
 *  exception; evidence/exception expiry alerts; stage close is a checklist. */
export function plcGateReadinessPlan(i: {
  validEvidence: number; requiredEvidence: number; decisionRecorded: boolean;
  lowRiskStepBySetting?: boolean; conditionalPass?: boolean; exceptionId?: string;
  expiringEvidenceOrException?: boolean;
}): {
  ready: boolean; transition: 'proposed' | 'low_risk_step' | 'blocked';
  expiryAlert: boolean; closeChecklistRequired: true;
} {
  const ready = i.validEvidence >= i.requiredEvidence;
  if (i.conditionalPass) nonEmpty(i.exceptionId, 'conditional pass requires an exception');
  const transition = !ready && !i.conditionalPass ? 'blocked'
    : i.lowRiskStepBySetting && i.decisionRecorded ? 'low_risk_step' : 'proposed';
  return {
    ready, transition,
    expiryAlert: Boolean(i.expiringEvidenceOrException),
    closeChecklistRequired: true,
  };
}

/** Follow-up automation creates tasks, follow-ups, notifications and
 *  reports on stage/milestone/gate/decision/due-date activation — each
 *  with an owner and an SLA, deduplicated, noise grouped. */
export function plcFollowUpAutomationPlan(i: {
  trigger: 'stage' | 'milestone' | 'gate' | 'decision' | 'due_date';
  rootEventId: string; ownerId: string; slaHours: number;
  seenRootEventIds?: string[];
}): { decision: 'create' | 'duplicate_noop'; creates: string[]; ownerId: string; slaHours: number; groupNoise: true } {
  const root = nonEmpty(i.rootEventId, 'root event required');
  req(i.slaHours > 0, 'SLA required');
  return {
    decision: (i.seenRootEventIds ?? []).includes(root) ? 'duplicate_noop' : 'create',
    creates: ['task', 'follow_up', 'notification', 'report'],
    ownerId: nonEmpty(i.ownerId, 'owner required'), slaHours: i.slaHours, groupNoise: true,
  };
}

/** Anomaly automation detects delay and effort/cost/duration/risk/
 *  dependency overruns and repeated patterns, and drafts a remediation —
 *  it never changes a baseline and never decides silently. */
export function plcAnomalyDetectionPlan(i: {
  signals: Array<'delay' | 'effort' | 'cost' | 'duration' | 'risk' | 'dependency' | 'repeated_pattern'>;
  changeBaseline?: boolean; silentDecision?: boolean;
}): { detected: string[]; remediation: 'draft_only'; baselineChanged: false } {
  req(!i.changeBaseline, 'anomaly automation never changes a baseline');
  req(!i.silentDecision, 'anomaly automation never decides silently');
  return { detected: [...new Set(i.signals)], remediation: 'draft_only', baselineChanged: false };
}

/** Reschedule/redistribution automation works in scenarios showing
 *  critical-path, capacity and skill impact; a low-risk execution needs
 *  permission and a rollback; a hard constraint stops and escalates. */
export function plcReschedulePlan(i: {
  scenarios: Array<{ id: string; criticalPathDeltaDays: number; capacityOk: boolean; skillOk: boolean; hardConstraintHit?: boolean }>;
  executeScenarioId?: string; permissionOk?: boolean; rollbackReady?: boolean;
}): { decision: 'scenarios_only' | 'execute_low_risk' | 'stop_and_escalate'; scenarioIds: string[] } {
  req(i.scenarios.length > 0, 'at least one scenario required');
  const chosen = i.scenarios.find((s) => s.id === i.executeScenarioId);
  if (i.executeScenarioId) {
    req(Boolean(chosen), 'chosen scenario not found');
    if (chosen?.hardConstraintHit || !chosen?.capacityOk || !chosen?.skillOk) {
      return { decision: 'stop_and_escalate', scenarioIds: i.scenarios.map((s) => s.id) };
    }
    req(Boolean(i.permissionOk && i.rollbackReady),
      'low-risk execution needs permission and a ready rollback');
    return { decision: 'execute_low_risk', scenarioIds: i.scenarios.map((s) => s.id) };
  }
  return { decision: 'scenarios_only', scenarioIds: i.scenarios.map((s) => s.id) };
}

/** External sync automation: signed, idempotency-keyed, bounded retry,
 *  conflicts decided by a human, an outage pauses only the affected rule,
 *  and an impactful external write stays out of the first release. */
export function plcExternalSyncPlan(i: {
  signed: boolean; idempotencyKey: string; attempt: number; maxAttempts: number;
  conflict?: boolean; outage?: boolean; impactfulWrite?: boolean;
}): {
  decision: 'sync' | 'retry_bounded' | 'human_conflict' | 'pause_affected_rule_only' | 'reject_unsigned';
  externalImpactfulWrite: false;
} {
  nonEmpty(i.idempotencyKey, 'idempotency key required');
  req(!i.impactfulWrite, 'impactful external write is out of the first release');
  if (!i.signed) return { decision: 'reject_unsigned', externalImpactfulWrite: false };
  if (i.conflict) return { decision: 'human_conflict', externalImpactfulWrite: false };
  if (i.outage) return { decision: 'pause_affected_rule_only', externalImpactfulWrite: false };
  req(i.attempt <= i.maxAttempts, 'bounded retry exhausted');
  return {
    decision: i.attempt > 1 ? 'retry_bounded' : 'sync',
    externalImpactfulWrite: false,
  };
}

/* ------------------------------------------------------------------ */
/* PLC-102..105: rule governance                                       */
/* ------------------------------------------------------------------ */

/** A rule is approved with creator/approver separation, approval is
 *  separate from activation, activation is staged pilot -> limited ->
 *  full, and expansion stops at the error limit. */
export function plcRuleActivationPlan(i: {
  creatorId: string; approverId?: string; stage: 'pilot' | 'limited' | 'full';
  errorRate: number; errorLimit: number; activate?: boolean;
}): { decision: 'approved_not_active' | 'activate_stage' | 'stop_expansion'; stage: string } {
  if (i.approverId) req(i.approverId !== i.creatorId, 'creator cannot approve own rule');
  if (i.errorRate >= i.errorLimit) return { decision: 'stop_expansion', stage: i.stage };
  if (!i.activate) return { decision: 'approved_not_active', stage: i.stage };
  req(Boolean(i.approverId), 'activation requires a prior separate approval');
  return { decision: 'activate_stage', stage: i.stage };
}

/** A high-risk automation action becomes an approval request with a
 *  summary, impact, alternatives and a deadline; an expired deadline is
 *  neither approval nor execution. */
export function plcHighRiskApprovalRequest(i: {
  summary: string; impact: string; alternatives: string[]; deadlineIso: string;
  nowIso: string; approvedBy?: string;
}): { decision: 'awaiting_approval' | 'expired_not_approved' | 'approved'; executesOnExpiry: false } {
  nonEmpty(i.summary, 'summary required'); nonEmpty(i.impact, 'impact required');
  req(i.alternatives.length > 0, 'alternatives required');
  if (i.approvedBy) return { decision: 'approved', executesOnExpiry: false };
  return {
    decision: i.nowIso > i.deadlineIso ? 'expired_not_approved' : 'awaiting_approval',
    executesOnExpiry: false,
  };
}

/** Duplicate/loop/noise prevention with rate and AI/sync cost limits per
 *  project, user and rule; an anomaly suspends the rule and notifies its
 *  owner instead of running on. */
export function plcAutomationLimits(i: {
  projectId: string; userId: string; ruleId: string;
  usedInWindow: number; limitInWindow: number; costUsed: number; costLimit: number;
  anomaly?: boolean;
}): { decision: 'allow' | 'rate_limited' | 'cost_limited' | 'suspend_and_notify_owner'; limitKey: string } {
  const limitKey = ['plc-limit', nonEmpty(i.projectId, 'project required'),
    nonEmpty(i.userId, 'user required'), nonEmpty(i.ruleId, 'rule required')].join(':');
  if (i.anomaly) return { decision: 'suspend_and_notify_owner', limitKey };
  if (i.usedInWindow >= i.limitInWindow) return { decision: 'rate_limited', limitKey };
  if (i.costUsed >= i.costLimit) return { decision: 'cost_limited', limitKey };
  return { decision: 'allow', limitKey };
}

/** Emergency stop at system/project/type/rule scope, with a full audit,
 *  rollback/compensation/Saga for partial failure, and a periodic review
 *  of usage, failure, cost and value. */
export function plcEmergencyStopPlan(i: {
  scope: 'system' | 'project' | 'type' | 'rule'; scopeId?: string;
  partialFailure?: boolean; reason: string;
}): {
  stopped: true; scope: string; audit: 'full';
  recovery: Array<'rollback' | 'compensation' | 'saga'>;
  periodicReview: string[];
} {
  nonEmpty(i.reason, 'emergency stop reason required');
  if (i.scope !== 'system') nonEmpty(i.scopeId, 'scoped stop needs its scope id');
  return {
    stopped: true, scope: i.scope, audit: 'full',
    recovery: i.partialFailure ? ['rollback', 'compensation', 'saga'] : ['rollback'],
    periodicReview: ['usage', 'failure', 'cost', 'value'],
  };
}
