/**
 * Project Life Cycle (PLC) relations wiring — PLC-074..PLC-078
 * (carrier #3916, the PLC core/automation carrier).
 *
 * The pure rules already live in plc-relations-automation.ts
 * (PLC-074..078); they had no API surface. This module composes them,
 * compute-only: every door returns a plan/decision and writes nothing.
 * Execution stays with the one existing door per concern (Report
 * Center, search index, the central notification unit, audit, Ask,
 * Connect/mobile sync, WBS/Sequence, workflow/approval, documents,
 * contracts, finance, resources, risk, QC, maps) — no parallel
 * engine, no second relation store (Instinct binding notes honoured:
 * one owner per entity, typed links only, no free-text relation).
 *
 * Guards encoded by the composed rules, not merely documented:
 * - a report definition, its result and its export are separate
 *   permissions; search hides unauthorized/tombstoned hits before
 *   display and before counting; one notification per recipient +
 *   root event + channel + template; audit is append-only;
 * - AI context is proposal-only under the requester's permission and
 *   every claim carries a source; a mobile conflict is a human
 *   decision, never silently resolved; external data stages and
 *   proposes, never writes back and never overwrites an approved
 *   record;
 * - Sequence graphs are acyclic, deleting a relation never deletes
 *   its endpoints, a frozen baseline network is never edited, one
 *   active workflow version per purpose, a decision is corrected by
 *   a later decision only;
 * - one current document version, approval pins a version, legal
 *   hold blocks deletion; contract allocations never exceed value
 *   and a closed contract takes no new commitment; a posted finance
 *   entry is reversed, never deleted;
 * - resource capacity/skill/calendar are checked with history kept;
 *   a realized risk becomes a linked issue closed only by
 *   verification; a critical NCR blocks its gate and re-inspection
 *   is a new result; sensitive map geometry stays restricted; a
 *   version conflict stops a write over a human edit.
 */

import {
  PLC_RELATIONS_AUTOMATION_ITEMS,
  plcAiContextGuard,
  plcAuditEntry,
  plcContractAllocation,
  plcDocumentLink,
  plcExternalStagingDecision,
  plcFinanceEntry,
  plcMapSnapshot,
  plcMobileSyncDecision,
  plcNotificationKey,
  plcQcGateBlock,
  plcReportAccess,
  plcResourceAssignment,
  plcRiskToIssue,
  plcSearchVisibility,
  plcVersionGuard,
  plcWorkflowVersionGuard,
  validatePlcRelationLink,
  validatePlcSequenceGraph,
} from './plc-relations-automation';

/** Every item in this slice, in order: PLC-074..PLC-078 (5 items). */
export const PLC_RELATIONS_ITEMS = Array.from(
  { length: 5 },
  (_, i) => `PLC-${String(74 + i).padStart(3, '0')}`,
);

function req(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}
function need<T>(v: T | undefined, field: string): T {
  req(v !== undefined, `${field} is required for this operation`);
  return v as T;
}

/** GET /pmo/plc/relations — the numbered relations reference. */
export function plcRelationsCatalogue() {
  return {
    items: [...PLC_RELATIONS_ITEMS],
    itemRules: Object.fromEntries(
      PLC_RELATIONS_ITEMS.map((id) => [id, PLC_RELATIONS_AUTOMATION_ITEMS[id]]),
    ),
    owners: {
      reportDashboardSearchNotificationAudit: 'existing Report Center / search / central notification unit / audit doors',
      aiMobileExternal: 'existing Ask / Connect-mobile sync / external staging doors',
      sequenceWorkflow: 'existing WBS-Sequence / workflow-approval doors',
      documentContractFinance: 'existing document / contract / finance doors',
      resourceRiskQcMap: 'existing resource / risk / QC / map doors',
    },
    guards: {
      typedLinksOnlyNoFreeText: true,
      crossProjectOrStageRelationRefused: true,
      definitionIsNotResult: true,
      searchHidesBeforeDisplayAndCount: true,
      oneNotificationPerRecipientRootChannelTemplate: true,
      auditAppendOnly: true,
      aiProposalOnlyWithSources: true,
      mobileConflictIsHumanDecision: true,
      noExternalWriteInFirstRelease: true,
      sequenceAcyclicEndpointsPreserved: true,
      frozenBaselineNeverEdited: true,
      legalHoldBlocksDeletion: true,
      postedEntryReversedNeverDeleted: true,
      criticalNcrBlocksGate: true,
      parallelEngine: false,
      secondRelationStore: false,
      writes: false,
    },
    doors: ['GET /pmo/plc/relations', 'POST /pmo/plc/relations/plan'],
  };
}

export type PlcRelationsOperation =
  | 'report_access' | 'search_visibility' | 'notification_key'
  | 'audit_entry' | 'relation_link'
  | 'ai_context' | 'mobile_sync' | 'external_staging'
  | 'sequence_graph' | 'workflow_version'
  | 'document_link' | 'contract_allocation' | 'finance_entry'
  | 'resource_assignment' | 'risk_to_issue' | 'qc_gate'
  | 'map_snapshot' | 'version_guard';

export interface PlcRelationsPlanInput {
  operation: PlcRelationsOperation;
  // PLC-074
  canViewDefinition?: boolean;
  canGenerate?: boolean;
  canViewResult?: boolean;
  canExport?: boolean;
  hits?: Array<{ id: string; authorized: boolean; tombstoned: boolean }>;
  recipientId?: string;
  rootEventId?: string;
  channel?: string;
  templateCode?: string;
  seenNotificationKeys?: string[];
  entityId?: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
  correlationId?: string;
  auditOperation?: 'append' | 'edit' | 'delete';
  fromProjectId?: string;
  toProjectId?: string;
  fromStageId?: string;
  toStageId?: string;
  fromAuthorized?: boolean;
  toAuthorized?: boolean;
  pinnedVersion?: number;
  relationType?: string;
  // PLC-075
  requesterAuthorized?: boolean;
  claims?: Array<{ text: string; sourceRef?: string }>;
  deviceId?: string;
  userId?: string;
  baseVersion?: number;
  currentVersion?: number;
  sourceKey?: string;
  signatureValid?: boolean;
  targetApproved?: boolean;
  writeBack?: boolean;
  // PLC-076
  edges?: Array<{ from: string; to: string }>;
  baselineFrozen?: boolean;
  editBaseline?: boolean;
  activeVersionsForPurpose?: number;
  rewriteDecision?: boolean;
  // PLC-077
  currentVersions?: number;
  legalHold?: boolean;
  deleteRecord?: boolean;
  contractValue?: number;
  allocations?: number[];
  closed?: boolean;
  newCommitment?: boolean;
  budget?: number;
  actual?: number;
  posted?: boolean;
  // PLC-078
  capacityHours?: number;
  assignedHours?: number;
  skillMatch?: boolean;
  calendarAvailable?: boolean;
  riskId?: string;
  realized?: boolean;
  closeVerified?: boolean;
  close?: boolean;
  openCriticalNcr?: boolean;
  editFailedResult?: boolean;
  authorized?: boolean;
  sensitive?: boolean;
  sensitiveAuthorized?: boolean;
  expectedRowVersion?: number;
  currentRowVersion?: number;
}

const OPERATION_ITEM: Record<PlcRelationsOperation, string> = {
  report_access: 'PLC-074',
  search_visibility: 'PLC-074',
  notification_key: 'PLC-074',
  audit_entry: 'PLC-074',
  relation_link: 'PLC-074',
  ai_context: 'PLC-075',
  mobile_sync: 'PLC-075',
  external_staging: 'PLC-075',
  sequence_graph: 'PLC-076',
  workflow_version: 'PLC-076',
  document_link: 'PLC-077',
  contract_allocation: 'PLC-077',
  finance_entry: 'PLC-077',
  resource_assignment: 'PLC-078',
  risk_to_issue: 'PLC-078',
  qc_gate: 'PLC-078',
  map_snapshot: 'PLC-078',
  version_guard: 'PLC-078',
};

/**
 * POST /pmo/plc/relations/plan — PLC-074..PLC-078, compute-only.
 * Plan subjects in the body are never authority: the caller right is
 * read live by the service before this runs, and nothing is written.
 */
export function plcRelationsPlan(i: PlcRelationsPlanInput) {
  const item = OPERATION_ITEM[i.operation];
  req(item !== undefined, `unknown relations operation ${String(i.operation)}`);
  let decision: unknown;
  switch (i.operation) {
    case 'report_access':
      decision = plcReportAccess({
        canViewDefinition: need(i.canViewDefinition, 'canViewDefinition'),
        canGenerate: need(i.canGenerate, 'canGenerate'),
        canViewResult: need(i.canViewResult, 'canViewResult'),
        canExport: need(i.canExport, 'canExport'),
      });
      break;
    case 'search_visibility':
      decision = plcSearchVisibility(need(i.hits, 'hits'));
      break;
    case 'notification_key': {
      const key = plcNotificationKey({
        recipientId: need(i.recipientId, 'recipientId'),
        rootEventId: need(i.rootEventId, 'rootEventId'),
        channel: need(i.channel, 'channel'),
        templateCode: need(i.templateCode, 'templateCode'),
      });
      decision = {
        notificationKey: key,
        decision: (i.seenNotificationKeys ?? []).includes(key)
          ? 'duplicate_no_second_send'
          : 'send_once',
      };
      break;
    }
    case 'audit_entry':
      decision = plcAuditEntry({
        entityId: need(i.entityId, 'entityId'),
        before: i.before ?? null,
        after: i.after ?? null,
        reason: need(i.reason, 'reason'),
        correlationId: need(i.correlationId, 'correlationId'),
        operation: i.auditOperation,
      });
      break;
    case 'relation_link':
      decision = validatePlcRelationLink({
        fromProjectId: need(i.fromProjectId, 'fromProjectId'),
        toProjectId: need(i.toProjectId, 'toProjectId'),
        fromStageId: i.fromStageId,
        toStageId: i.toStageId,
        fromAuthorized: need(i.fromAuthorized, 'fromAuthorized'),
        toAuthorized: need(i.toAuthorized, 'toAuthorized'),
        pinnedVersion: i.pinnedVersion,
        relationType: need(i.relationType, 'relationType'),
      });
      break;
    case 'ai_context':
      decision = plcAiContextGuard({
        requesterAuthorized: need(i.requesterAuthorized, 'requesterAuthorized'),
        claims: need(i.claims, 'claims'),
      });
      break;
    case 'mobile_sync':
      decision = plcMobileSyncDecision({
        deviceId: need(i.deviceId, 'deviceId'),
        userId: need(i.userId, 'userId'),
        baseVersion: need(i.baseVersion, 'baseVersion'),
        currentVersion: need(i.currentVersion, 'currentVersion'),
      });
      break;
    case 'external_staging':
      decision = plcExternalStagingDecision({
        sourceKey: need(i.sourceKey, 'sourceKey'),
        signatureValid: need(i.signatureValid, 'signatureValid'),
        targetApproved: need(i.targetApproved, 'targetApproved'),
        writeBack: i.writeBack,
      });
      break;
    case 'sequence_graph':
      decision = validatePlcSequenceGraph({
        edges: need(i.edges, 'edges'),
        baselineFrozen: i.baselineFrozen,
        editBaseline: i.editBaseline,
      });
      break;
    case 'workflow_version':
      decision = plcWorkflowVersionGuard({
        activeVersionsForPurpose: need(i.activeVersionsForPurpose, 'activeVersionsForPurpose'),
        rewriteDecision: i.rewriteDecision,
      });
      break;
    case 'document_link':
      decision = plcDocumentLink({
        currentVersions: need(i.currentVersions, 'currentVersions'),
        pinnedVersion: need(i.pinnedVersion, 'pinnedVersion'),
        legalHold: i.legalHold,
        delete: i.deleteRecord,
      });
      break;
    case 'contract_allocation':
      decision = plcContractAllocation({
        contractValue: need(i.contractValue, 'contractValue'),
        allocations: need(i.allocations, 'allocations'),
        closed: i.closed,
        newCommitment: i.newCommitment,
      });
      break;
    case 'finance_entry':
      decision = plcFinanceEntry({
        budget: need(i.budget, 'budget'),
        actual: need(i.actual, 'actual'),
        posted: i.posted,
        delete: i.deleteRecord,
      });
      break;
    case 'resource_assignment':
      decision = plcResourceAssignment({
        capacityHours: need(i.capacityHours, 'capacityHours'),
        assignedHours: need(i.assignedHours, 'assignedHours'),
        skillMatch: need(i.skillMatch, 'skillMatch'),
        calendarAvailable: need(i.calendarAvailable, 'calendarAvailable'),
      });
      break;
    case 'risk_to_issue':
      decision = plcRiskToIssue({
        riskId: need(i.riskId, 'riskId'),
        realized: need(i.realized, 'realized'),
        closeVerified: i.closeVerified,
        close: i.close,
      });
      break;
    case 'qc_gate':
      decision = plcQcGateBlock({
        openCriticalNcr: need(i.openCriticalNcr, 'openCriticalNcr'),
        editFailedResult: i.editFailedResult,
      });
      break;
    case 'map_snapshot':
      decision = plcMapSnapshot({
        authorized: need(i.authorized, 'authorized'),
        sensitive: need(i.sensitive, 'sensitive'),
        sensitiveAuthorized: i.sensitiveAuthorized,
      });
      break;
    case 'version_guard':
      decision = plcVersionGuard({
        expectedRowVersion: need(i.expectedRowVersion, 'expectedRowVersion'),
        currentRowVersion: need(i.currentRowVersion, 'currentRowVersion'),
      });
      break;
  }
  return { item, operation: i.operation, decision, writes: false };
}
