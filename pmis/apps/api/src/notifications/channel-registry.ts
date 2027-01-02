/**
 * The central channel registry of the notification module. One interface, one registry; the worker never names a channel.
 *
 * The eight channels of the system (all OFF by default; the admin turns each one on): in-app push, email, SMS, WhatsApp, Telegram,
 * web push (VAPID), webhook and chat (Slack/Teams). The messenger channels (SMS, WhatsApp, Telegram) and the mock are the N-063
 * provider adapters: they send through `outbound_channels` (migration 4038 of open PR #2819; the number 1005 of the N-063 spec was
 * renumbered there, so this module creates no second `outbound_channels` table and no migration 1005). ONE adapter set: the
 * adapters live in the channels carrier (`integrations/channels.ts`, createAdapters) and plug into this registry through
 * registerMessengerAdapter; this module owns the registry/descriptors/readiness only and implements no provider send itself
 * (the mock is the test double). Merge order: channels carrier first, then this registry carrier.
 */
export type ChannelKey = "in_app" | "email" | "sms" | "whatsapp" | "telegram" | "web_push" | "webhook" | "chat";
export const CHANNEL_KEYS: readonly ChannelKey[] = ["in_app", "email", "sms", "whatsapp", "telegram", "web_push", "webhook", "chat"];

/** The channels that send through a provider adapter (N-063). `mock` is the test adapter, not a user-facing channel. */
export type MessengerChannelKey = "whatsapp" | "sms" | "telegram" | "mock";

/** The maximum text length of a channel (SMS 480, the others 1000). */
export const CHANNEL_MAX_TEXT: Record<MessengerChannelKey, number> = { whatsapp: 1000, sms: 480, telegram: 1000, mock: 1000 };

/** SMS local gateway definition (row 7): explicit opt-in, exact allowlist. */
export interface SmsLocalGatewayConfig {
  enabled: boolean;
  endpoint: string;
  allowlist: { host: string; port: number }[];
  auth: "bearer" | "basic";
}

export interface ChannelConfig {
  provider: string;
  sender: string;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
  /** SMS local gateway definition (row 7), present only for provider `local_http`. */
  local_gateway?: SmsLocalGatewayConfig | null;
}

export interface SendInput {
  /** the recipient of the destination: a number in international form, or a chat id */
  to: string;
  text: string;
  /** the delivery id, usable as an idempotency key by a provider that supports one */
  key: string;
}

export interface SendResult {
  ok: boolean;
  /** the message id the provider gave */
  id?: string;
  /** false for a permanent answer (a wrong key or number): the delivery ends dead at once */
  retry: boolean;
  http?: number;
  error?: string;
  /** Provider Retry-After on a 429/503, seconds (AUTO-01 adaptive backoff). */
  retryAfterSeconds?: number;
}

/** N-063: one provider adapter per messenger channel. `validate` reports settings errors shown on save; `send` never logs the secret. */
export interface ProviderAdapter {
  readonly channel: MessengerChannelKey;
  /** The maximum text length of the channel. */
  readonly maxText: number;
  validate(cfg: ChannelConfig): string | null;
  /** The key-shape check, also used when the key alone is saved. */
  validateSecret(secret: string): string | null;
  send(m: SendInput, cfg: ChannelConfig, secret: string): Promise<SendResult>;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; redirect: "manual"; signal: AbortSignal },
) => Promise<{ status: number; json(): Promise<unknown>; headers?: { get(name: string): string | null } }>;

const ADAPTER_TIMEOUT_MS = 10_000;

/** 2xx ok; 408, 429 and 5xx are tried again; any other answer is permanent. */
export function classify(status: number): { ok: boolean; retry: boolean } {
  if (status >= 200 && status < 300) return { ok: true, retry: false };
  return { ok: false, retry: status === 408 || status === 429 || status >= 500 };
}

/** One POST over fetch: https only, a host fixed per adapter, no redirects, 10 s timeout, the key never in a log or an error text. */
export async function postJson(
  fetchFn: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<{ http: number; json: Record<string, unknown>; retryAfterSeconds?: number } | { error: string }> {
  if (!url.startsWith("https://")) return { error: "https only" };
  try {
    const res = await fetchFn(url, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(ADAPTER_TIMEOUT_MS) });
    let json: Record<string, unknown> = {};
    try {
      const j = await res.json();
      if (j && typeof j === "object") json = j as Record<string, unknown>;
    } catch {
      json = {};
    }
    const retryAfter = res.headers?.get("retry-after");
    const retryAfterSeconds = retryAfter && /^[0-9]{1,7}$/.test(retryAfter.trim())
      ? Math.min(Number(retryAfter.trim()), 86400) : undefined;
    return { http: res.status, json, retryAfterSeconds };
  } catch (e) {
    return { error: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "request failed" };
  }
}

/** The test adapter: records what it was given and answers by the target (`fail-retry...` is a temporary failure, `fail-dead...` a permanent one). No network. */
export class MockAdapter implements ProviderAdapter {
  readonly channel = "mock" as const;
  readonly maxText = 1000;
  readonly sent: SendInput[] = [];
  validate(): string | null {
    return null;
  }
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

/** One channel of the registry: what it is, how it is switched on, and which adapter (if any) sends for it. */
export interface ChannelDescriptor {
  key: ChannelKey;
  /** where the channel is switched on */
  settingsRoute: string;
  /** the messenger adapter that sends for it, when the channel sends through a provider */
  adapter?: MessengerChannelKey;
  /** the channel needs a provider key before it can be turned on (`mock` and `in_app` need none) */
  needsKey: boolean;
}

/** The eight channels, all OFF by default. Webhook and email keep working as today (a destination plus the master switch); the messenger
 *  channels send only when the master switch is on AND the channel is enabled AND the channel has a key (the mock needs none). */
export const CHANNEL_DESCRIPTORS: readonly ChannelDescriptor[] = [
  { key: "in_app", settingsRoute: "/admin/settings/alerts/notifications", needsKey: false },
  { key: "email", settingsRoute: "/admin/settings/alerts/mail", needsKey: false },
  { key: "sms", settingsRoute: "/admin/settings/alerts/outbound", adapter: "sms", needsKey: true },
  { key: "whatsapp", settingsRoute: "/admin/settings/alerts/outbound", adapter: "whatsapp", needsKey: true },
  { key: "telegram", settingsRoute: "/admin/settings/alerts/outbound", adapter: "telegram", needsKey: true },
  { key: "web_push", settingsRoute: "/admin/settings/alerts/web-push", needsKey: false },
  { key: "webhook", settingsRoute: "/admin/settings/alerts/outbound", needsKey: false },
  { key: "chat", settingsRoute: "/admin/settings/alerts/outbound", needsKey: false },
];

export class ChannelRegistry {
  private readonly adapters = new Map<MessengerChannelKey, ProviderAdapter>();

  constructor(adapters: ProviderAdapter[] = [new MockAdapter()]) {
    for (const a of adapters) this.adapters.set(a.channel, a);
  }

  /** An adapter plugs in by its channel key; a second registration of the same key replaces the first (tests replace the mock). */
  register(adapter: ProviderAdapter): void {
    this.adapters.set(adapter.channel, adapter);
  }

  get(channel: MessengerChannelKey): ProviderAdapter | undefined {
    return this.adapters.get(channel);
  }

  has(channel: MessengerChannelKey): boolean {
    return this.adapters.has(channel);
  }

  keys(): MessengerChannelKey[] {
    return [...this.adapters.keys()];
  }

  descriptor(key: ChannelKey): ChannelDescriptor {
    return CHANNEL_DESCRIPTORS.find((d) => d.key === key) as ChannelDescriptor;
  }

  /** The worker sends through the registry and never names a channel: it asks for the adapter of the delivery's channel. */
  async send(channel: MessengerChannelKey, m: SendInput, cfg: ChannelConfig, secret: string): Promise<SendResult> {
    const adapter = this.adapters.get(channel);
    if (!adapter) return { ok: false, retry: false, error: `no adapter for ${channel}` };
    return adapter.send(m, cfg, secret);
  }
}

/** The one registry of the process. Adapters register here; nothing else holds one. */
export const channelRegistry = new ChannelRegistry();

/** An adapter plugs into the central registry (called by the adapter's own module setup, and by tests). */
export type MessengerAdapterInput = Omit<ProviderAdapter, 'validate'> & { validate?: ProviderAdapter['validate'] };

/** Plug the one adapter set (channels carrier) into the central registry; an adapter without validate gets the no-op check. */
export function registerMessengerAdapter(adapter: MessengerAdapterInput): void {
  channelRegistry.register({ validate: () => null, ...adapter } as ProviderAdapter);
}

const DEFAULT_TEMPLATE = "{title}\n{link}";

/** The words of the message: the template of the event, else the default of the channel, else the built-in one. No recipient, no body of the notice. */
export function renderMessage(
  templates: Record<string, unknown> | null | undefined,
  payload: Record<string, unknown>,
  appBaseUrl: string | undefined,
  maxLen: number,
): string {
  const event = typeof payload.event === "string" ? payload.event : "";
  const pick = (k: string): string | undefined =>
    typeof templates?.[k] === "string" && (templates[k] as string) ? (templates[k] as string) : undefined;
  const tpl = pick(event) ?? pick("default") ?? DEFAULT_TEMPLATE;
  const title =
    typeof payload.title === "string" && payload.title
      ? payload.title
      : [payload.register_key, event].filter((x) => typeof x === "string" && x).join(": ");
  const raw = typeof payload.link === "string" ? payload.link : "";
  const link = raw && raw.startsWith("/") && appBaseUrl ? appBaseUrl.replace(/([^/])\/+$/, "$1") + raw : raw;
  const at = typeof payload.at === "string" ? payload.at : "";
  const vals: Record<string, string> = { title, event, link, at };
  const text = tpl
    .replace(/\{(title|event|link|at)\}/g, (_m, k: string) => vals[k] ?? "")
    .split("\n").map((l) => l.trimEnd()).join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > maxLen ? text.slice(0, maxLen - 1) + "…" : text;
}

/** True when the recipient has the shape the channel expects (the database checks the same at save). Used by the worker as a last guard. */
export function recipientOk(channel: MessengerChannelKey, to: string): boolean {
  if (channel === "whatsapp" || channel === "sms") return /^\+[1-9][0-9]{6,14}$/.test(to);
  if (channel === "telegram") return /^(-?[0-9]{5,20}|@[A-Za-z0-9_]{5,32})$/.test(to);
  return to.length >= 5 && to.length <= 100;
}
