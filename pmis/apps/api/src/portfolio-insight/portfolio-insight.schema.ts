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
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional();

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
    decided_by: z.guid().nullable().optional(), decided_at: z.string().max(64).nullable().optional(),
    status: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
