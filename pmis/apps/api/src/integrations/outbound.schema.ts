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
] as const;

const reason = z.string().trim().min(3).max(1000);

/** PUT /settings/integrations/outbound/enabled (contract 0.15.475). */
export const outboundEnabledPutSchema = z.object({ reason, enabled: z.boolean() }).strict();

/** POST and PUT of a destination. A webhook needs an https URL; the secret is required on create and optional (kept) on update. */
export const outboundDestinationSchema = z
  .object({
    reason,
    kind: z.enum(["webhook", "email", "chat"]),
    /** N-094: slack or teams for a chat destination (checked against the URL host), signed for a webhook or email. Optional: worked out from the URL when absent. */
    format: z.enum(["signed", "slack", "teams"]).optional(),
    label: z.string().trim().min(1).max(120),
    target: z.string().trim().min(5).max(500),
    secret: z.string().min(16).max(200).optional(),
    events: z.array(z.enum(OUTBOUND_EVENT_KINDS)).min(1).max(OUTBOUND_EVENT_KINDS.length),
    /** Registers a record event applies to; empty means every register. The database checks the keys exist. */
    registers: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
    active: z.boolean().default(true),
  })
  .strict();

export const outboundArchiveSchema = z.object({ reason, archived: z.boolean().default(true) }).strict();

/** The whole message of a chat destination: the product name (default PMIS), the kind and the title, nothing else (no body, amount, recipient or link). One line, title at most 300 characters. */
export function chatText(payload: { event?: unknown; title?: unknown }, productName = "PMIS"): string {
  const ev = typeof payload.event === "string" ? payload.event.replace(/_/g, " ") : "notice";
  const title = typeof payload.title === "string" ? payload.title.replace(/[\r\n]+/g, " ").slice(0, 300) : "";
  return `${productName}: ${ev}${title ? ` - ${title}` : ""}`;
}
