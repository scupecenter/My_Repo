import { z } from "zod";

export const siteHealthQuerySchema = z
  .object({
    region_id: z.coerce.number().int().positive().optional(),
    health: z.enum(["green", "amber", "red"]).optional(),
    q: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .strict();
