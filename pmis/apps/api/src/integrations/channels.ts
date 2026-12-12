/**
 * N-063: the provider adapters of the notification channels (WhatsApp, SMS, Telegram) and the mock. One interface, one registry; the worker never names a channel.
 * The real adapters are written and unit-tested against a stubbed `fetch`; they are not live-tested and nothing calls them while the channel is off (Settings).
 * Every request: https only, a host fixed per adapter, no redirects, 10 s timeout, the key only in a header or the URL path of the provider, never in a log or an error text.
 */
export type ChannelKey = "whatsapp" | "sms" | "telegram" | "mock";
export const CHANNEL_KEYS: readonly ChannelKey[] = ["whatsapp", "sms", "telegram", "mock"];

export interface SendInput {
  /** the recipient of the destination: a number in international form, or a chat id */
  to: string;
  text: string;
  /** the delivery id, usable as an idempotency key by a provider that supports one */
  key: string;
}
export interface ChannelSettings {
  sender: string;
  /** the channel templates; WhatsApp also carries approved_template_name/language for outside the 24 hour window */
  templates?: Record<string, unknown>;
}
export interface SendResult {
  ok: boolean;
  /** the message id the provider gave */
  id?: string;
  /** false for a permanent answer (a wrong key or number): the delivery ends dead at once */
  retry: boolean;
  http?: number;
  error?: string;
}
export interface ProviderAdapter {
  readonly channel: ChannelKey;
  /** The maximum text length of the channel. */
  readonly maxText: number;
  /** An error text when the key has the wrong shape (checked when it is saved), else null. */
  validateSecret(secret: string): string | null;
  send(m: SendInput, cfg: ChannelSettings, secret: string): Promise<SendResult>;
}
export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; redirect: "manual"; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

const TIMEOUT_MS = 10_000;

/** 2xx ok; 408, 429 and 5xx are tried again; any other answer is permanent. */
export function classify(status: number): { ok: boolean; retry: boolean } {
  if (status >= 200 && status < 300) return { ok: true, retry: false };
  return { ok: false, retry: status === 408 || status === 429 || status >= 500 };
}

async function post(fetchFn: FetchLike, url: string, headers: Record<string, string>, body: string): Promise<{ http: number; json: Record<string, unknown> } | { error: string }> {
  try {
    const res = await fetchFn(url, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
    let json: Record<string, unknown> = {};
    try {
      const j = await res.json();
      if (j && typeof j === "object") json = j as Record<string, unknown>;
    } catch {
      json = {};
    }
    return { http: res.status, json };
  } catch (e) {
    return { error: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "request failed" };
  }
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** Telegram bot API: sendMessage. The key is the bot token. */
export function telegramAdapter(fetchFn: FetchLike): ProviderAdapter {
  return {
    channel: "telegram",
    maxText: 1000,
    validateSecret: (s) => (/^[0-9]{5,15}:[A-Za-z0-9_-]{20,80}$/.test(s) ? null : "A bot token such as 123456:ABC..."),
    async send(m, _cfg, secret) {
      const r = await post(fetchFn, `https://api.telegram.org/bot${secret}/sendMessage`, { "content-type": "application/json" }, JSON.stringify({ chat_id: m.to, text: m.text }));
      if ("error" in r) return { ok: false, retry: true, error: r.error };
      const c = classify(r.http);
      const result = r.json.result as Record<string, unknown> | undefined;
      return c.ok ? { ok: true, retry: false, http: r.http, id: result?.message_id !== undefined ? String(result.message_id) : undefined } : { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}` };
    },
  };
}

/** WhatsApp business cloud API: a text message from the sender id (phone number id) of the account. The key is the access token. A business-started message outside the
 *  24 hour window needs an approved template of the owner's account: when the settings carry
 *  approved_template_name and approved_template_language, a template message is sent instead (the rendered
 *  text as the first body parameter); otherwise plain text. */
export function whatsappAdapter(fetchFn: FetchLike): ProviderAdapter {
  return {
    channel: "whatsapp",
    maxText: 1000,
    validateSecret: (s) => (/^[A-Za-z0-9_|.-]{16,400}$/.test(s) ? null : "An access token of 16 to 400 characters."),
    async send(m, cfg, secret) {
      if (!/^[0-9]{5,30}$/.test(cfg.sender)) return { ok: false, retry: false, error: "sender not set" };
      const to = m.to.replace(/^\+/, "");
      const tplName = typeof cfg.templates?.approved_template_name === "string" ? cfg.templates.approved_template_name : "";
      const tplLang = typeof cfg.templates?.approved_template_language === "string" ? cfg.templates.approved_template_language : "";
      const body = tplName && tplLang
        ? { messaging_product: "whatsapp", to, type: "template",
            template: { name: tplName, language: { code: tplLang },
              components: [{ type: "body", parameters: [{ type: "text", text: m.text.replace(/\s+/g, " ").slice(0, 1024) }] }] } }
        : { messaging_product: "whatsapp", to, type: "text", text: { body: m.text } };
      const r = await post(
        fetchFn,
        `https://graph.facebook.com/v20.0/${cfg.sender}/messages`,
        { "content-type": "application/json", authorization: `Bearer ${secret}` },
        JSON.stringify(body),
      );
      if ("error" in r) return { ok: false, retry: true, error: r.error };
      const c = classify(r.http);
      const msgs = r.json.messages as { id?: unknown }[] | undefined;
      return c.ok ? { ok: true, retry: false, http: r.http, id: str(msgs?.[0]?.id) } : { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}` };
    },
  };
}

/** SMS over an account REST API with basic authentication. The key is `ACCOUNT:TOKEN`; the sender is a number in international form or a short sender name. */
export function smsAdapter(fetchFn: FetchLike): ProviderAdapter {
  return {
    channel: "sms",
    maxText: 480,
    validateSecret: (s) => (/^[A-Za-z0-9]{8,64}:[A-Za-z0-9]{8,128}$/.test(s) ? null : "The key as ACCOUNT:TOKEN."),
    async send(m, cfg, secret) {
      if (!cfg.sender) return { ok: false, retry: false, error: "sender not set" };
      const account = secret.split(":")[0] ?? "";
      const body = new URLSearchParams({ To: m.to, From: cfg.sender, Body: m.text }).toString();
      const r = await post(
        fetchFn,
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account)}/Messages.json`,
        { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${Buffer.from(secret, "utf8").toString("base64")}` },
        body,
      );
      if ("error" in r) return { ok: false, retry: true, error: r.error };
      const c = classify(r.http);
      return c.ok ? { ok: true, retry: false, http: r.http, id: str(r.json.sid) } : { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}` };
    },
  };
}

/** The test adapter: records what it was given and answers by the target (`fail-retry...` is a temporary failure, `fail-dead...` a permanent one). No network. */
export class MockAdapter implements ProviderAdapter {
  readonly channel = "mock" as const;
  readonly maxText = 1000;
  readonly sent: { to: string; text: string; key: string }[] = [];
  validateSecret(): string | null {
    return null;
  }
  send(m: SendInput): Promise<SendResult> {
    if (m.to.startsWith("fail-retry")) return Promise.resolve({ ok: false, retry: true, http: 503, error: "HTTP 503" });
    if (m.to.startsWith("fail-dead")) return Promise.resolve({ ok: false, retry: false, http: 400, error: "HTTP 400" });
    this.sent.push({ to: m.to, text: m.text, key: m.key });
    return Promise.resolve({ ok: true, retry: false, id: `mock-${this.sent.length}` });
  }
}

export type AdapterRegistry = Record<ChannelKey, ProviderAdapter>;
export function createAdapters(fetchFn: FetchLike = (url, init) => fetch(url, init) as ReturnType<FetchLike>, mock: MockAdapter = new MockAdapter()): AdapterRegistry {
  return { whatsapp: whatsappAdapter(fetchFn), sms: smsAdapter(fetchFn), telegram: telegramAdapter(fetchFn), mock };
}

// ------------------------------------------------------------------ the text of a message
export const TEMPLATE_PLACEHOLDERS = ["title", "event", "link", "at"] as const;
export const DEFAULT_TEMPLATE = "{title}\n{link}";

/** The words of the message: the template of the event, else the default of the channel, else the built-in one. No recipient, no body of the notice. */
export function renderMessage(
  templates: Record<string, unknown> | null | undefined,
  payload: Record<string, unknown>,
  appBaseUrl: string | undefined,
  maxLen: number,
): string {
  const event = typeof payload.event === "string" ? payload.event : "";
  const pick = (k: string): string | undefined => (typeof templates?.[k] === "string" && (templates[k] as string) ? (templates[k] as string) : undefined);
  const tpl = pick(event) ?? pick("default") ?? DEFAULT_TEMPLATE;
  const title = typeof payload.title === "string" && payload.title ? payload.title : [payload.register_key, event].filter((x) => typeof x === "string" && x).join(": ");
  const raw = typeof payload.link === "string" ? payload.link : "";
  const link = raw && raw.startsWith("/") && appBaseUrl ? appBaseUrl.replace(/\/+$/, "") + raw : raw;
  const at = typeof payload.at === "string" ? payload.at : "";
  const vals: Record<string, string> = { title, event, link, at };
  const text = tpl.replace(/\{(title|event|link|at)\}/g, (_m, k: string) => vals[k] ?? "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return text.length > maxLen ? text.slice(0, maxLen - 1) + "…" : text;
}

/** True when the recipient has the shape the channel expects (the database checks the same at save). Used by the worker as a last guard. */
export function recipientOk(channel: ChannelKey, to: string): boolean {
  if (channel === "whatsapp" || channel === "sms") return /^\+[1-9][0-9]{6,14}$/.test(to);
  if (channel === "telegram") return /^(-?[0-9]{5,20}|@[A-Za-z0-9_]{5,32})$/.test(to);
  return to.length >= 5 && to.length <= 100;
}
