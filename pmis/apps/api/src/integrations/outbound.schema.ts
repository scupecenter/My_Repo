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
] as const;

const reason = z.string().trim().min(3).max(1000);

/** PUT /settings/integrations/outbound/enabled (contract 0.15.475). */
export const outboundEnabledPutSchema = z.object({ reason, enabled: z.boolean() }).strict();

/** POST and PUT of a destination. A webhook needs an https URL; the secret is required on create and optional (kept) on update. */
export const outboundDestinationSchema = z
  .object({
    reason,
    kind: z.enum(["webhook", "email"]),
    /** N-094: "signed" is the HMAC webhook. "slack" and "teams" post {"text"} to an incoming-webhook URL, which is the secret (target = that URL). Webhook only. */
    format: z.enum(["signed", "slack", "teams"]).default("signed"),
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

/** The hosts an incoming-webhook URL of each chat product may have. Anything else is refused (the URL is a credential and must not be sent to an arbitrary host). */
export const CHAT_HOSTS: Record<"slack" | "teams", RegExp[]> = {
  slack: [/^hooks\.slack\.com$/],
  teams: [/\.webhook\.office\.com$/, /^outlook\.office\.com$/, /\.logic\.azure\.com$/, /\.api\.powerplatform\.com$/],
};

/** Returns an error text when the URL is not an https incoming-webhook URL of the chat product, else null. */
export function chatUrlError(format: "slack" | "teams", raw: string): string | null {
  let u: URL;
  try { u = new URL(raw); } catch { return "An https URL."; }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return "An https URL.";
  const host = u.hostname.toLowerCase();
  return CHAT_HOSTS[format].some((r) => r.test(host)) ? null : format === "slack" ? "A Slack incoming-webhook URL (hooks.slack.com)." : "A Microsoft Teams webhook or workflow URL.";
}

/** The whole message of a chat destination: the product name (default PMIS), the kind and the title, nothing else (no body, amount, recipient or link). */
export function chatText(payload: { event?: unknown; title?: unknown }, productName = "PMIS"): string {
  const ev = typeof payload.event === "string" ? payload.event.replace(/_/g, " ") : "notice";
  const title = typeof payload.title === "string" ? payload.title.replace(/[\r\n]+/g, " ").slice(0, 300) : "";
  return `${productName}: ${ev}${title ? ` - ${title}` : ""}`;
}
