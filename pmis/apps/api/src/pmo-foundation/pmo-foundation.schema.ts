import { z } from "zod";
import { uuidSchema } from "../common/zod";

/** PMO foundation (contract 0.15.9643, migrations 9643-9646). The database checks the same rules again, so a delegate gets exactly what was delegated. */

const reason = z.string().trim().min(3).max(1000);
const nameEn = z.string().trim().min(1).max(200);
const nameAr = z.string().trim().min(1).max(200).nullable().optional();
const code = z.string().trim().min(1).max(40);
const projectCode = z.string().trim().min(3).max(30);
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const portfolioCreateSchema = z
  .object({
    reason,
    code,
    name_en: nameEn,
    name_ar: nameAr,
    is_default: z.boolean().optional(),
  })
  .strict();

export const portfolioPutSchema = z
  .object({
    reason,
    code,
    name_en: nameEn,
    name_ar: nameAr,
    is_default: z.boolean().optional(),
  })
  .strict();

// Activation contract (12085): creation is always a draft, server-side.
// status "active" (or any non-draft state) at creation is refused here and
// again by the projects trigger; activation is the separate initiation
// decision (plc22_initiation_activate), never a create/edit field.
export const projectCreateSchema = z
  .object({
    reason,
    code: projectCode,
    name_en: nameEn,
    name_ar: nameAr,
    status: z.literal("draft").optional(),
    portfolio_id: uuidSchema.nullable().optional(),
  })
  .strict();

export const projectPutSchema = z
  .object({
    reason,
    code: projectCode,
    name_en: nameEn,
    name_ar: nameAr,
    status: z.enum(["draft", "active", "on_hold", "terminated", "complete"]),
    portfolio_id: uuidSchema.nullable().optional(),
  })
  .strict();

export const portfolioMemberSchema = z
  .object({
    reason,
    user_id: uuidSchema,
    level: z.enum(["executive", "pmo", "delivery", "operator", "viewer"]),
  })
  .strict();

export const portfolioMemberRemoveSchema = z
  .object({
    reason,
    user_id: uuidSchema,
  })
  .strict();

export const projectSiteSchema = z
  .object({
    reason,
    site_id: uuidSchema,
  })
  .strict();

export const strategyCreateSchema = z
  .object({
    reason,
    code,
    name_en: nameEn,
    name_ar: nameAr,
    horizon: z.string().trim().min(1).max(40).nullable().optional(),
    status: z.enum(["draft", "active", "archived"]).optional(),
  })
  .strict();

export const strategyPutSchema = z
  .object({
    reason,
    code,
    name_en: nameEn,
    name_ar: nameAr,
    horizon: z.string().trim().min(1).max(40).nullable().optional(),
    status: z.enum(["draft", "active", "archived"]),
  })
  .strict();

export const strategyGoalSchema = z
  .object({
    reason,
    goal_id: uuidSchema,
  })
  .strict();

export const rebalanceRunSchema = z
  .object({
    reason,
    strategy_id: uuidSchema,
    items: z
      .array(
        z
          .object({
            project_id: uuidSchema,
            action: z.enum(["increase", "decrease", "hold", "terminate"]),
            reason: z.string().trim().min(3).max(1000),
          })
          .strict(),
      )
      .min(1)
      .max(500),
  })
  .strict();

export const terminateSchema = z
  .object({
    reason,
  })
  .strict();

export const metricsComputeSchema = z
  .object({
    scope_key: z.string().trim().min(1).max(100),
    ref_date: dateString.optional(),
  })
  .strict();

export const benefitGoalLinkSchema = z
  .object({
    reason,
    benefit_id: uuidSchema,
    goal_id: uuidSchema,
    measurement_source: z.string().trim().min(1).max(500),
  })
  .strict();

export const benefitReviewSchema = z
  .object({
    reason,
    benefit_id: uuidSchema,
    realized_value: z.number().min(0),
    outcome: z.string().trim().min(1).max(500),
    next_review_date: dateString.nullable().optional(),
  })
  .strict();

const pmoSettingsSection = (shape: Record<string, z.ZodTypeAny>) =>
  z.object(shape).strict().partial().optional();

export const pmoSettingsPutSchema = z
  .object({
    reason,
    export: pmoSettingsSection({
      default_format: z.enum(["xlsx", "csv"]),
      notify_on_done: z.boolean(),
      include_audit: z.boolean(),
    }),
    allocation: pmoSettingsSection({
      default_weekly_hours: z.number().int().min(1).max(168),
      allow_overload: z.boolean(),
    }),
    reports: pmoSettingsSection({
      default_scope: z.string().trim().min(1).max(100),
      include_unverified: z.boolean(),
    }),
    rounding: pmoSettingsSection({
      deviation_bound: z.number().min(0).max(1),
    }),
    reconciliation: pmoSettingsSection({
      enabled: z.boolean(),
    }),
    strategy: pmoSettingsSection({
      fit_weight: z.number().min(0).max(100),
    }),
    contracts: pmoSettingsSection({
      contractor_freshness_days: z.number().int().min(1).max(3650),
    }),
    metrics: pmoSettingsSection({
      scope_default: z.string().trim().min(1).max(100),
    }),
    portfolio: pmoSettingsSection({
      operator_enabled: z.boolean(),
      operator_can_manage_members: z.boolean(),
      operator_can_assign_projects: z.boolean(),
      operator_can_assign_sites: z.boolean(),
    }),
  })
  .strict();
