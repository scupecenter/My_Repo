import { z } from "zod";

/** The eight O&M lifecycle stages, in order (migration 999746). */
export const OM_STAGES = [
  "IN_EXECUTION",
  "READINESS",
  "PAC",
  "HYPERCARE_DLP",
  "FAULT",
  "CUSTOMER_SITE",
  "FAC",
  "RETENTION",
] as const;
export type OmStage = (typeof OM_STAGES)[number];

/** POST /dashboard/om-workspace/sites/{site_id}/lifecycle body. The database checks the same rules again. */
export const omLifecycleTransitionSchema = z
  .object({
    to_stage: z.enum(OM_STAGES),
    reason: z.string().trim().min(3).max(1000),
    spare_status: z.enum(["available", "reserved", "missing"]).optional(),
    spare_ref: z.string().trim().min(1).max(200).optional(),
    fault_ref: z.string().trim().min(1).max(200).optional(),
    customer_site_ref: z.string().trim().min(1).max(200).optional(),
    sub_wo_ref: z.string().trim().min(1).max(200).optional(),
    evidence_ref: z.string().trim().min(1).max(500).optional(),
    retention_percent: z.number().gt(0).max(100).optional(),
  })
  .strict();

export const omSiteIdSchema = z.string().uuid();
