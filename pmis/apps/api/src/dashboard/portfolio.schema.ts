import { z } from "zod";

/** PUT /settings/dashboard/portfolio body (contract 0.15.2003). The database checks the shape again. */
export const portfolioPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
  })
  .strict();

/** POST /project-portfolios body (contract 0.15.9343). The database checks the shape again. */
export const portfolioCreateSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    code: z.string().trim().min(2).max(32),
    name_en: z.string().trim().min(1).max(200),
    name_ar: z.string().trim().max(200).optional(),
  })
  .strict();

/** POST /project-portfolios/assign body (contract 0.15.9343). portfolio_code null takes the project out of its portfolio. */
export const portfolioAssignSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    project_id: z.string().uuid(),
    portfolio_code: z.string().trim().min(2).max(32).nullable(),
  })
  .strict();
