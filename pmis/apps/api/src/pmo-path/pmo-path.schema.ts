import { z } from "zod";
import { uuidSchema } from "../common/zod";

/** PMO path and automation (contract 0.15.9670, migrations 9670-9677). The database checks the same rules again, so a delegate gets exactly what was delegated. */

const reason = z.string().trim().min(3).max(1000);
const nameEn = z.string().trim().min(1).max(200);
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const demandAcceptSchema = z
  .object({
    reason,
    funding_amount: z.number().min(0),
  })
  .strict();

export const automationRegisterSchema = z
  .object({
    reason,
    kind: z.enum(["gate_decided", "demand_accepted"]),
    code: z
      .string()
      .trim()
      .regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
    name_en: nameEn,
    name_ar: z.string().trim().min(1).max(200),
    actions: z
      .array(
        z
          .object({
            type: z.literal("notify"),
            audience: z.object({ type: z.enum(["system_admin", "explicit"]) }).strict(),
            title_en: z.string().trim().min(1).max(200),
            title_ar: z.string().trim().min(1).max(200),
            body_en: z.string().trim().min(1).max(2000),
            body_ar: z.string().trim().min(1).max(2000),
            link: z.string().trim().min(1).max(500).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(10),
  })
  .strict();

export const automationEnableSchema = z
  .object({
    reason,
    enabled: z.boolean(),
  })
  .strict();

export const automationEmitSchema = z
  .object({
    kind: z.enum(["gate_decided", "demand_accepted"]),
    subject: z.record(z.string(), z.unknown()),
  })
  .strict();

export const portfolioReviewDecideSchema = z
  .object({
    outcome: z.enum(["approved", "approved_with_conditions", "rejected", "deferred"]),
    rationale: z.string().trim().min(10).max(2000),
    conditions: z.string().trim().min(1).max(2000).nullable().optional(),
  })
  .strict();

export const tickEnableSchema = z
  .object({
    reason,
    enabled: z.boolean(),
  })
  .strict();

export const gateDueSchema = z
  .object({
    reason,
    gate_key: z.string().trim().min(1).max(100),
    subject_kind: z.enum(["project", "site"]),
    subject_id: uuidSchema,
    due_date: dateString,
  })
  .strict();

export const boardSaveSchema = z
  .object({
    reason,
    user_id: uuidSchema,
    seat: z.enum(["chair", "member"]),
  })
  .strict();

export const boardRemoveSchema = z
  .object({
    reason,
    user_id: uuidSchema,
  })
  .strict();

export const maturityAssessSchema = z
  .object({
    reason,
    subject_kind: z.enum(["project", "site"]),
    subject_id: uuidSchema,
    level: z.number().int().min(1).max(5),
    note: z.string().trim().min(3).max(2000),
    evidence: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export const settlementSettleSchema = z
  .object({
    reason,
    amount: z.number().positive(),
    currency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/),
  })
  .strict();

export const executionCompleteSchema = z
  .object({
    reason,
  })
  .strict();

const pmoPathSection = (shape: Record<string, z.ZodTypeAny>) =>
  z.object(shape).strict().partial().optional();

export const pmoPathSettingsPutSchema = z
  .object({
    reason,
    demand: pmoPathSection({
      intake_max_open_per_site: z.number().int().min(1).max(50),
      auto_create: z.boolean(),
      dedup_window_days: z.number().int().min(0).max(365),
    }),
    gates: pmoPathSection({
      notify_on_decision: z.boolean(),
      due_default_days: z.number().int().min(1).max(90),
      late_threshold_days: z.number().int().min(1).max(30),
      kill_requires_manual_execution: z.boolean(),
    }),
    automation: pmoPathSection({
      enabled: z.boolean(),
    }),
    ticks: z
      .object({
        contract: pmoPathSection({
          notice_days: z.number().int().min(1).max(365),
          auto_terminate_expired: z.boolean(),
        }),
        portfolio_review: pmoPathSection({
          cadence_days: z.number().int().min(7).max(365),
          notice_days: z.number().int().min(0).max(90),
          escalation_days: z.number().int().min(0).max(90),
          notify_board: z.boolean(),
          include_benefits: z.boolean(),
          include_gates: z.boolean(),
          include_finance: z.boolean(),
          include_demands: z.boolean(),
        }),
      })
      .strict()
      .partial()
      .optional(),
    governance: pmoPathSection({
      board_seat_default: z.enum(["chair", "member"]),
    }),
    approvals: pmoPathSection({
      pmo_areas_enabled: z.boolean(),
    }),
  })
  .strict();

/* PLC-001..PLC-016 template/reference previews (carrier #3916).
   Compute-only bodies: no scope, permission, tenant or user field is
   accepted, so none can be forged; the caller right is read live. */
const plcStageSchema = z.object({
  code: z.string().trim().regex(/^[a-z][a-z0-9_]{1,60}$/),
  nameEn: z.string().trim().min(1).max(200),
  nameAr: z.string().trim().min(1).max(200),
  entryEvidence: z.array(z.string().trim().min(1).max(100)).max(32),
  exitEvidence: z.array(z.string().trim().min(1).max(100)).max(32),
  gateKey: z.string().trim().min(1).max(100),
  ownerRole: z.string().trim().min(1).max(100),
  mandatory: z.boolean(),
}).strict();

export const plcTemplatePreviewSchema = z.object({
  mirror_preview: z.record(z.string(), z.unknown()).optional(),
  operation: z.enum(["preview", "copy", "import", "export"]),
  checksum_verified: z.boolean(),
  auto_publish: z.boolean(),
  auto_activate: z.boolean(),
  sections: z.record(z.string(), z.unknown()).optional(),
  practice: z.object({
    source: z.enum(["pmi_pmbok", "prince2", "telecom_template"]),
    label: z.string().trim().min(1).max(200),
    claims_compliance_or_certification: z.boolean(),
    process_group_used_as_stage: z.boolean(),
    telecom_template_attributed_to_source: z.boolean(),
  }).strict().optional(),
  concept_checks: z.array(z.object({
    kind: z.string().trim().min(1).max(60),
    used_as: z.string().trim().min(1).max(60),
  }).strict()).max(16).optional(),
  version_edit: z.object({
    current_version: z.number().int().min(1),
    current_state: z.enum(["draft", "in_review", "approved_unpublished", "published", "suspended_for_new", "archived"]),
    proposed_version: z.number().int().min(1),
    impact_class: z.enum(["editorial", "minor", "major"]),
    change_description: z.string().trim().min(3).max(1000),
    diff_previewed: z.boolean(),
    payload: z.unknown(),
  }).strict().optional(),
  transition: z.object({
    from: z.enum(["draft", "in_review", "approved_unpublished", "published", "suspended_for_new", "archived"]),
    to: z.enum(["draft", "in_review", "approved_unpublished", "published", "suspended_for_new", "archived"]),
  }).strict().optional(),
  milestone_claim: z.object({
    satisfied_milestone: z.string().trim().min(1).max(60),
    claimed_milestone: z.string().trim().min(1).max(60),
  }).strict().optional(),
}).strict();

export const plcProjectCopyPreviewSchema = z.object({
  project_id: uuidSchema,
  created_by: uuidSchema,
  template: z.object({
    code: z.string().trim().min(1).max(100),
    version: z.number().int().min(1),
    status: z.enum(["draft", "published", "retired"]),
    stages: z.array(plcStageSchema).min(1).max(64),
  }).strict(),
  copy_stages: z.array(plcStageSchema).min(1).max(64).optional(),
  customisation: z.object({
    before_approval: z.boolean(),
    explicitly_permitted: z.boolean(),
    adds_optional: z.array(z.string().trim().min(1).max(100)).max(64),
    disables_optional: z.array(z.string().trim().min(1).max(100)).max(64),
    reorders: z.boolean(),
    removes_mandatory: z.array(z.string().trim().min(1).max(100)).max(64),
    quorum: z.number().min(0).max(1000),
    quorum_floor: z.number().min(0).max(1000),
    tolerance_cap: z.number().min(0),
    tolerance_floor: z.number().min(0),
    governance_floor_breached: z.boolean(),
  }).strict(),
  material_reasons: z.record(z.string(), z.string().trim().min(3).max(1000)),
  settings: z.array(z.object({
    category: z.string().trim().min(1).max(100),
    values: z.array(z.object({
      level: z.enum(["system", "organisation", "portfolio", "project_type", "project", "stage", "wbs_package", "record_type"]),
      source: z.string().trim().min(1).max(200),
      value: z.unknown(),
      locked: z.boolean().optional(),
      precedence: z.number().int().min(0).max(1000).optional(),
    }).strict()).min(1).max(16),
  }).strict()).max(32),
  submitted_by: uuidSchema,
  submitted_at: z.string().trim().min(10).max(40),
  migration: z.object({
    previewed_impact: z.boolean(),
    approved: z.boolean(),
    element_mapping: z.array(z.object({
      from: z.string().trim().min(1).max(100),
      to: z.string().trim().min(1).max(100),
    }).strict()).max(256),
    unmapped_elements: z.array(z.string().trim().min(1).max(100)).max(256),
    previous_version_retained: z.boolean(),
    revalidated: z.boolean(),
  }).strict().optional(),
  scope_units: z.array(z.object({
    kind: z.enum(["site", "wave", "package"]),
    project_id: uuidSchema,
    plan_project_id: uuidSchema,
    has_parallel_lifecycle: z.boolean(),
    progress_differs_within_stage: z.boolean(),
    settings_allow_divergent_progress: z.boolean(),
    gates_respected: z.boolean(),
  }).strict()).max(256).optional(),
  // Optional task/milestone binding judged against this same copy preview:
  // one stage of the copy, one WBS package of the same project.
  assignment: z.object({
    stage_code: z.string().trim().min(1).max(80),
    wbs_package_id: uuidSchema,
    wbs_package_project_id: uuidSchema,
    kind: z.enum(["task", "milestone"]),
    milestone_kind: z.enum(["operational_go_live", "technical_acceptance", "other"]).optional(),
  }).strict().optional(),
  // Optional activation facts judged against this same copy preview;
  // approval is not activation and nothing here activates the project.
  activation: z.object({
    owner_assigned: z.boolean(), wbs_linked: z.boolean(),
    gate_decision_recorded: z.boolean(),
  }).strict().optional(),
}).strict();

/** Approval of the PLC project copy (migration 12416): the preview body plus the approval reason. The Site Hub definition is never in the body: the server reads the live ui.features site_hub names, pins them into the copy and stores the pin; the approver is the signed-in actor, never a body field. */
export const plcProjectCopyApproveSchema = plcProjectCopyPreviewSchema.extend({
  reason: z.string().trim().min(3).max(1000),
}).strict();

/* PLC-079..PLC-105 trigger/automation plans (carrier #3916).
   Compute-only bodies: no scope, permission, tenant or user-right
   field is accepted, so none can be forged; the caller right is
   read live. Ids inside a plan are plan subjects, never authority. */
const plcStr = z.string().trim().min(1).max(200);
const plcStrs = z.array(plcStr).max(128);

export const plcAutomationEventPreviewSchema = z.object({
  transition: z.object({
    projectId: uuidSchema,
    lifecycleVersion: z.number().int().min(1).max(100000),
    decisionId: uuidSchema,
    fromStage: z.string().trim().regex(/^[a-z][a-z0-9_]{1,60}$/),
    toStage: z.string().trim().regex(/^[a-z][a-z0-9_]{1,60}$/),
    actorId: uuidSchema,
    reason: z.string().trim().min(1).max(500),
    occurredAt: z.string().trim().min(1).max(64),
    recipientIds: z.array(uuidSchema).min(1).max(128),
    correlationId: plcStr.optional(),
    causationId: plcStr.optional(),
    kind: plcStr.optional(),
  }).strict(),
  flows: z.array(z.object({
    code: plcStr,
    enabled: z.boolean(),
    trigger: z.object({
      kind: plcStr,
      source: plcStr.optional(),
      event: plcStr.optional(),
    }).strict(),
    actions: z.array(z.object({ type: plcStr }).strict()).max(32),
  }).strict()).max(128).optional(),
  seenOccurrenceKeys: plcStrs.optional(),
  compensation: z.object({
    originalDecisionId: uuidSchema,
    compensationDecisionId: uuidSchema,
    authorisedBy: uuidSchema,
    reason: z.string().trim().min(1).max(1000),
  }).strict().optional(),
}).strict();

export const plcAutomationTriggerPlanSchema = z.object({
  operation: z.enum(["rule_graph", "draft", "submit_decision", "milestone_task", "tolerance", "version_revocation", "sync", "ai"]),
  rules: z.array(z.object({ ruleId: plcStr, emitsEvent: plcStr, listensTo: plcStr }).strict()).max(256).optional(),
  causationDepth: z.number().int().min(0).max(1000).optional(),
  maxDepth: z.number().int().min(0).max(1000).optional(),
  events: z.array(z.object({ id: plcStr, critical: z.boolean(), groupKey: plcStr }).strict()).max(256).optional(),
  templateStageCodes: plcStrs.optional(),
  gaps: plcStrs.optional(),
  submit: z.boolean().optional(),
  action: z.enum(["submit", "approve", "reject", "return"]).optional(),
  decisionAlreadyRecorded: z.boolean().optional(),
  rejectReason: z.string().trim().min(1).max(1000).optional(),
  rootEventId: plcStr.optional(),
  verified: z.boolean().optional(),
  stalled: z.boolean().optional(),
  alreadyProcessedRootEventIds: plcStrs.optional(),
  entityId: plcStr.optional(),
  cause: plcStr.optional(),
  value: z.number().optional(),
  enterAt: z.number().optional(),
  exitAt: z.number().optional(),
  currentlyInBreach: z.boolean().optional(),
  forecastBreach: z.boolean().optional(),
  currentVersions: z.number().int().min(0).max(1000).optional(),
  revokedApproverId: plcStr.optional(),
  approverId: plcStr.optional(),
  operationId: plcStr.optional(),
  seenOperationIds: plcStrs.optional(),
  openCriticalNcr: z.boolean().optional(),
  externalWrite: z.boolean().optional(),
  escalationLevel: z.number().int().min(0).max(100).optional(),
  escalationPeriodHours: z.number().positive().max(100000).optional(),
  proposalKey: plcStr.optional(),
  actionKey: plcStr.optional(),
  authorizedAck: z.boolean().optional(),
  permissionOk: z.boolean().optional(),
  versionOk: z.boolean().optional(),
  external: z.boolean().optional(),
  autoApprove: z.boolean().optional(),
}).strict();

export const plcAutomationPlanSchema = z.object({
  operation: z.enum(["draft_creation", "fill_proposal", "generation", "approval_routing", "gate_readiness", "follow_up", "anomaly", "reschedule", "external_sync", "rule_activation", "high_risk", "limits", "emergency_stop"]),
  source: z.enum(["approved_request", "template", "signed_external", "previewed_import"]).optional(),
  idempotencyKey: plcStr.optional(),
  seenIdempotencyKeys: plcStrs.optional(),
  similarExistingId: plcStr.optional(),
  activate: z.boolean().optional(),
  fields: z.array(z.object({
    field: plcStr,
    value: z.unknown(),
    source: plcStr,
    confidence: z.number().min(0).max(1),
  }).strict()).max(256).optional(),
  contradictions: plcStrs.optional(),
  sourceConflicts: plcStrs.optional(),
  gaps: plcStrs.optional(),
  humanAcceptedBy: plcStr.optional(),
  humanAuthorized: z.boolean().optional(),
  kinds: plcStrs.optional(),
  impactfulSave: z.boolean().optional(),
  impactPreviewed: z.boolean().optional(),
  quorum: z.number().int().min(0).max(1000).optional(),
  approverIds: plcStrs.optional(),
  versionFrozen: z.boolean().optional(),
  rejectReason: z.string().trim().min(1).max(1000).optional(),
  routingAction: z.enum(["route", "reject", "activate"]).optional(),
  activationDecisionId: plcStr.optional(),
  validEvidence: z.number().int().min(0).max(100000).optional(),
  requiredEvidence: z.number().int().min(0).max(100000).optional(),
  decisionRecorded: z.boolean().optional(),
  lowRiskStepBySetting: z.boolean().optional(),
  conditionalPass: z.boolean().optional(),
  exceptionId: plcStr.optional(),
  expiringEvidenceOrException: z.boolean().optional(),
  trigger: z.enum(["stage", "milestone", "gate", "decision", "due_date"]).optional(),
  rootEventId: plcStr.optional(),
  ownerId: plcStr.optional(),
  slaHours: z.number().positive().max(100000).optional(),
  seenRootEventIds: plcStrs.optional(),
  signals: z.array(z.enum(["delay", "effort", "cost", "duration", "risk", "dependency", "repeated_pattern"])).max(32).optional(),
  changeBaseline: z.boolean().optional(),
  silentDecision: z.boolean().optional(),
  scenarios: z.array(z.object({
    id: plcStr,
    criticalPathDeltaDays: z.number(),
    capacityOk: z.boolean(),
    skillOk: z.boolean(),
    hardConstraintHit: z.boolean().optional(),
  }).strict()).max(64).optional(),
  executeScenarioId: plcStr.optional(),
  permissionOk: z.boolean().optional(),
  rollbackReady: z.boolean().optional(),
  signed: z.boolean().optional(),
  attempt: z.number().int().min(0).max(1000).optional(),
  maxAttempts: z.number().int().min(0).max(1000).optional(),
  conflict: z.boolean().optional(),
  outage: z.boolean().optional(),
  impactfulWrite: z.boolean().optional(),
  creatorId: plcStr.optional(),
  approverId: plcStr.optional(),
  stage: z.enum(["pilot", "limited", "full"]).optional(),
  errorRate: z.number().min(0).max(1).optional(),
  errorLimit: z.number().min(0).max(1).optional(),
  summary: z.string().trim().min(1).max(1000).optional(),
  impact: z.string().trim().min(1).max(1000).optional(),
  alternatives: plcStrs.optional(),
  deadlineIso: plcStr.optional(),
  nowIso: plcStr.optional(),
  approvedBy: plcStr.optional(),
  projectId: plcStr.optional(),
  userId: plcStr.optional(),
  ruleId: plcStr.optional(),
  usedInWindow: z.number().min(0).optional(),
  limitInWindow: z.number().min(0).optional(),
  costUsed: z.number().min(0).optional(),
  costLimit: z.number().min(0).optional(),
  anomaly: z.boolean().optional(),
  scope: z.enum(["system", "project", "type", "rule"]).optional(),
  scopeId: plcStr.optional(),
  partialFailure: z.boolean().optional(),
  reason: z.string().trim().min(1).max(1000).optional(),
}).strict();

/* PLC-074..PLC-078 relations plans (carrier #3916).
   Compute-only strict body: plan subjects only, never authority;
   the caller right is read live by the service. */
export const plcRelationsPlanSchema = z.object({
  operation: z.enum(["report_access", "search_visibility", "notification_key", "audit_entry", "relation_link", "ai_context", "mobile_sync", "external_staging", "sequence_graph", "workflow_version", "document_link", "contract_allocation", "finance_entry", "resource_assignment", "risk_to_issue", "qc_gate", "map_snapshot", "version_guard"]),
  canViewDefinition: z.boolean().optional(),
  canGenerate: z.boolean().optional(),
  canViewResult: z.boolean().optional(),
  canExport: z.boolean().optional(),
  hits: z.array(z.object({ id: plcStr, authorized: z.boolean(), tombstoned: z.boolean() }).strict()).max(512).optional(),
  recipientId: plcStr.optional(),
  rootEventId: plcStr.optional(),
  channel: plcStr.optional(),
  templateCode: plcStr.optional(),
  seenNotificationKeys: plcStrs.optional(),
  entityId: plcStr.optional(),
  before: z.unknown().optional(),
  after: z.unknown().optional(),
  reason: z.string().trim().min(1).max(1000).optional(),
  correlationId: plcStr.optional(),
  auditOperation: z.enum(["append", "edit", "delete"]).optional(),
  fromProjectId: plcStr.optional(),
  toProjectId: plcStr.optional(),
  fromStageId: plcStr.optional(),
  toStageId: plcStr.optional(),
  fromAuthorized: z.boolean().optional(),
  toAuthorized: z.boolean().optional(),
  pinnedVersion: z.number().int().min(1).max(100000).optional(),
  relationType: plcStr.optional(),
  requesterAuthorized: z.boolean().optional(),
  claims: z.array(z.object({ text: z.string().trim().min(1).max(2000), sourceRef: plcStr.optional() }).strict()).max(128).optional(),
  deviceId: plcStr.optional(),
  userId: plcStr.optional(),
  baseVersion: z.number().int().min(0).max(100000).optional(),
  currentVersion: z.number().int().min(0).max(100000).optional(),
  sourceKey: plcStr.optional(),
  signatureValid: z.boolean().optional(),
  targetApproved: z.boolean().optional(),
  writeBack: z.boolean().optional(),
  edges: z.array(z.object({ from: plcStr, to: plcStr }).strict()).max(512).optional(),
  baselineFrozen: z.boolean().optional(),
  editBaseline: z.boolean().optional(),
  activeVersionsForPurpose: z.number().int().min(0).max(1000).optional(),
  rewriteDecision: z.boolean().optional(),
  currentVersions: z.number().int().min(0).max(1000).optional(),
  legalHold: z.boolean().optional(),
  deleteRecord: z.boolean().optional(),
  contractValue: z.number().min(0).optional(),
  allocations: z.array(z.number().min(0)).max(512).optional(),
  closed: z.boolean().optional(),
  newCommitment: z.boolean().optional(),
  budget: z.number().min(0).optional(),
  actual: z.number().min(0).optional(),
  posted: z.boolean().optional(),
  capacityHours: z.number().min(0).max(100000).optional(),
  assignedHours: z.number().min(0).max(100000).optional(),
  skillMatch: z.boolean().optional(),
  calendarAvailable: z.boolean().optional(),
  riskId: plcStr.optional(),
  realized: z.boolean().optional(),
  closeVerified: z.boolean().optional(),
  close: z.boolean().optional(),
  openCriticalNcr: z.boolean().optional(),
  editFailedResult: z.boolean().optional(),
  authorized: z.boolean().optional(),
  sensitive: z.boolean().optional(),
  sensitiveAuthorized: z.boolean().optional(),
  expectedRowVersion: z.number().int().min(0).max(100000).optional(),
  currentRowVersion: z.number().int().min(0).max(100000).optional(),
}).strict();

/* Requirement trace / generated charter / handover-closure (carrier
   #3916, topics 1/3/4; PLC-005/022/023/025/029/044/048/072/073/076/077).
   Strict body: chain subjects only, never authority; scope and the caller
   right are read live by the service, settings from the plc28 hierarchy. */
const plcTraceEvidenceSchema = z.object({
  id: plcStr, kind: z.enum(["test", "document", "inspection", "record"]),
  requirementVersion: z.number().int().min(1).max(100000),
  pinnedVersion: z.number().int().min(1).max(100000),
  status: z.enum(["verified", "pending", "failed", "expired"]),
}).strict();
const plcRequirementTraceSchema = z.object({
  projectId: plcStr, requirementId: plcStr, requirementCode: plcStr,
  version: z.number().int().min(1).max(100000), approved: z.boolean(),
  approvalDecisionId: plcStr.optional(), stageCode: plcStr.optional(),
  gateKey: plcStr.optional(), wbsPackageCode: plcStr.optional(),
  taskIds: plcStrs.optional(), evidence: z.array(plcTraceEvidenceSchema).max(512).optional(),
  acceptanceDecision: z.object({
    id: plcStr, requirementVersion: z.number().int().min(1).max(100000),
    verdict: z.enum(["accepted", "accepted_with_conditions", "rejected"]),
    deciderId: plcStr, decidedAt: plcStr,
  }).strict().nullable().optional(),
  changeRequestId: plcStr.optional(),
  configurationBaseline: z.record(z.string(), z.union([z.number(), z.string()])).optional(),
}).strict();
export const plcTracePlanSchema = z.object({
  operation: z.enum(["assess_trace", "version_change", "generated_charter", "handover_closure"]),
  trace: plcRequirementTraceSchema.optional(),
  traces: z.array(plcRequirementTraceSchema).max(512).optional(),
  newVersion: z.number().int().min(1).max(100000).optional(),
  changeRequestId: plcStr.optional(), changeApproved: z.boolean().optional(),
  charter: z.object({
    projectId: plcStr, projectCode: plcStr, title: z.string().trim().min(1).max(300),
    ownerId: plcStr.optional(), scopeIn: plcStrs.optional(), scopeOut: plcStrs.optional(),
    stageCode: plcStr, lifecycleVersion: z.number().int().min(1).max(100000),
    decisionPackFingerprint: plcStr,
    feasibilityVerdict: z.enum(["continue", "modify", "stop"]).optional(),
    feasibilityJustification: z.string().trim().min(1).max(2000).optional(),
    budgetRef: plcStr.optional(), contractRef: plcStr.optional(),
    targetDates: z.record(z.string(), z.string()).optional(), requirementCodes: plcStrs.optional(),
  }).strict().optional(),
  projectId: plcStr.optional(),
  operationalGoLive: z.object({ evidenceId: plcStr, date: plcStr, operationsOwnerId: plcStr.optional() }).strict().nullable().optional(),
  technicalAcceptance: z.object({ evidenceId: plcStr, date: plcStr, decisionId: plcStr }).strict().nullable().optional(),
  openConditions: z.array(z.object({ id: plcStr, ownerId: plcStr, dueAt: plcStr }).strict()).max(512).optional(),
  liveExceptions: z.array(z.object({ id: plcStr, kind: plcStr, expiresAt: plcStr }).strict()).max(512).optional(),
  benefitsFollowUp: z.object({ ownerId: plcStr, reviewDate: plcStr }).strict().nullable().optional(),
  /** Persist the run through the existing plc28 record doors (links,
   * events, audit); requires the real edit grant, checked server-side. */
  persist: z.boolean().optional(),
  project: z.string().trim().min(2).max(32).optional(),
  notifyRecipientId: uuidSchema.optional(),
}).strict();

/** Site Hub automation generation guard (decision 450, item 9662, slice 3). */
export const siteHubAutomationPlanSchema = z.object({
  /** When given, blockers are read live from the database guard. */
  plan_id: uuidSchema.optional(),
  action: z.enum(["open_list", "rename_list", "reorder_list", "source_write", "generation"]).optional(),
  automationEnabled: z.boolean().optional(),
  flowEnabled: z.boolean().optional(),
  projectActivated: z.boolean().optional(),
  siteOrWaveJoinedToPlan: z.boolean().optional(),
  gatePassed: z.boolean().optional(),
  packageClosedOrCancelled: z.boolean().optional(),
  siteMoved: z.boolean().optional(),
  siteMoveApproved: z.boolean().optional(),
}).strict();

export const siteHubSourceEventSchema = z.object({
  action: z.enum(["open_list", "rename_list", "reorder_list", "source_write"]),
  /** Required for source_write: the saved register record to re-emit. */
  record_id: uuidSchema.optional(),
  /**
   * No event type is accepted (strict object: sending one is a 422).
   * The type is derived server-side from the saved record and is not
   * part of the dedupe key, so one saved write is one event and can
   * never be issued as both 'created' and 'updated'.
   */
}).strict();
