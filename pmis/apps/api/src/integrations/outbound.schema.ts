import { z } from "zod";

/** The notification kinds a destination may listen to (the database checks the same list). */
export const OUTBOUND_EVENT_KINDS = [
  "task_assigned",
  "task_rejected",
  "reassigned",
  "assignment_request",
  "followed_change",
  "site_draft_assigned",
  "site_draft_approved",
  "site_draft_returned",
  "absence_alert",
  "import_batch",
  "record_created",
  "record_status_changed",
  "record_approved",
  "record_deleted",
  "bi_dataset_changed",
  "sla_not_started",
  "sla_missing_attachment",
  "sla_escalation",
  "sla_near_max",
  "sla_exceeded",
  "sla_record_breach",
  "sla_record_warning",
  "sla_record_overdue",
  "sla_task_warning",
  "sla_task_overdue",
  "due_date",
  "expiry_radar",
  "team_safety_cert",
  "alert_rule",
  "snag_raised",
  "snag_closed",
  "risk_raised",
  "risk_changed",
  "approval_due",
  "record_rejected",
  "record_cancelled",
  "gate_passed",
  "attendance_punched",
  "steering_decision",
] as const;

const reason = z.string().trim().min(3).max(1000);

/** PUT /settings/integrations/outbound/enabled (contract 0.15.475). */
export const outboundEnabledPutSchema = z.object({ reason, enabled: z.boolean() }).strict();

/** POST and PUT of a destination. A webhook needs an https URL; the secret is required on create and optional (kept) on update. */
export const outboundDestinationSchema = z
  .object({
    reason,
    kind: z.union([z.enum(["webhook", "email", "chat", "whatsapp", "sms", "telegram", "mock"]), z.string().regex(/^custom_[a-z][a-z0-9_]{1,39}$/)]),
    /** N-094: slack or teams for a chat destination (checked against the URL host), signed for a webhook or email. Optional: worked out from the URL when absent. */
    format: z.enum(["signed", "slack", "teams"]).optional(),
    label: z.string().trim().min(1).max(120),
    target: z.string().trim().min(5).max(500),
    secret: z.string().min(16).max(200).optional(),
    events: z.array(z.enum(OUTBOUND_EVENT_KINDS)).min(1).max(OUTBOUND_EVENT_KINDS.length),
    /** Registers a record event applies to; empty means every register. The database checks the keys exist. */
    registers: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
    active: z.boolean().default(false),
    /** Test-fingerprint proof (packages 6/9): required to activate a webhook/chat/custom destination. */
    activation_proof: z.object({ v: z.literal(1), exp: z.number(), mac: z.string().regex(/^[0-9a-f]{64}$/) }).strict().optional(),
  })
  .strict();

export const outboundArchiveSchema = z.object({ reason, archived: z.boolean().default(true) }).strict();

/** PUT /settings/integrations/outbound/channels/{key} (contract 0.15.4038). The key is write-only: optional on update, kept when absent, removed with clear_key. */
export const outboundChannelSchema = z
  .object({
    reason,
    enabled: z.boolean(),
    provider: z.enum(["default", "twilio", "vonage", "custom"]).default("default"),
    sender: z.string().trim().max(100).default(""),
    secret: z.string().min(8).max(500).optional(),
    clear_key: z.boolean().default(false),
    /** send to the profile phone of the person a notice is for (whatsapp and sms only); kept when absent */
    to_recipient: z.boolean().optional(),
    templates: z.record(z.string().max(60), z.string().min(1).max(500)).default({}),
    max_attempts: z.number().int().min(1).max(8),
    backoff_minutes: z.array(z.number().int().min(1).max(1440)).min(1).max(8),
    version: z.number().int().min(0).optional(),
    /** Test-fingerprint proof (package 6): required to enable a custom channel. */
    activation_proof: z.object({ v: z.literal(1), exp: z.number(), mac: z.string().regex(/^[0-9a-f]{64}$/) }).strict().optional(),
  })
  .strict();

export const outboundChannelKeySchema = z.union([z.enum(["whatsapp", "sms", "telegram", "mock"]), z.string().regex(/^custom_[a-z][a-z0-9_]{1,39}$/)]);

/** POST /settings/integrations/outbound/channels/custom (9627): one admin-defined channel, created OFF. */
export const outboundCustomChannelSchema = z.object({
  reason,
  definition: z.object({
    key: z.string().regex(/^custom_[a-z][a-z0-9_]{1,39}$/),
    label_en: z.string().trim().min(1).max(80),
    label_ar: z.string().trim().min(1).max(80),
    /** created OFF; the admin turns it on after a test send (central definition contract) */
    enabled: z.literal(false).default(false),
    endpoint: z.string().trim().min(1).max(500),
    method: z.enum(["POST", "PUT"]).default("POST"),
    auth: z.enum(["none", "bearer", "basic", "api_key_header", "hmac_sha256"]),
    auth_header: z.string().trim().max(64).optional(),
    timestamp_header: z.string().trim().max(64).optional(),
    nonce_header: z.string().trim().max(64).optional(),
    delivery_header: z.string().trim().max(64).optional(),
    sender: z.string().trim().max(100).default(""),
    payload_template: z.string().min(1).max(2000),
    templates: z.record(z.string().max(60), z.string().min(1).max(500)).default({}),
    events: z.array(z.enum(OUTBOUND_EVENT_KINDS)).min(1).max(OUTBOUND_EVENT_KINDS.length),
    max_text: z.number().int().min(1).max(4000).default(1000),
    max_attempts: z.number().int().min(1).max(8).default(3),
    backoff_minutes: z.array(z.number().int().min(1).max(1440)).min(1).max(8).default([1, 5, 30]),
    headers: z.record(z.string().max(64), z.string().max(200)).optional(),
  }).strict(),
  secret: z.string().min(1).max(500).optional(),
}).strict();
export const outboundReasonSchema = z.object({ reason }).strict();

/**
 * N-094: the one line a Slack or Teams chat destination posts:
 * "<product name>: <notice kind> - <title>". The kind is the event key with
 * its underscores read as spaces ("notice" when there is none); the title is
 * flattened to one line and capped at 300 characters. No body, amount,
 * recipient or link is ever included.
 */
export function chatText(payload: { event?: unknown; title?: unknown }, productName = "PMIS"): string {
  const oneLine = (value: unknown): string =>
    typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  const product = oneLine(productName) || "PMIS";
  const kind = oneLine(typeof payload?.event === "string" ? payload.event.replace(/[_-]+/g, " ") : "") || "notice";
  const title = oneLine(payload?.title).slice(0, 300).trimEnd();
  return title ? `${product}: ${kind} - ${title}` : `${product}: ${kind}`;
}

/** POST /settings/integrations/outbound/inbound (packages 6/9): apply one
 * inbound provider row through the admin custom field map + FK links +
 * conflict policy. No secret material is accepted or returned. */
export const outboundInboundSchema = z.object({
  reason,
  destination_id: z.string().uuid(),
  external_id: z.string().trim().min(1).max(200),
  row: z.record(z.string().max(80), z.unknown()),
  field_map: z.array(z.object({
    source: z.string().trim().min(1).max(200), target: z.string().trim().min(1).max(120),
    required: z.boolean().optional(),
    transform: z.enum(["trim", "lower", "upper", "number", "boolean", "iso_date"]).optional(),
    fk_entity: z.string().trim().min(1).max(80).optional(),
    default_value: z.unknown().optional(),
  }).strict()).min(1).max(100),
  conflict_policy: z.enum(["manual", "external_wins", "local_wins", "newest_wins"]).default("manual"),
  local: z.record(z.string().max(80), z.unknown()).nullable().optional(),
  provider_updated_at: z.string().datetime().nullable().optional(),
  local_updated_at: z.string().datetime().nullable().optional(),
  /** external id -> local id per FK entity, resolved by the caller from real links. */
  fk_links: z.record(z.string().max(80), z.record(z.string().max(200), z.string().max(200))).default({}),
}).strict();
