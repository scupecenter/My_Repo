import {
  classify,
  MockAdapter,
  postJson,
  registerMessengerAdapter,
  type FetchLike,
  type MessengerChannelKey,
  type ProviderAdapter,
} from "../notifications/channel-registry";
import { createSmsAdapter } from "../notifications/sms.adapter";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "./pinned-https";
/**
 * N-063: the provider adapters of the notification channels (WhatsApp, SMS, Telegram) and the mock.
 * The one central notifications unit (`notifications/channel-registry.ts`) owns the channel keys,
 * the adapter contract, the mock, message rendering and recipient checks, and
 * `notifications/custom-channel.ts` owns admin-defined channel definitions; this module only
 * implements the provider sends and plugs them into the central registry. The real adapters are
 * written and unit-tested against a stubbed `fetch`; they are not live-tested and nothing calls
 * them while the channel is off (Settings). Every request: https only, a host fixed per adapter,
 * no redirects, 10 s timeout, the key only in a header or the URL path of the provider, never in
 * a log or an error text.
 */

/** Admin-defined channel keys (`custom_*`, definition contract in `notifications/custom-channel.ts`). */
export const CUSTOM_KEY = /^custom_[a-z][a-z0-9_]{1,39}$/;

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Telegram bot API: sendMessage. The key is the bot token. */
function telegramAdapter(fetchFn: FetchLike): ProviderAdapter {
  return {
    channel: "telegram",
    maxText: 1000,
    validate: () => null,
    validateSecret: (s) => (/^[0-9]{5,15}:[A-Za-z0-9_-]{20,80}$/.test(s) ? null : "A bot token such as 123456:ABC..."),
    async send(m, _cfg, secret) {
      const r = await postJson(fetchFn, `https://api.telegram.org/bot${secret}/sendMessage`, { "content-type": "application/json" }, JSON.stringify({ chat_id: m.to, text: m.text }));
      if ("error" in r) return { ok: false, retry: true, error: r.error };
      const c = classify(r.http);
      const result = r.json.result as Record<string, unknown> | undefined;
      return c.ok ? { ok: true, retry: false, http: r.http, id: result?.message_id !== undefined ? String(result.message_id) : undefined } : { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}`, retryAfterSeconds: r.retryAfterSeconds };
    },
  };
}

/** WhatsApp business cloud API: a text message from the sender id (phone number id) of the account. The key is the access token. A business-started message outside the
 *  24 hour window needs an approved template of the owner's account: when the settings carry
 *  approved_template_name and approved_template_language, a template message is sent instead (the rendered
 *  text as the first body parameter); otherwise plain text. */
function whatsappAdapter(fetchFn: FetchLike): ProviderAdapter {
  return {
    channel: "whatsapp",
    maxText: 1000,
    validate: (cfg) => (/^[0-9]{5,30}$/.test(cfg.sender) ? null : "The sender phone number id is required."),
    validateSecret: (s) => (/^[A-Za-z0-9_|.-]{16,400}$/.test(s) ? null : "An access token of 16 to 400 characters."),
    async send(m, cfg, secret) {
      if (!/^[0-9]{5,30}$/.test(cfg.sender)) return { ok: false, retry: false, error: "sender not set" };
      const to = m.to.replace(/^\+/, "");
      const tplName = typeof cfg.templates?.approved_template_name === "string" ? cfg.templates.approved_template_name : "";
      const tplLang = typeof cfg.templates?.approved_template_language === "string" ? cfg.templates.approved_template_language : "";
      // Dedupe/tracking (package 16): the delivery id rides as the opaque
      // callback data, so a provider status can be matched to exactly one
      // local delivery and a retry never looks like a new message.
      const body = tplName && tplLang
        ? { messaging_product: "whatsapp", to, type: "template", biz_opaque_callback_data: m.key.slice(0, 512),
            template: { name: tplName, language: { code: tplLang },
              components: [{ type: "body", parameters: [{ type: "text", text: m.text.replace(/\s+/g, " ").slice(0, 1024) }] }] } }
        : { messaging_product: "whatsapp", to, type: "text", biz_opaque_callback_data: m.key.slice(0, 512), text: { body: m.text } };
      const r = await postJson(
        fetchFn,
        `https://graph.facebook.com/v20.0/${cfg.sender}/messages`,
        { "content-type": "application/json", authorization: `Bearer ${secret}` },
        JSON.stringify(body),
      );
      if ("error" in r) return { ok: false, retry: true, error: r.error };
      const c = classify(r.http);
      const msgs = r.json.messages as { id?: unknown }[] | undefined;
      return c.ok ? { ok: true, retry: false, http: r.http, id: str(msgs?.[0]?.id) } : { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}`, retryAfterSeconds: r.retryAfterSeconds };
    },
  };
}

/** SMS: the one provider-aware adapter (`notifications/sms.adapter.ts`); the provider is a setting
 * (`default`/`twilio` form post, `vonage` JSON post), off until the admin enables the channel. */
function smsAdapter(fetchFn: FetchLike): ProviderAdapter {
  return createSmsAdapter(fetchFn);
}

/** The one delivery vocabulary (package 16): provider statuses map onto it, unknown stays queued. */
export function channelDeliveryState(channel: string, providerStatus: string): "queued" | "sent" | "delivered" | "read" | "failed" {
  const v = providerStatus.trim().toLowerCase();
  if (["failed", "undelivered", "error", "rejected", "expired"].includes(v)) return "failed";
  if (v === "read" || v === "seen") return "read";
  if (v === "delivered") return "delivered";
  if (["sent", "ok", "accepted", "success"].includes(v)) return "sent";
  void channel;
  return "queued";
}

/** Default provider transport (package 16): pinned-https only. The fixed provider host is
 * resolved once, every address validated public, the socket connects only to those
 * addresses and redirects are never followed, so the secret in the header/URL path
 * can never be steered to another host by a DNS change. */
export const pinnedChannelFetch: FetchLike = async (url, init) => {
  const resolved = await resolveWebhookUrl(url);
  if ("error" in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
  const res = await requestPinnedHttpsBody(resolved.target, {
    method: init.method, headers: init.headers, body: init.body, timeoutMs: 10_000, maxResponseBytes: 1_000_000,
  });
  return {
    status: res.status,
    json: async () => JSON.parse(res.body.toString("utf8")) as unknown,
    headers: { get: (name: string) => res.headers[name.toLowerCase()] ?? null },
  };
};

export type AdapterRegistry = Record<MessengerChannelKey, ProviderAdapter>;
export function createAdapters(fetchFn: FetchLike = pinnedChannelFetch, mock: MockAdapter = new MockAdapter()): AdapterRegistry {
  return { whatsapp: whatsappAdapter(fetchFn), sms: smsAdapter(fetchFn), telegram: telegramAdapter(fetchFn), mock };
}

/**
 * Plug this one adapter set into the central notification registry (the merged central unit):
 * the center owns the registry/descriptors/readiness, this module owns the provider sends.
 * Registration only names the adapters; every channel stays OFF until the admin enables it
 * in Settings and the master switch is on, so nothing sends because of this wiring.
 */
export function registerAdaptersIntoCenter(adapters: AdapterRegistry): void {
  for (const adapter of Object.values(adapters)) registerMessengerAdapter(adapter);
}
