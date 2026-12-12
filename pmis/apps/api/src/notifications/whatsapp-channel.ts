/**
 * WhatsApp channel settings (N-063): the complete settings of the WhatsApp channel,
 * all present and OFF by default. The row lives in `outbound_channels` (migration 4038
 * of open PR #2819); this module creates no table and no migration. It holds the
 * defaults, the provider catalogue, the per-event built-in templates and the validation
 * the settings door calls when it saves the channel (merge step M-3 in the spec); the
 * door of #2819 remains the authority and enforces the same rules in the database.
 *
 * Activation order for the owner: master switch, channel key and settings, a
 * destination (a number or group the owner chooses, organisation level), a test
 * message, then the channel on. No credentials are hardcoded: every value is entered
 * by the admin. No per-person phone data: destinations are organisation level (N-063
 * excludes per-person phone numbers and opt-in; `to_recipient` below stays off unless
 * the owner enables it, and it only ever addresses the destination the owner chose).
 */
import {
  WHATSAPP_PROVIDER,
  WhatsappAdapter,
  renderWhatsappMessage,
  type ChannelConfig,
  type WhatsappProvider,
} from "./whatsapp.adapter";

export { WHATSAPP_PROVIDER, WHATSAPP_MAX_TEXT, DEFAULT_TEMPLATE } from "./whatsapp.adapter";

/** The notification kinds a per-event template may override. The settings door remains the authority (`outbound_event_kinds()`); a kind outside it is refused on save. */
export const WHATSAPP_TEMPLATE_EVENTS: readonly string[] = [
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
  "approval_due",
  "sla_escalation",
  "sla_not_started",
  "sla_missing_attachment",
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
];

/** The built-in templates: the default, plus the per-event texts that differ from it. Placeholders: {title}, {event}, {link}, {at}. No recipient name, no body of the notice. */
export const WHATSAPP_BUILTIN_TEMPLATES: Readonly<Record<string, string>> = {
  default: "{title}\n{link}",
  approval_due: "Approval due: {title}\n{link}",
  sla_escalation: "SLA escalation: {title}\n{link}",
  expiry_radar: "Expiry: {title}\n{link}",
  due_date: "Due: {title}\n{link}",
};

/** The one real provider of this channel: the WhatsApp Business Cloud API. A second provider is a new adapter, not a setting. */
export const WHATSAPP_PROVIDER_OPTIONS: readonly { value: WhatsappProvider; note: string }[] = [
  { value: "whatsapp-business-cloud", note: "WhatsApp Business Cloud API (graph.facebook.com)." },
];

/** The complete settings of the channel as the settings door reads and writes them. */
export interface WhatsappChannelSettings {
  enabled: boolean;
  provider: WhatsappProvider;
  sender: string;
  /** Write-only: never returned by the door (`has_key` only) and never in an audit row. */
  has_key: boolean;
  /** Send to the person the notice is for (the destination the owner chose); off by default. */
  to_recipient: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
}

/** The seeded row: everything off, no key, the built-in default template. */
export function whatsappChannelDefaults(): WhatsappChannelSettings {
  return {
    enabled: false,
    provider: WHATSAPP_PROVIDER,
    sender: "",
    has_key: false,
    to_recipient: false,
    templates: { default: WHATSAPP_BUILTIN_TEMPLATES.default as string },
    max_attempts: 3,
    backoff_minutes: [1, 5, 30],
  };
}

/** The settings as the adapter sees them (the key itself never travels in this shape). */
export function whatsappChannelConfig(s: WhatsappChannelSettings): ChannelConfig {
  return {
    provider: s.provider,
    sender: s.sender,
    templates: s.templates,
    max_attempts: s.max_attempts,
    backoff_minutes: s.backoff_minutes,
  };
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * The field errors of a save, in the order the door reports them; empty means the save
 * is valid. The key is optional on update (an absent key keeps the saved one); a key
 * that is present must have the provider shape. Turning the channel on needs the key
 * and the sender. Mirrors the door of #2819 (migration 4038) exactly, including the
 * template rule (1 to 500 characters; only {title}, {event}, {link} and {at}).
 */
export function validateWhatsappChannelSettings(input: unknown): string[] {
  const errs: string[] = [];
  if (!isRecord(input)) return ["A settings object is required."];
  const cfg = input as unknown as ChannelConfig & { secret?: unknown; to_recipient?: unknown; enabled?: unknown };
  const adapter = new WhatsappAdapter();
  if (typeof cfg.enabled !== "boolean") errs.push("/enabled: true or false.");
  if (typeof cfg.to_recipient !== "undefined" && typeof cfg.to_recipient !== "boolean") errs.push("/to_recipient: true or false.");
  const bad = adapter.validate({
    provider: typeof cfg.provider === "string" ? cfg.provider : "",
    sender: typeof cfg.sender === "string" ? cfg.sender : "",
    templates: isRecord(cfg.templates) ? (cfg.templates as Record<string, string>) : {},
    max_attempts: typeof cfg.max_attempts === "number" ? cfg.max_attempts : Number.NaN,
    backoff_minutes: Array.isArray(cfg.backoff_minutes) ? cfg.backoff_minutes : [],
  });
  if (bad) errs.push(bad);
  if (isRecord(cfg.templates)) {
    for (const k of Object.keys(cfg.templates)) {
      if (k !== "default" && k !== "approved_template_name" && k !== "approved_template_language" && !WHATSAPP_TEMPLATE_EVENTS.includes(k)) errs.push(`/templates/${k}: default or a notification kind.`);
    }
  } else if (typeof cfg.templates !== "undefined") {
    errs.push("/templates: an object of texts.");
  }
  if (typeof cfg.secret !== "undefined") {
    if (typeof cfg.secret !== "string") errs.push("/secret: a text key.");
    else {
      const secretBad = adapter.validateSecret(cfg.secret);
      if (secretBad) errs.push(`/secret: ${secretBad}`);
    }
  }
  const enabling = cfg.enabled === true;
  const hasKey = typeof cfg.secret === "string" && cfg.secret.length > 0;
  if (enabling && !hasKey && (input as { has_key?: unknown }).has_key !== true) errs.push("/secret: Enter the key of the provider before turning the channel on.");
  if (enabling && typeof cfg.sender === "string" && cfg.sender.trim() === "") errs.push("/sender: Enter the sender before turning the channel on.");
  return errs;
}

/** The preview of a template with sample values, cut to the channel limit (1000). */
export function whatsappTemplatePreview(template: string, event = "task_assigned"): string {
  const sample = { event, title: "Task T-102 assigned", link: "https://pmis.example/tasks/T-102", at: "2026-12-04 09:30" };
  return renderWhatsappMessage({ [event]: template.trim() ? template : undefined, default: template }, sample, undefined);
}
