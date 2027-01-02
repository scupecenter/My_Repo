import { z } from "zod";

const reason = z.string().trim().min(3).max(1000);
const fieldKey = z.string().trim().regex(/^[A-Za-z0-9_]{1,40}(\.[A-Za-z0-9_]{1,40}){0,3}$/);

/** POST and PUT of an inbound source (migration 4084). The code cannot change. A new source starts switched off and in dry run. */
export const inboundSourceSchema = z
  .object({
    reason,
    code: z.string().trim().regex(/^[a-z][a-z0-9_-]{2,39}$/),
    label: z.string().trim().min(1).max(120),
    register_key: z.string().trim().min(1).max(80),
    record_type: z.string().trim().min(1).max(80).nullable().default(null),
    site_id: z.string().uuid().nullable().default(null),
    field_map: z.array(z.object({ from: fieldKey, to: z.string().trim().regex(/^[a-z][a-z0-9_]{0,40}$/) }).strict()).max(40).default([]),
    enabled: z.boolean().default(false),
    dry_run: z.boolean().default(true),
    daily_cap: z.number().int().min(1).max(5000).default(200),
    rate_per_min: z.number().int().min(1).max(600).default(60),
    ip_allowlist: z.array(z.string().trim().min(3).max(64)).max(50).default([]),
  })
  .strict();

export const inboundArchiveSchema = z.object({ reason, archived: z.boolean().default(true) }).strict();
export const inboundKeySchema = z.object({ reason, expires_at: z.string().datetime().nullable().default(null) }).strict();
export const inboundRevokeSchema = z.object({ reason }).strict();
export const inboundRetrySchema = z.object({ reason }).strict();

/** PUT of a source's retry policy (migration 9901, A9): off by default (legacy 5 tries, 1 minute x 3^attempt, then dead, no alert); the admin chooses the numbers and activates it. */
export const inboundRetryPolicySchema = z
  .object({
    reason,
    retry_policy_enabled: z.boolean().default(false),
    retry_max_attempts: z.number().int().min(1).max(20).default(5),
    retry_backoff_base_seconds: z.number().int().min(5).max(86400).default(60),
    retry_backoff_multiplier: z.number().min(1).max(10).default(3),
    retry_backoff_max_seconds: z.number().int().min(5).max(604800).default(1620),
    retry_jitter_percent: z.number().int().min(0).max(50).default(0),
    retry_dead_letter_enabled: z.boolean().default(true),
    retry_alert_enabled: z.boolean().default(false),
    retry_alert_on: z.enum(["dead", "retry", "both"]).default("dead"),
  })
  .strict()
  .refine((b) => b.retry_backoff_max_seconds >= b.retry_backoff_base_seconds, { path: ["retry_backoff_max_seconds"], message: "At least the base backoff." });

/** POST /settings/integrations/inbound/sources/:id/mode (migration 4085): create entry drafts, or stage changes to existing records found by a match field. */
export const inboundModeSchema = z
  .object({ reason, mode: z.enum(["create_draft", "propose_change"]), match_field: z.string().trim().regex(/^[a-z][a-z0-9_]{0,40}$/).nullable().default(null) })
  .strict();
export const inboundDecideSchema = z.object({ reason, apply: z.boolean() }).strict();
export const inboundPreviewSchema = z.object({ body: z.record(z.string(), z.unknown()) }).strict();

/** POST /settings/integrations/inbound/files/:id/attach (migration 4086): the slot of the file's record that takes it. */
export const inboundFileAttachSchema = z.object({ reason, slot_id: z.string().uuid() }).strict();
export const inboundFileDiscardSchema = z.object({ reason }).strict();

/** PUT of a source's pull (migration 9433): the https URL the job timer asks on an interval, and an optional bearer token (null keeps it, clear_token drops it). */
export const inboundPullSchema = z
  .object({
    reason,
    pull_url: z.string().trim().max(500).nullable(),
    pull_interval_min: z.number().int().min(5).max(10080).default(60),
    pull_token: z.string().min(8).max(200).nullable().default(null),
    clear_token: z.boolean().default(false),
  })
  .strict();
