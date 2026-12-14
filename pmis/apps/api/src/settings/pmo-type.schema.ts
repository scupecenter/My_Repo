import { z } from "zod";

/** PUT /settings/pmo-type body (PMO-13). The database checks the type again. */
const band = z.number().min(0).max(1_000_000_000_000);
const approver = z.enum(["programme_manager", "pmo", "portfolio_board"]);

/** Governance limits (arch P5): delegation bands, exception tolerances, risk appetite/reserve. All OFF by default. */
export const pmoGovernanceLimitsSchema = z
  .object({
    version: z.number().int().min(0).optional(),
    enabled: z.boolean(),
    financial_delegation: z.object({
      enabled: z.boolean(),
      currency: z.string().regex(/^[A-Z]{3}$/),
      bands: z.object({
        project_manager: band, programme_manager: band, pmo: band, portfolio_board: band,
      }).strict(),
      require_second_approver_above: band.nullable(),
    }).strict(),
    tolerances: z.object({
      enabled: z.boolean(),
      cost_pct: z.number().min(0).max(1000),
      schedule_days: z.number().min(0).max(3650),
      scope_pct: z.number().min(0).max(1000),
      benefit_pct: z.number().min(0).max(1000),
      escalate_to: approver,
    }).strict(),
    compliance: z.object({
      enabled: z.boolean(),
      required_checks: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,60}$/)).max(50),
    }).strict().optional(),
    risk: z.object({
      enabled: z.boolean(),
      appetite: z.enum(["low", "moderate", "high"]),
      max_single_exposure: band,
      reserve_pct: z.number().min(0).max(100),
      reserve_release_requires: approver,
    }).strict(),
  })
  .strict();

export const pmoTypeSaveSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    type: z.enum(["supportive", "controlling", "directive", "strategic"]),
    governance_limits: pmoGovernanceLimitsSchema.optional(),
  })
  .strict();
