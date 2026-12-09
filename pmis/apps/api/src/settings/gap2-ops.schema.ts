import { z } from "zod";

/** GAP2-12..18 operations automation settings (migration 9121). The database checks the same closed shape again. */
const checklistItem = z.object({
  label_en: z.string().trim().min(1).max(200),
  label_ar: z.string().trim().max(200).nullable().optional(),
  required: z.boolean().optional(),
}).strict();
const sparePart = z.object({
  item_id: z.guid(),
  qty: z.number().gt(0).max(999_999),
}).strict();

export const gap2OpsConfigSchema = z.object({
  warehouse_auto_po: z.object({
    enabled: z.boolean(),
    register_key: z.string().trim().min(1).max(60).nullable(),
    record_type: z.string().trim().max(40).nullable(),
    group_by_supplier: z.boolean(),
  }).strict(),
  pm_auto_wo: z.object({
    enabled: z.boolean(),
    lead_days: z.number().int().min(0).max(90),
  }).strict(),
  pm_profiles: z.array(z.object({
    schedule_id: z.string().regex(/^[a-z0-9-]{3,40}$/),
    auto_generate: z.boolean(),
    checklist: z.array(checklistItem).max(100),
    spare_parts: z.array(sparePart).max(100),
  }).strict()).max(100),
  report_subscriptions: z.object({
    enabled: z.boolean(),
    max_subscribers: z.number().int().min(1).max(200),
  }).strict(),
  settings_sandbox: z.object({
    enabled: z.boolean(),
    require_test_before_promote: z.boolean(),
  }).strict(),
  retention: z.object({
    enabled: z.boolean(),
    deletion_enabled: z.boolean(),
    grace_days: z.number().int().min(0).max(3650),
    per_type: z.array(z.object({
      type_key: z.string().trim().min(1).max(80),
      retain_days: z.number().int().min(1).max(36500),
      action: z.enum(["hide", "delete"]),
    }).strict()).max(100),
  }).strict(),
}).strict();

export type Gap2OpsConfig = z.infer<typeof gap2OpsConfigSchema>;

export const gap2OpsPutSchema = z.object({
  reason: z.string().trim().min(3).max(1000),
  config: gap2OpsConfigSchema,
}).strict();

export const reasonSchema = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();

export const subscriptionSchema = z.object({
  schedule_id: z.string().trim().min(1).max(80),
  subscriber_user_id: z.guid(),
  active: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();

/** The proposed value of a sandbox draft: the stored envelope ({version, config} / {version, schedules}) or, for gap2.ops, the bare config. Checked again in gap2_sandbox_create (9125). */
export const sandboxCreateSchema = z.object({
  setting_key: z.enum(["gap2.ops", "pm.schedules"]),
  proposed: z.record(z.string(), z.unknown()),
  reason: z.string().trim().min(3).max(1000),
}).strict().superRefine((b, ctx) => {
  const bad = (message: string) => ctx.addIssue({ code: "custom", path: ["proposed"], message });
  if (JSON.stringify(b.proposed).length > 200_000) return bad("At most 200 kB.");
  if (b.setting_key === "gap2.ops") {
    const hasConfig = "config" in b.proposed;
    const extra = hasConfig ? Object.keys(b.proposed).filter((k) => k !== "version" && k !== "config") : [];
    if (extra.length) return bad(`Unknown key: ${extra[0]}.`);
    if (hasConfig && b.proposed.version !== undefined && !Number.isInteger(b.proposed.version)) return bad("version must be an integer.");
    if (!gap2OpsConfigSchema.safeParse(hasConfig ? b.proposed.config : b.proposed).success) bad("The proposed config does not match the operations settings.");
  } else {
    const extra = Object.keys(b.proposed).filter((k) => k !== "version" && k !== "schedules");
    if (extra.length) return bad(`Unknown key: ${extra[0]}.`);
    if (!Array.isArray(b.proposed.schedules) || b.proposed.schedules.length > 100) bad("schedules must be a list of at most 100.");
  }
});

export const holdSchema = z.object({
  type_key: z.string().trim().min(1).max(80),
  entity_id: z.string().trim().min(1).max(80),
  active: z.boolean(),
  reason: z.string().trim().min(3).max(1000),
}).strict();
