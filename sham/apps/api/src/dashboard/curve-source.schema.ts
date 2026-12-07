import { z } from "zod";

/** PUT /settings/dashboard/curve-source body (contract 0.15.1190). The database checks the same rule again. */
export const curveSourcePutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    source: z.enum(["snapshots", "tasks", "tasks_reports"]),
  })
  .strict();
