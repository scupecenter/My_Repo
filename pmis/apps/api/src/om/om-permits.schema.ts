import { z } from "zod";

/** Bodies for /om/operations/permits|ptw|windows (migration 999752,
 * items 43/49/50). Database doors re-check the same rules. */
const isoDateTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const omPermitObligationSchema = z.object({
  region_id: z.number().int().positive(),
  contract_id: z.guid().nullable().optional(),
  site_id: z.guid(),
  project_id: z.guid().nullable().optional(),
  permit_record_id: z.guid().nullable().optional(),
  kind: z.enum(["lease", "permit"]),
  mandatory: z.boolean().default(true),
  valid_from: isoDate.nullable().optional(),
  valid_to: isoDate.nullable().optional(),
  monthly_amount: z.number().nonnegative().nullable().optional(),
  currency: z.string().trim().length(3).nullable().optional(),
  status: z.enum(["active", "renewed", "expired", "terminated"]).default("active"),
}).strict();

export const omPtwSchema = z.object({
  id: z.guid().nullable().optional(),
  // REL-04: one action per call; request creates, the rest transition.
  action: z.enum(["request", "approve", "start", "release_lock", "break_glass", "close"]).optional(),
  region_id: z.number().int().positive().optional(),
  work_order_record_id: z.guid().nullable().optional(),
  site_id: z.guid().optional(),
  energy_level: z.enum(["low", "high"]).nullable().optional(),
  asset_id: z.guid().nullable().optional(),
  permit_record_id: z.guid().nullable().optional(),
  requires_loto: z.boolean().default(false),
  ttl_expires_at: isoDateTime.nullable().optional(),
  lock_owner_id: z.guid().nullable().optional(),
  // lock_released_by is never accepted from the payload: the door takes
  // it from the signed-in actor (REL-04).
  break_glass_reason: z.string().trim().min(3).max(1000).nullable().optional(),
}).strict().refine((v) => (v.id ? !!v.action && v.action !== "request"
  : !!v.region_id && !!v.site_id), {
  message: "request needs region_id and site_id; a transition needs id and action",
});

export const omWindowSchema = z.object({
  region_id: z.number().int().positive(),
  scope_kind: z.enum(["system", "region", "site", "asset_class", "project"]),
  scope_ref: z.string().trim().max(200).nullable().optional(),
  site_id: z.guid().nullable().optional(),
  project_id: z.guid().nullable().optional(),
  asset_class: z.string().trim().max(100).nullable().optional(),
  starts_at: isoDateTime,
  ends_at: isoDateTime,
  freeze: z.boolean().default(false),
  status: z.enum(["approved", "active", "done", "cancelled"]).default("approved"),
}).strict().refine((v) => Date.parse(v.ends_at) > Date.parse(v.starts_at), {
  message: "ends_at must be after starts_at",
}).refine((v) => v.scope_kind !== "site" || !!v.site_id, {
  message: "site scope requires site_id",
}).refine((v) => v.scope_kind !== "project" || !!v.project_id, {
  message: "project scope requires project_id",
});

export const omPermitsBoardSchema = z.object({
  region_id: z.number().int().positive().nullable().optional(),
}).strict();

/** Pure mirrors of the DB gates (999752) for tests/UI explanation. */
export function omPermitGate(input: {
  mandatory: boolean; validTo: string | null; today: string; emergency: boolean;
}): { allowed: boolean; exception: boolean } {
  const expired = input.mandatory && !!input.validTo && input.validTo < input.today;
  return { allowed: !expired || input.emergency, exception: expired && input.emergency };
}

export function omPtwGate(input: {
  status: string; ttlExpiresAt: string | null; now: string;
  requiresLoto: boolean; lockOwnerId: string | null;
  lockReleasedBy: string | null; breakGlassReason?: string | null;
}): { allowed: boolean; reason?: string } {
  if (input.status === "in_progress" && input.ttlExpiresAt && input.ttlExpiresAt < input.now) {
    return { allowed: false, reason: "PTW expired" };
  }
  if (input.status === "closed" && input.requiresLoto && input.lockOwnerId && !input.lockReleasedBy) {
    return { allowed: false, reason: "LOTO not released" };
  }
  if (input.lockReleasedBy && input.lockOwnerId
      && input.lockReleasedBy !== input.lockOwnerId && !input.breakGlassReason) {
    return { allowed: false, reason: "break-glass reason required" };
  }
  return { allowed: true };
}

export function omFreezeGate(input: {
  freeze: boolean; emergency: boolean; approved: boolean;
}): { allowed: boolean; exception: boolean } {
  if (!input.freeze) return { allowed: true, exception: false };
  const exception = input.emergency || input.approved;
  return { allowed: exception, exception };
}

export const OM_PERMITS_CAN_EXECUTE = false as const;
