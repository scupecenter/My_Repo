import { z } from "zod";

/** PUT /settings/dashboard/portfolio-insight body (0.15.10947, migration 10947). Off by default; the database checks the same keys again. */
export const portfolioInsightSettingsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
    benchmark_min_sample: z.number().int().min(0).max(1000).optional(),
    capability_target_maturity: z.number().int().min(0).max(5).optional(),
    coverage_default_radius_km: z.number().positive().max(1000).optional(),
    engagement_overdue_days: z.number().int().min(0).max(3650).optional(),
    contractor360_min_sample: z.number().int().min(0).max(1000).optional(),
    notify_admins: z.boolean().optional(),
  })
  .strict();

export const PORTFOLIO_INSIGHT_KINDS = [
  "stakeholder_engagement",
  "benchmark_metric",
  "telecom_capability",
  "site_coverage_profile",
  "lesson_project_link",
] as const;
export type PortfolioInsightKind = (typeof PORTFOLIO_INSIGHT_KINDS)[number];

const text = z.string().trim().max(2000).nullable().optional();
/** A real calendar day: 2026-02-31 matches the shape but is not a date the database can store. */
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, "not a real calendar date")
  .nullable()
  .optional();
const moment = z
  .string()
  .max(64)
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/)
  .refine((v) => !Number.isNaN(Date.parse(v)), "not a real date and time")
  .nullable()
  .optional();

/** POST /portfolio/insight/:kind body: one record plus the reason; the database door validates the kind's own fields and enums again. */
export const portfolioInsightSaveSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    code: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/),
    title_en: z.string().trim().min(1).max(500),
    title_ar: text,
    stakeholder_ref: text, name_en: text, name_ar: text, org_en: text, org_ar: text, project_ref: text,
    engagement_kind: z.enum(["meeting", "consultation", "notice", "workshop", "escalation", "agreement", "complaint"]).optional(),
    influence: z.number().int().min(1).max(5).nullable().optional(),
    interest: z.number().int().min(1).max(5).nullable().optional(),
    sentiment: z.enum(["supportive", "neutral", "concerned", "opposed"]).nullable().optional(),
    planned_date: day, held_date: day, owner_id: z.guid().nullable().optional(),
    next_action: text, next_action_due: day,
    metric_code: text, scope_kind: z.enum(["region", "project", "contractor", "site_type", "wave"]).optional(),
    scope_ref: text, period: text, value: z.number().nullable().optional(), unit: text,
    sample_size: z.number().int().min(0).optional(), higher_is_better: z.boolean().optional(),
    domain: z.enum(["radio_access", "core_network", "transmission", "optical_fiber", "grid_power", "civil_works", "site_acquisition", "operations", "digital"]).optional(),
    maturity: z.number().int().min(0).max(5).optional(),
    target_maturity: z.number().int().min(0).max(5).nullable().optional(),
    evidence_ref: text, assessed_at: day,
    site_ref: text, technology: z.enum(["2G", "3G", "4G", "5G", "microwave", "optical_fiber", "other"]).optional(),
    radius_km: z.number().positive().nullable().optional(),
    sector_count: z.number().int().min(0).nullable().optional(),
    azimuth_deg: z.number().min(0).lt(360).nullable().optional(), on_air_date: day,
    lesson_ref: text, category: text, outcome: text,
    decided_by: z.guid().nullable().optional(), decided_at: moment,
    status: z.string().trim().min(1).max(64).optional(),
  })
  .strict();

/** The fields each kind cannot be stored without (the NOT NULL columns with no default), and its statuses. */
const KIND_RULES: Record<PortfolioInsightKind, { required: string[]; statuses: string[] }> = {
  stakeholder_engagement: { required: [], statuses: ["planned", "held", "action_open", "done", "cancelled"] },
  benchmark_metric: { required: ["metric_code", "scope_ref", "period", "value"], statuses: [] },
  telecom_capability: { required: ["domain"], statuses: ["draft", "assessed", "improving", "achieved"] },
  site_coverage_profile: { required: ["site_ref"], statuses: ["planned", "installed", "on_air", "optimizing", "retired"] },
  lesson_project_link: { required: ["lesson_ref", "project_ref"], statuses: ["suggested", "accepted", "applied", "not_applicable"] },
};

/**
 * The save door for one kind: a missing kind-required field or a status the kind does not
 * know is a 422 here, never a NOT NULL / check-constraint 500 from the database.
 */
export const portfolioInsightSaveSchemaFor = (kind: PortfolioInsightKind) =>
  portfolioInsightSaveSchema.superRefine((body, ctx) => {
    const rules = KIND_RULES[kind];
    const record = body as Record<string, unknown>;
    for (const field of rules.required) {
      const v = record[field];
      if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) {
        ctx.addIssue({ code: "custom", path: [field], message: `${field} is required for ${kind}` });
      }
    }
    if (body.status !== undefined && rules.statuses.length > 0 && !rules.statuses.includes(body.status)) {
      ctx.addIssue({ code: "custom", path: ["status"], message: `status must be one of ${rules.statuses.join(", ")} for ${kind}` });
    }
    if (kind === "benchmark_metric" && body.status !== undefined) {
      ctx.addIssue({ code: "custom", path: ["status"], message: "benchmark_metric has no status" });
    }
  });
