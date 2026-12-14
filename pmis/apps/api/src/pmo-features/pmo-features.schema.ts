import { z } from "zod";
import { uuidSchema } from "../common/zod";

/** PMO missing features (contract 0.15.9690, migrations 9690-9699, H-01..H-16). The database checks the same rules again, so a delegate gets exactly what was delegated. */

const reason = z.string().trim().min(3).max(1000);
const nameEn = z.string().trim().min(1).max(200);
const nameAr = z.string().trim().min(1).max(200).nullable().optional();
const code = z.string().trim().min(1).max(40);
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const optUuid = uuidSchema.nullable().optional();

export const programmeCreateSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    code,
    name_en: nameEn,
    name_ar: nameAr,
    manager_id: optUuid,
    sponsor_id: optUuid,
    benefits_owner_id: optUuid,
    description_en: z.string().trim().max(4000).nullable().optional(),
    description_ar: z.string().trim().max(4000).nullable().optional(),
    planned_start: dateString.nullable().optional(),
    planned_end: dateString.nullable().optional(),
    budget_amount: z.number().min(0).nullable().optional(),
    budget_currency: z.string().regex(/^[A-Za-z]{3}$/).nullable().optional(),
    status: z.enum(["draft", "active", "on_hold", "closed"]).optional(),
    lifecycle_stage: z.enum(["initiating", "planning", "executing", "closing", "closed"]).optional(),
  })
  .strict();

export const programmePutSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    code,
    name_en: nameEn,
    name_ar: nameAr,
    manager_id: optUuid,
    sponsor_id: optUuid,
    benefits_owner_id: optUuid,
    description_en: z.string().trim().max(4000).nullable().optional(),
    description_ar: z.string().trim().max(4000).nullable().optional(),
    planned_start: dateString.nullable().optional(),
    planned_end: dateString.nullable().optional(),
    budget_amount: z.number().min(0).nullable().optional(),
    budget_currency: z.string().regex(/^[A-Za-z]{3}$/).nullable().optional(),
    status: z.enum(["draft", "active", "on_hold", "closed"]),
    lifecycle_stage: z.enum(["initiating", "planning", "executing", "closing", "closed"]),
  })
  .strict();

export const programmeProjectSchema = z.object({ reason, project_id: uuidSchema }).strict();

export const dependencyCreateSchema = z
  .object({
    reason,
    source_project_id: uuidSchema,
    target_project_id: uuidSchema,
    link_type: z.enum(["FS", "SS", "FF", "SF"]),
    lag_days: z.number().int().min(-365).max(365).optional(),
    status: z.enum(["active", "resolved"]).optional(),
  })
  .strict();

export const dependencyPutSchema = z
  .object({
    reason,
    source_project_id: uuidSchema,
    target_project_id: uuidSchema,
    link_type: z.enum(["FS", "SS", "FF", "SF"]),
    lag_days: z.number().int().min(-365).max(365),
    status: z.enum(["active", "resolved"]),
  })
  .strict();

export const boardCreateSchema = z
  .object({ reason, portfolio_id: uuidSchema, code, name_en: nameEn, name_ar: nameAr, status: z.enum(["active", "archived"]).optional() })
  .strict();

export const boardPutSchema = z
  .object({ reason, portfolio_id: uuidSchema, code, name_en: nameEn, name_ar: nameAr, status: z.enum(["active", "archived"]) })
  .strict();

export const ccbMemberSchema = z
  .object({ reason, user_id: uuidSchema, role: z.enum(["chair", "member", "secretary"]) })
  .strict();

export const changeCreateSchema = z
  .object({
    reason,
    board_id: uuidSchema,
    portfolio_id: uuidSchema,
    programme_id: optUuid,
    project_id: optUuid,
    gate_code: z.string().trim().min(1).max(40).nullable().optional(),
    baseline_version_id: optUuid,
    title: z.string().trim().min(1).max(300),
    kind: z.enum(["scope", "schedule", "cost", "quality", "other"]),
    description: z.string().trim().min(1).max(2000),
    impact_jsonb: z.array(z.unknown()).optional(),
    status: z.enum(["draft", "submitted", "under_review", "approved", "rejected", "withdrawn", "implemented"]).optional(),
  })
  .strict();

export const changePutSchema = z
  .object({
    reason,
    board_id: uuidSchema,
    portfolio_id: uuidSchema,
    programme_id: optUuid,
    project_id: optUuid,
    gate_code: z.string().trim().min(1).max(40).nullable().optional(),
    baseline_version_id: optUuid,
    title: z.string().trim().min(1).max(300),
    kind: z.enum(["scope", "schedule", "cost", "quality", "other"]),
    description: z.string().trim().min(1).max(2000),
    impact_jsonb: z.array(z.unknown()).optional(),
    status: z.enum(["draft", "submitted", "under_review", "approved", "rejected", "withdrawn", "implemented"]),
  })
  .strict();

export const changeDecideSchema = z
  .object({ reason, decision: z.enum(["approve", "reject", "hold", "kill"]) })
  .strict();

export const gateEnforceSchema = z
  .object({
    reason,
    project_id: uuidSchema,
    gate_code: z.string().trim().min(1).max(40),
    decision: z.enum(["hold", "kill"]),
    change_id: uuidSchema,
  })
  .strict();

export const baselineRefreezeSchema = z
  .object({ reason, baseline_version_id: uuidSchema, change_id: uuidSchema })
  .strict();

const monteCarloInputSchema = z
  .object({
    project_id: uuidSchema,
    optimistic_days: z.number().min(0),
    likely_days: z.number().min(0),
    pessimistic_days: z.number().min(0),
    cost_low: z.number().min(0),
    cost_likely: z.number().min(0),
    cost_high: z.number().min(0),
    correlation_group: z.string().trim().min(1).max(100).optional(),
    actuals_jsonb: z.record(z.string(), z.unknown()).optional(),
    source: z.enum(["manual", "schedule_risk_feed"]).optional(),
  })
  .strict();

export const monteCarloRunSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    iterations: z.number().int().min(100).max(20000).optional(),
    confidence_pct: z.number().int().min(50).max(99).optional(),
    seed: z.number().int().optional(),
    correlation: z.record(z.string(), z.unknown()).optional(),
    inputs: z.array(monteCarloInputSchema).min(1),
  })
  .strict();

export const scenarioCreateSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    name_en: nameEn,
    name_ar: nameAr,
    status: z.enum(["draft", "approved"]).optional(),
    what_if_scenario_id: optUuid,
  })
  .strict();

export const scenarioPutSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    name_en: nameEn,
    name_ar: nameAr,
    status: z.enum(["draft", "approved"]),
    what_if_scenario_id: optUuid,
  })
  .strict();

export const scenarioProjectSchema = z
  .object({
    reason,
    project_id: uuidSchema,
    funded: z.boolean().optional(),
    funding_amount: z.number().min(0),
    value_score: z.number().min(0).max(100),
    note: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .strict();

export const optimizationStoreSchema = z
  .object({
    reason,
    method: z.enum(["efficient_frontier", "constrained"]),
    budget_cap: z.number().min(0).nullable().optional(),
  })
  .strict();

export const capacityAllocationSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: uuidSchema,
    user_id: uuidSchema,
    week_start: dateString,
    hours: z.number().min(0).max(168),
  })
  .strict();

export const capacityForecastSchema = z
  .object({ reason, portfolio_id: uuidSchema, horizon_weeks: z.number().int().min(1).max(52).optional() })
  .strict();

export const aiForecastComputeSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    forecast_kind: z.enum(["delay", "cost"]),
    horizon_date: dateString,
    planned_duration_days: z.number().min(0).nullable().optional(),
    elapsed_days: z.number().min(0).nullable().optional(),
    progress_pct: z.number().min(0).max(100).nullable().optional(),
  })
  .strict();

export const aiForecastSaveSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    forecast_kind: z.enum(["delay", "cost"]),
    horizon_date: dateString,
    predicted_value: z.number().nullable(),
    confidence_pct: z.number().int().min(0).max(100),
    basis: z.string().trim().min(1).max(100),
    method: z.enum(["rules", "ask_linked"]).optional(),
  })
  .strict();

export const aiNextActionCreateSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    action: z.string().trim().min(1).max(500),
    priority: z.enum(["high", "medium", "low"]),
    rationale: z.string().trim().min(1).max(1000),
  })
  .strict();

export const aiNextActionPutSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    action: z.string().trim().min(1).max(500),
    priority: z.enum(["high", "medium", "low"]),
    rationale: z.string().trim().min(1).max(1000),
    status: z.enum(["open", "done", "dismissed"]),
  })
  .strict();

export const aiAssistLinkSchema = z
  .object({
    reason,
    ask_call_id: uuidSchema.nullable().optional(),
    feature: z.enum(["forecast", "next_action", "assistant"]),
    prompt_ref: z.string().trim().min(1).max(200),
  })
  .strict();

export const aiAssistantSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    question: z.string().trim().min(1).max(1000),
    ask_call_id: uuidSchema.nullable().optional(),
  })
  .strict();

export const stakeholderCreateSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    name: z.string().trim().min(1).max(200),
    role: z.string().trim().min(1).max(200),
    influence: z.number().int().min(1).max(5),
    interest: z.number().int().min(1).max(5),
    contact_note: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .strict();

export const stakeholderPutSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    name: z.string().trim().min(1).max(200),
    role: z.string().trim().min(1).max(200),
    influence: z.number().int().min(1).max(5),
    interest: z.number().int().min(1).max(5),
    contact_note: z.string().trim().min(1).max(500).nullable().optional(),
  })
  .strict();

export const commsPlanCreateSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    name_en: nameEn,
    name_ar: nameAr,
    status: z.enum(["draft", "active"]).optional(),
  })
  .strict();

export const commsPlanPutSchema = z
  .object({ reason, portfolio_id: uuidSchema, name_en: nameEn, name_ar: nameAr, status: z.enum(["draft", "active"]) })
  .strict();

export const commsItemSchema = z
  .object({
    reason,
    audience: z.string().trim().min(1).max(200),
    channel: z.enum(["in_app", "email", "sms", "whatsapp"]),
    cadence: z.enum(["daily", "weekly", "monthly", "on_event"]),
    report_ref: z.string().trim().min(1).max(200).nullable().optional(),
    next_due: dateString.nullable().optional(),
  })
  .strict();

export const auditPackageBuildSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    kind: z.enum(["gate", "approval", "audit_log", "retention"]),
    period_start: dateString,
    period_end: dateString,
  })
  .strict();

export const gateEvidenceSchema = z
  .object({
    reason,
    gate_code: z.string().trim().min(1).max(40),
    site_id: optUuid,
    project_id: optUuid,
    document_file_id: uuidSchema,
    kind: z.enum(["evidence", "approval", "minutes"]).optional(),
  })
  .strict();

export const controlledDocumentCreateSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    document_file_id: uuidSchema,
    control_status: z.enum(["draft", "controlled", "superseded"]).optional(),
    gate_code: z.string().trim().min(1).max(40).nullable().optional(),
  })
  .strict();

export const controlledDocumentPutSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    document_file_id: uuidSchema,
    control_status: z.enum(["draft", "controlled", "superseded"]),
    gate_code: z.string().trim().min(1).max(40).nullable().optional(),
  })
  .strict();

export const roadmapItemCreateSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    milestone: z.string().trim().min(1).max(300),
    planned_date: dateString,
    kind: z.enum(["milestone", "phase"]).optional(),
    sort_order: z.number().int().optional(),
  })
  .strict();

export const roadmapItemPutSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    milestone: z.string().trim().min(1).max(300),
    planned_date: dateString,
    kind: z.enum(["milestone", "phase"]),
    sort_order: z.number().int().optional(),
  })
  .strict();

export const roadmapScenarioSchema = z
  .object({ reason, portfolio_id: uuidSchema, name_en: nameEn })
  .strict();

export const roadmapMoveSchema = z
  .object({
    reason,
    roadmap_item_id: uuidSchema,
    new_date: dateString,
    move_reason: z.string().trim().min(3).max(500),
  })
  .strict();

export const lessonCreateSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    source_kind: z.enum(["gate", "closure", "other"]),
    source_ref: z.string().trim().min(1).max(200),
    title: z.string().trim().min(1).max(300),
    body: z.string().trim().min(1).max(5000),
    category: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const lessonPutSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    project_id: optUuid,
    source_kind: z.enum(["gate", "closure", "other"]),
    source_ref: z.string().trim().min(1).max(200),
    title: z.string().trim().min(1).max(300),
    body: z.string().trim().min(1).max(5000),
    category: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

export const lessonSuggestSchema = z
  .object({
    reason,
    project_id: uuidSchema,
    suggestion: z.string().trim().min(1).max(1000),
  })
  .strict();

export const lessonSuggestionStatusSchema = z
  .object({ reason, status: z.enum(["open", "applied", "dismissed"]) })
  .strict();

export const benefitsRollupComputeSchema = z
  .object({ reason, portfolio_id: uuidSchema, goal_id: optUuid })
  .strict();

export const commentLinkSchema = z
  .object({
    reason,
    comment_id: uuidSchema,
    record_type: z.enum([
      "programme",
      "dependency",
      "change",
      "roadmap_item",
      "lesson",
      "scenario",
      "forecast",
      "stakeholder",
      "audit_package",
      "controlled_document",
      "benefit",
    ]),
    record_id: uuidSchema,
  })
  .strict();

export const portalGrantSchema = z
  .object({
    reason,
    portfolio_id: uuidSchema,
    user_id: uuidSchema,
    role: z.enum(["executive", "funder"]),
    scope_jsonb: z.record(z.string(), z.unknown()).optional(),
    expires_at: z.string().nullable().optional(),
  })
  .strict();

const featuresSection = (shape: Record<string, z.ZodTypeAny>) =>
  z.object(shape).strict().partial().optional();

export const pmoFeaturesSettingsPutSchema = z
  .object({
    reason,
    programmes: featuresSection({ enabled: z.boolean(), rollup_enabled: z.boolean(), require_sponsor_on_active: z.boolean(), require_benefits_owner_on_close: z.boolean() }),
    dependencies: featuresSection({ board_enabled: z.boolean() }),
    change_control: featuresSection({
      enforcement_enabled: z.boolean(), require_ccb_decision: z.boolean(),
      // PLC-072/073 stored settings: off by default, locked guards refuse false in SQL.
      plc_change_enabled: z.boolean(), plc_kill_switch: z.boolean(),
      plc_require_all_impacts: z.boolean(), plc_new_baseline_on_approval: z.boolean(),
      plc_retain_previous_baseline: z.boolean(), plc_requester_cannot_approve: z.boolean(),
      plc_mandatory_gate_feasibility: z.boolean(), plc_feasibility_evidence_required: z.boolean(),
      plc_updated_rationale_required: z.boolean(), plc_stop_blocks_gate: z.boolean(),
    }),
    monte_carlo: featuresSection({
      enabled: z.boolean(),
      iterations: z.number().int().min(100).max(20000),
      confidence_pct: z.number().int().min(50).max(99),
    }),
    optimization: featuresSection({ enabled: z.boolean() }),
    capacity: featuresSection({
      heatmap_enabled: z.boolean(),
      forecast_horizon_weeks: z.number().int().min(1).max(52),
    }),
    ai: featuresSection({ forecast_enabled: z.boolean(), assistant_enabled: z.boolean() }),
    stakeholders: featuresSection({ enabled: z.boolean() }),
    audit: featuresSection({ packages_enabled: z.boolean() }),
    roadmap: featuresSection({ enabled: z.boolean() }),
    lessons: featuresSection({
      mandatory_at_gate: z.boolean(),
      mandatory_at_closure: z.boolean(),
      auto_suggest_enabled: z.boolean(),
    }),
    benefits: featuresSection({ rollup_enabled: z.boolean() }),
    comments: featuresSection({ enabled: z.boolean() }),
    documents: featuresSection({ controlled_enabled: z.boolean() }),
    portal: featuresSection({ enabled: z.boolean() }),
  })
  .strict();

// --- PMO governance (9922) ---
export const governanceSettingsSchema = z
  .object({ settings: z.record(z.string(), z.unknown()), reason, version: z.number().int().optional() })
  .strict();
export const governanceSaveSchema = z
  .object({ record: z.record(z.string(), z.unknown()), reason })
  .strict();

// --- PLC change/feasibility assess (PLC-072/073, compute-only) ---
const plcImpactText = z.string().trim().min(1).max(2000);
export const plcChangeAssessSchema = z
  .object({
    change: z
      .object({
        id: z.string().trim().min(1).max(100),
        project_id: z.string().trim().min(1).max(100),
        title: z.string().trim().min(1).max(300),
        reason: z.string().trim().min(1).max(2000),
        requested_by: z.string().trim().min(1).max(100),
        impacts: z
          .object({
            feasibility: plcImpactText, scope: plcImpactText, time: plcImpactText,
            cost: plcImpactText, quality: plcImpactText, risk: plcImpactText,
            gates: plcImpactText, milestones: plcImpactText, wbs: plcImpactText,
            sequence: plcImpactText, contracts: plcImpactText,
          })
          .strict(),
      })
      .strict(),
    approved: z.boolean(),
    approver_id: z.string().trim().min(1).max(100),
    current_baseline_version: z.number().int().min(1),
    previous_baseline_retained: z.boolean(),
    writes_over_previous_baseline: z.boolean(),
    gate_mandatory: z.boolean(),
    review: z
      .object({
        gate_key: z.string().trim().min(1).max(100),
        gate_mandatory: z.boolean(),
        verdict: z.enum(["continue", "modify", "stop"]),
        updated_rationale: z.string().trim().min(1).max(4000),
        initial_rationale: z.string().trim().min(1).max(4000),
        reviewed_by: z.string().trim().min(1).max(100),
        evidence_refs: z.array(z.string().trim().min(1).max(200)).max(50),
      })
      .strict()
      .nullable(),
    // INIT-07 links for an INIT-03 plan change (compute-only, see
    // init07-governance-links.rules.ts). Optional and additive.
    init07_links: z
      .object({
        proposed_by_ai: z.boolean().optional(),
        affected: z.array(z.object({
          kind: z.enum(["scope", "wbs", "task", "milestone", "sequence", "workflow", "baseline"]),
          id: z.string().trim().min(1).max(200),
          owner_id: z.string().trim().min(1).max(100),
        }).strict()).min(1).max(500),
        stakeholder_user_ids: z.array(z.string().trim().min(1).max(100)).max(500),
        assignments: z.array(z.object({
          user_id: z.string().trim().min(1).max(100),
          role: z.string().trim().min(1).max(40),
          project_id: z.string().trim().min(1).max(100),
          stage_code: z.string().trim().min(1).max(80).nullable().optional(),
          work_package_id: z.string().trim().min(1).max(100).nullable().optional(),
          is_primary: z.boolean().optional(),
          deputy_user_id: z.string().trim().min(1).max(100).nullable().optional(),
        }).strict()).max(200),
        schedule_shift_days: z.number().min(-3650).max(3650),
        cost_shift_pct: z.number().min(-1000).max(1000),
        touches_frozen_baseline: z.boolean(),
        affects_acceptance: z.boolean(),
        affects_quality: z.boolean(),
        affects_benefits: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();

// --- Initiation stakeholder/configuration context assess (compute-only) ---
const initiationText = z.string().trim().min(1).max(200);
const initiationList = z.array(z.string().trim().min(1).max(200)).max(100);
export const initiationContextAssessSchema = z
  .object({
    // AI may draft the proposal for the signed-in user, within that
    // user's own permissions; it never approves, releases or sends.
    proposed_by_ai: z.boolean().optional(),
    stakeholders: z.array(z.object({
      id: initiationText, project_code: initiationText, phase_code: initiationText,
      name: initiationText, role: initiationText,
      influence: z.number().int().min(1).max(5), interest: z.number().int().min(1).max(5),
      owner_id: initiationText,
      channel: z.enum(["in-app", "email", "sms", "whatsapp"]),
      cadence: initiationText, decision_rights: initiationList,
      // Live-write links (context-apply): existing register row and
      // the user notified on release/decision, when known.
      existing_id: uuidSchema.optional(),
      row_version: z.number().int().min(1).optional(),
      user_id: uuidSchema.optional(),
    }).strict()).max(200),
    communications: z.array(z.object({
      id: initiationText, project_code: initiationText,
      stakeholder_ids: initiationList, subject: initiationText,
      channel: z.enum(["in-app", "email", "sms", "whatsapp"]),
      state: z.enum(["planned", "released"]),
      released_by: initiationText.optional(),
      cadence: z.enum(["daily", "weekly", "monthly", "on_event"]).optional(),
    }).strict()).max(200),
    configuration_items: z.array(z.object({
      id: initiationText, project_code: initiationText, name: initiationText,
      kind: initiationText, version: z.number().int().min(1),
      state: z.enum(["draft", "approved", "superseded"]),
      owner_id: initiationText, baseline_version: z.number().int().min(1),
      relations: initiationList, approved_by: initiationText.optional(),
      record_id: uuidSchema.optional(),
    }).strict()).max(500),
    change: z.object({
      id: initiationText, project_code: initiationText, title: initiationText,
      justification: z.string().trim().min(1).max(2000),
      scope_in: initiationList, scope_out: initiationList,
      impacts: z.object({
        feasibility: plcImpactText, scope: plcImpactText, time: plcImpactText,
        cost: plcImpactText, quality: plcImpactText, risk: plcImpactText,
        gates: plcImpactText, milestones: plcImpactText, wbs: plcImpactText,
        sequence: plcImpactText, contracts: plcImpactText,
      }).strict(),
      configuration_item_ids: initiationList,
      notify_stakeholder_ids: initiationList,
      requested_by: initiationText,
      current_baseline_version: z.number().int().min(1),
      // Optional decision evaluation: the decider is the signed-in
      // user (server-derived), never a body-supplied identity.
      decision: z.enum(["approved", "rejected"]).optional(),
      decision_reason: z.string().trim().min(1).max(2000).optional(),
      existing_id: uuidSchema.optional(),
      row_version: z.number().int().min(1).optional(),
    }).strict().nullable(),
  })
  .strict();


// --- Initiation context live apply / release / undo ---
// Writes go through the existing doors only: stakeholders and
// communication plans/items (9697), change requests/decisions and
// baseline re-freeze (9692), configuration items and the context
// receipt as ai48 records (PLC-072), notices through the ai48
// outbox into the unified notification centre. AI proposals apply
// as drafts only: no decision, no release, no notice.
export const initiationContextApplySchema = initiationContextAssessSchema
  .extend({
    portfolio_id: uuidSchema,
    project_id: optUuid,
    board_id: optUuid,
    programme_id: optUuid,
    baseline_version_id: optUuid,
    change_kind: z.enum(["scope", "schedule", "cost", "quality", "other"]).optional(),
    release_communication_ids: initiationList.optional(),
    reason,
    idempotency_key: z.string().trim().min(1).max(128),
  })
  .strict();

export const initiationCommunicationReleaseSchema = z
  .object({
    context_record_id: uuidSchema,
    communication_id: initiationText,
    reason,
    idempotency_key: z.string().trim().min(1).max(128),
  })
  .strict();

export const initiationContextUndoSchema = z
  .object({ reason })
  .strict();
