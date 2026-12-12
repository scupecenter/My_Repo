import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";

/**
 * WhatsApp channel (N-063): the web client for the complete WhatsApp settings. It talks
 * to the settings doors of open PR #2819 (GET/PUT the channels, POST a test destination,
 * POST a delivery requeue) plus the channel test door of the spec (`POST
 * .../channels/whatsapp/test`, merge step M-1). Every channel is off by default; the key
 * is write-only (`has_key` only) and is never returned. UI text stays generic (AH-32):
 * the channel is shown as the number-based messaging app, never by product name.
 */
export const WHATSAPP_MAX_TEXT = 1000;
export const WHATSAPP_CHANNEL_BASE = "/settings/integrations/outbound";

/** The provider value stored on the channel row (`default` is the alias the door of #2819 accepts today; the merge patch stores the named value). */
export type WhatsappProvider = "whatsapp-business-cloud" | "default";

/** The notification kinds a per-event template may override (the settings door remains the authority). */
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

export interface WhatsappChannelRow {
  channel: "whatsapp";
  enabled: boolean;
  provider: WhatsappProvider;
  sender: string;
  has_key: boolean;
  to_recipient: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  version: number;
  updated_at: string;
  queued: number;
  held: number;
  sent_24h: number;
  dead_24h: number;
  last_error: string | null;
}

export interface WhatsappChannels {
  master_enabled: boolean;
  locked: boolean;
  channels: WhatsappChannelRow[];
}

export interface WhatsappChannelInput {
  reason: string;
  enabled: boolean;
  provider: WhatsappProvider;
  sender: string;
  secret?: string;
  clear_key?: boolean;
  to_recipient?: boolean;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  version: number;
}

export interface WhatsappDelivery {
  id: string;
  destination: string;
  event: string;
  status: string;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
  channel: string | null;
  held_since: string | null;
}

export const useWhatsappChannel = () =>
  useQuery({
    queryKey: ["whatsappChannel"],
    queryFn: async () => {
      const r = await api.get<WhatsappChannels>(`${WHATSAPP_CHANNEL_BASE}/channels`);
      return { master_enabled: r.master_enabled, locked: r.locked, row: r.channels.find((c) => c.channel === "whatsapp") ?? null };
    },
  });

export function useSaveWhatsappChannel() {
  const qc = useQueryClient();
  return useMutation<WhatsappChannels, ApiError, WhatsappChannelInput>({
    mutationFn: (body) => api.put(`${WHATSAPP_CHANNEL_BASE}/channels/whatsapp`, { version: body.version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["whatsappChannel"] });
      void qc.invalidateQueries({ queryKey: ["outboundChannels"] });
    },
  });
}

/** One test message through the real queue and the channel adapter; the server refuses while the channel is off (merge step M-1). */
export function useTestWhatsappChannel() {
  const qc = useQueryClient();
  return useMutation<{ delivery_id: string }, ApiError, { target: string; reason: string }>({
    mutationFn: ({ target, reason }) => api.post(`${WHATSAPP_CHANNEL_BASE}/channels/whatsapp/test`, { body: { target, reason } }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["whatsappChannel"] });
      void qc.invalidateQueries({ queryKey: ["outboundDeliveries"] });
    },
  });
}

export function useRequeueWhatsappDelivery() {
  const qc = useQueryClient();
  return useMutation<{ id: string; status: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.post(`${WHATSAPP_CHANNEL_BASE}/deliveries/${id}/requeue`, { body: { reason } }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["whatsappDeliveries"] });
      void qc.invalidateQueries({ queryKey: ["whatsappChannel"] });
    },
  });
}

export const useWhatsappDeliveries = () =>
  useQuery({
    queryKey: ["whatsappDeliveries"],
    queryFn: async () => {
      const r = await api.get<{ items: WhatsappDelivery[] }>(`${WHATSAPP_CHANNEL_BASE}/deliveries`);
      return r.items.filter((d) => d.channel === "whatsapp");
    },
  });

/** The built-in text when a channel has no template (the title, then the link). */
export const WHATSAPP_DEFAULT_TEMPLATE = "{title}\n{link}";

const SAMPLE = { title: "Task T-102 assigned", event: "task_assigned", link: "https://pmis.example/tasks/T-102", at: "2026-12-04 09:30" };

/** Preview of a template with sample values, cut to the channel limit (1000). */
export function previewWhatsappTemplate(tpl: string, event = "task_assigned"): string {
  const text = (tpl.trim() ? tpl : WHATSAPP_DEFAULT_TEMPLATE).replace(/\{(title|event|link|at)\}/g, (_m, k: keyof typeof SAMPLE) =>
    k === "event" ? event : SAMPLE[k],
  );
  return text.length > WHATSAPP_MAX_TEXT ? text.slice(0, WHATSAPP_MAX_TEXT - 1) + "…" : text;
}

/** The first template problem of a save, or null (mirrors the settings door: 1 to 500 characters; only {title}, {event}, {link} and {at}). */
export function whatsappTemplateProblem(templates: Record<string, string>): string | null {
  for (const [k, v] of Object.entries(templates)) {
    if (k === "approved_template_name" || k === "approved_template_language") continue;
    if (v.length < 1 || v.length > 500) return `template_${k}_length`;
    if (v.replace(/\{(title|event|link|at)\}/g, "").includes("{") || v.replace(/\{(title|event|link|at)\}/g, "").includes("}"))
      return `template_${k}_placeholders`;
  }
  return null;
}
