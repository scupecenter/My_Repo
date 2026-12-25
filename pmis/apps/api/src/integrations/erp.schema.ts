import { z } from "zod";
import { circuitSettingsSchema } from "./framework/circuit-breaker";

/** ERP linkage (migrations 9569-9579, docs/spec/erp-linkage.md): request bodies of the Integration doors. */

const code = z.string().regex(/^[a-z][a-z0-9_-]{2,39}$/);
const reason = z.string().trim().min(3).max(1000);
const channel = z.enum(["rest", "webhook", "file_sftp", "folder", "email"]);

export const integrationGlobalPutSchema = z.object({
  value: z.record(z.string(), z.unknown()),
  reason,
}).strict();

export const integrationLinkSaveSchema = z.object({
  code,
  label: z.string().trim().min(1).max(120),
  channel: channel.optional(),
  registers: z.array(z.string().trim().min(1).max(120)).max(100).optional(),
  mode: z.enum(["test", "live"]).optional(),
  enabled: z.boolean().optional(),
  contract_version: z.string().trim().min(1).max(40).optional(),
  retry: z.object({
    max_attempts: z.number().int().min(1).max(10).optional(),
    backoff: z.enum(["fixed", "exponential"]).optional(),
    base_seconds: z.number().int().min(5).max(86400).optional(),
    jitter: z.boolean().optional(),
  }).strict().optional(),
  dlq: z.object({
    requeue: z.enum(["never", "interval"]).optional(),
    interval_hours: z.number().int().min(1).max(720).optional(),
    cap: z.number().int().min(0).max(10).optional(),
  }).strict().optional(),
  circuit: circuitSettingsSchema.partial().strict().optional(),
  schedule: z.object({
    kind: z.enum(["pull", "push", "reconciliation", "health"]).optional(),
    every_minutes: z.number().int().min(5).max(10080).optional(),
  }).strict().optional(),
  idempotency_required: z.boolean().optional(),
  provenance_enabled: z.boolean().optional(),
  conflict_policy: z.enum(["queue", "system_wins", "newest_wins"]).optional(),
  transforms: z.object({
    enabled: z.boolean().optional(),
    allowed_ops: z.array(z.enum(["constant", "format", "concat"])).max(10).optional(),
  }).strict().optional(),
  mask_list: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
  mask_mode: z.enum(["drop", "hash"]).optional(),
  entity_map: z.record(z.string(), z.unknown()).optional(),
  fiscal_periods: z.record(z.string(), z.unknown()).optional(),
  attach: z.object({ enabled: z.boolean().optional(), direction: z.enum(["in", "out", "both"]).optional() }).strict().optional(),
  edi_template: z.string().trim().min(1).max(40).nullable().optional(),
  mtls: z.object({ enabled: z.boolean().optional() }).strict().optional(),
  silence_window: z.string().trim().max(120).nullable().optional(),
  reason,
}).strict();

export const integrationArchiveSchema = z.object({ archived: z.boolean(), reason }).strict();

export const integrationIdentitySchema = z.object({
  link_id: z.string().uuid(),
  label: z.string().trim().min(1).max(120),
  prefixes: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  expires_at: z.string().datetime(),
  ip_allowlist: z.array(z.string().trim().min(1).max(64)).max(100).optional(),
  reason,
}).strict();

export const integrationRevokeSchema = z.object({ reason }).strict();

export const integrationValueMapsPutSchema = z.object({
  rows: z.array(z.object({
    field_code: z.string().regex(/^[a-z][a-z0-9_]{0,40}$/),
    map_kind: z.enum(["value", "currency", "uom"]).optional(),
    from_value: z.string().min(1).max(200),
    to_value: z.string().min(1).max(200),
    precision: z.number().int().min(0).max(6).nullable().optional(),
    sort: z.number().int().min(0).max(10000).optional(),
  }).strict()).max(2000),
  reason,
}).strict();

export const integrationSubscriptionSchema = z.object({
  link_id: z.string().uuid(),
  label: z.string().trim().min(1).max(120),
  target: z.string().regex(/^https:\/\/[^/\s]/).max(500),
  secret: z.string().min(8).max(200).optional(),
  events: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
  active: z.boolean().optional(),
  masked_fields: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
  reason,
}).strict();

export const integrationEdiTemplateSchema = z.object({
  code,
  label: z.string().trim().min(1).max(120),
  direction: z.enum(["in", "out", "both"]).optional(),
  format: z.enum(["json", "csv", "fixed", "xml", "edifact"]).optional(),
  spec: z.record(z.string(), z.unknown()).optional(),
  enabled: z.boolean().optional(),
  reason,
}).strict();

export const integrationResolveSchema = z.object({
  resolution: z.enum(["erp_wins", "system_wins", "newest_wins", "manual"]),
  reason,
}).strict();

export const integrationRunNowSchema = z.object({
  kind: z.enum(["pull", "push", "reconciliation", "health"]),
  reason,
}).strict();

export const integrationReasonOnlySchema = z.object({ reason }).strict();

/** POST /integration/links/:id/silence: health alerts for the link stay quiet until the timestamp. */
export const integrationSilenceSchema = z.object({
  until: z.string().datetime(),
  reason,
}).strict();

/** PUT /integration/ownership: which side owns a field of a register (owner) and whether an edit of a field the other side
 * owns only warns (owner_warn_on_edit true) or is refused (false). */
export const integrationOwnershipPutSchema = z.object({
  register: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  field: z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  owner: z.enum(["this_system", "erp", "shared"]),
  owner_warn_on_edit: z.boolean(),
  reason,
}).strict();

/** PUT /integration/links/:id/policies: the per-link operating policies (whole-set, If-Match on the link's row_version). */
export const integrationLinkPoliciesPutSchema = z.object({
  schedule: z.object({
    kind: z.enum(["pull", "push", "reconciliation", "health"]).optional(),
    every_minutes: z.number().int().min(5).max(10080).optional(),
  }).strict().nullable().optional(),
  dlq: z.object({
    requeue: z.enum(["never", "interval"]).optional(),
    interval_hours: z.number().int().min(1).max(720).optional(),
    cap: z.number().int().min(0).max(10).optional(),
  }).strict().nullable().optional(),
  circuit: circuitSettingsSchema.partial().strict().nullable().optional(),
  idempotency_required: z.boolean().optional(),
  provenance_enabled: z.boolean().optional(),
  conflict_policy: z.enum(["queue", "erp_wins", "system_wins", "newest_wins"]).optional(),
  mask_list: z.array(z.string().trim().min(1).max(120)).max(200).optional(),
  mask_mode: z.enum(["drop", "hash"]).optional(),
  reason,
}).strict();

export const integrationReconcileSchema = z.object({
  register_key: z.string().trim().min(1).max(120),
  rows: z.array(z.object({
    ref: z.string().min(1).max(200),
    fields: z.record(z.string(), z.unknown()).optional(),
  }).strict()).min(1).max(5000),
  reason,
}).strict();

export const integrationInboundLinkSchema = z.object({
  link_id: z.string().uuid().nullable(),
  match_mode: z.enum(["create", "match", "upsert"]),
  match_key: z.string().trim().min(1).max(120).nullable().optional(),
  ops_enabled: z.boolean().optional(),
  reason,
}).strict();

/** The one connector registry (9580): a connector registers kind/labels/category/capabilities once. */
export const connectorBody = z.object({
  kind: z.string().trim().regex(/^[a-z][a-z0-9_-]{1,39}$/),
  label_en: z.string().trim().min(1).max(80),
  label_ar: z.string().trim().min(1).max(80),
  category: z.enum(['erp', 'tracker', 'messaging', 'calendar', 'schedule', 'identity', 'signing', 'release', 'generic']),
  capabilities: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  settings_key: z.string().trim().min(1).max(80).nullable().optional(),
  owner_engine: z.string().trim().min(1).max(40).optional(),
  enabled: z.boolean().optional(),
  reason: z.string().trim().min(3).max(1000),
}).strict();
