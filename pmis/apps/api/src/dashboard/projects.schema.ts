import { z } from "zod";

/** PUT /settings/multi-project body (contract 0.15.7226). The database checks the shape again. */
export const multiProjectPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    enabled: z.boolean(),
    picker_after_login: z.boolean(),
    switcher_visible: z.boolean(),
    default_project_code: z.string().trim().min(1).max(64),
    allow_cross_project_links: z.boolean(),
    portfolio_readonly: z.boolean(),
    isolation: z.boolean().optional(),
  })
  .strict();

export const defaultProjectSchema = z.object({ code: z.string().trim().min(1).max(64) }).strict();
