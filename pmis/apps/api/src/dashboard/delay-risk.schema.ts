import { z } from "zod";

const rule = z
  .object({
    enabled: z.boolean(),
    weight: z.number().int().min(0).max(100),
    days: z.number().int().min(1).max(730),
    full_at: z.number().int().min(1).max(1000),
  })
  .strict();

/** PUT /settings/dashboard/delay-risk body (contract 0.15.1700). The database checks the ranges and the order again. */
export const delayRiskPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
    amber_from: z.number().int().min(1).max(99),
    red_from: z.number().int().min(2).max(100),
    rules: z
      .object({
        milestone_open_tasks: rule,
        repeated_snags: rule,
        slow_approvals: rule,
        late_warehouse_issue: rule,
      })
      .strict(),
  })
  .strict();

export const delayRiskListQuery = z
  .object({
    band: z.enum(["green", "amber", "red"]).optional(),
    site_id: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(500).default(100),
  })
  .strict();
