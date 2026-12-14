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
}).strict();
