/**
 * WhatsApp provider adapter (N-063): the WhatsApp Business Cloud API over fetch.
 *
 * One adapter, two plugs. It implements the provider-adapter interface of the central
 * channel registry (open PR #3881, `channel-registry.ts`: `validate(cfg)` plus
 * `validateSecret` plus `send`), and the same core is exposed as a factory in the shape
 * of the outbound engine of open PR #2819 (`integrations/channels.ts`), so the merge
 * keeps one adapter set: #2819's factory delegates to this class, or this class is the
 * one the registry and the engine both use. The `outbound_channels` row (migration 4038
 * of #2819) holds the settings; this module creates no table and no migration.
 *
 * The channel is OFF by default and inert when unconfigured: nothing is sent unless the
 * master switch is on AND the channel is enabled AND the channel has a key
 * (`shouldSendWhatsapp`). Nothing calls `send` while the channel is off. The adapter is
 * not live-tested; it is unit-tested against a stubbed fetch.
 *
 * Every request: https only, the host fixed per adapter, no redirects, 10 s timeout, the
 * key in a header, never in a log or an error text. Answer mapping (N-063): 2xx ok; 429
 * and 5xx retry; other 4xx dead at once (a wrong key or number is not retried). Note:
408 (request timeout) is retryable, the same mapping as the central registry and the channel engine.
 */

/** The provider value stored on the channel row. `default` is the alias the settings door of #2819 accepts today; the merge patch (spec, M-2) stores the named value. */
export type WhatsappProvider = "whatsapp-business-cloud" | "default";
export const WHATSAPP_PROVIDER = "whatsapp-business-cloud" as const;
export const WHATSAPP_PROVIDERS: readonly WhatsappProvider[] = ["whatsapp-business-cloud", "default"];

/** The host of the provider, fixed per adapter; the URL is built from it and never from a setting. */
export const WHATSAPP_API_HOST = "graph.facebook.com";
export const WHATSAPP_API_VERSION = "v20.0";
export const ADAPTER_TIMEOUT_MS = 10_000;
/** The maximum text length of the channel (N-063: SMS 480, the others 1000). */
export const WHATSAPP_MAX_TEXT = 1000;

/** The channel settings as the registry passes them (mirrors `ChannelConfig` of #3881; the merge unifies the import). */
export interface ChannelConfig {
  provider: string;
  sender: string;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
}

export interface SendInput {
  /** the recipient of the destination: a number in international form */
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
}

/** N-063: one provider adapter per messenger channel. `validate` reports settings errors shown on save; `send` never logs the secret. */
export interface ProviderAdapter {
  readonly channel: "whatsapp";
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
) => Promise<{ status: number; json(): Promise<unknown> }>;

/** 2xx ok; 429 and 5xx are tried again; any other answer is permanent (N-063). */
export function classify(status: number): { ok: boolean; retry: boolean } {
  if (status >= 200 && status < 300) return { ok: true; retry: false };
  return { ok: false, retry: status === 408 || status === 429 || status >= 500 };
}

/** One POST over fetch: https only, no redirects, 10 s timeout. The error text never holds a key or a URL. */
export async function postJson(
  fetchFn: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<{ http: number; json: Record<string, unknown> } | { error: string }> {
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
    return { http: res.status, json };
  } catch (e) {
    return { error: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "request failed" };
  }
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v ? v : undefined);

/** The sender is the phone number id of the account (digits, 5 to 30), as the settings door checks it. */
export function senderOk(sender: string): boolean {
  return /^[0-9]{5,30}$/.test(sender);
}

/** True when the recipient has the shape the channel expects (the database checks the same at save). */
export function recipientOkWhatsapp(to: string): boolean {
  return /^\+[1-9][0-9]{6,14}$/.test(to);
}

/**
 * The gate: a WhatsApp destination sends only when the master switch is on AND the
 * channel is enabled AND the channel has a key. Anything else is inert: no error, no
 * send, no attempt used. Quiet time is a separate hold in the worker of #2819.
 */
export function shouldSendWhatsapp(gate: { masterEnabled: boolean; channelEnabled: boolean; hasKey: boolean }): boolean {
  return gate.masterEnabled && gate.channelEnabled && gate.hasKey;
}

/** The built-in text when a channel has no template (the title, then the link). */
export const DEFAULT_TEMPLATE = "{title}\n{link}";

/** The words of the message: the template of the event, else the default of the channel, else the built-in one. No recipient, no body of the notice. */
export function renderWhatsappMessage(
  templates: Record<string, unknown> | null | undefined,
  payload: Record<string, unknown>,
  appBaseUrl: string | undefined,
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
  const link = raw && raw.startsWith("/") && appBaseUrl ? appBaseUrl.replace(/\/+$/, "") + raw : raw;
  const at = typeof payload.at === "string" ? payload.at : "";
  const vals: Record<string, string> = { title, event, link, at };
  const text = tpl
    .replace(/\{(title|event|link|at)\}/g, (_m, k: string) => vals[k] ?? "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text.length > WHATSAPP_MAX_TEXT ? text.slice(0, WHATSAPP_MAX_TEXT - 1) + "…" : text;
}

/**
 * WhatsApp Business Cloud API: a text message from the sender id (phone number id) of
 * the account. The key is the access token. A business-started message outside the 24
 * hour window needs an approved template of the owner's account: when the settings carry
 * approved_template_name and approved_template_language a template message is sent instead
 * (rendered text as first body parameter); otherwise plain text.
 */
export class WhatsappAdapter implements ProviderAdapter {
  readonly channel = "whatsapp" as const;
  readonly maxText = WHATSAPP_MAX_TEXT;

  constructor(private readonly fetchFn: FetchLike = (url, init) => fetch(url, init) as ReturnType<FetchLike>) {}

  validateSecret(secret: string): string | null {
    return /^[A-Za-z0-9_|.-]{16,400}$/.test(secret) ? null : "An access token of 16 to 400 characters.";
  }

  /**
   * The settings errors shown on save, first one found. Mirrors the settings door of
   * #2819 (migration 4038), so the door and the adapter never disagree; the door
   * remains the authority and the adapter check is the one the save path calls. An
   * empty sender is not an error here: a channel may be saved while off with no sender
   * yet; the door (and `validateWhatsappChannelSettings`) require the sender and the
   * key only when the channel is turned on.
   */
  validate(cfg: ChannelConfig): string | null {
    if (cfg.provider !== "whatsapp-business-cloud" && cfg.provider !== "default")
      return "Provider: business messaging cloud API.";
    if (cfg.sender && !senderOk(cfg.sender)) return "The sender id of the account (digits).";
    if (!Number.isInteger(cfg.max_attempts) || cfg.max_attempts < 1 || cfg.max_attempts > 8) return "Attempts: 1 to 8.";
    if (
      !Array.isArray(cfg.backoff_minutes) ||
      cfg.backoff_minutes.length < 1 ||
      cfg.backoff_minutes.length > 8 ||
      cfg.backoff_minutes.some((n) => !Number.isInteger(n) || n < 1 || n > 1440)
    )
      return "Backoff: 1 to 8 values of 1 to 1440 minutes.";
    const tplName = cfg.templates?.approved_template_name;
    const tplLang = cfg.templates?.approved_template_language;
    if (!!tplName !== !!tplLang) return "Template: the approved template name and language go together.";
    if (tplName && !/^[a-z0-9_]{1,512}$/.test(tplName)) return "Template approved_template_name: lower-case, digits and underscore.";
    if (tplLang && !/^[a-z]{2,3}(_[A-Z]{2})?$/.test(tplLang)) return "Template approved_template_language: a language such as en, ar or en_US.";
    for (const [k, v] of Object.entries(cfg.templates ?? {})) {
      if (k === "approved_template_name" || k === "approved_template_language") continue;
      if (typeof v !== "string" || v.length < 1 || v.length > 500)
        return `Template ${k}: a text of 1 to 500 characters.`;
      if (v.replace(/\{(title|event|link|at)\}/g, "").includes("{") || v.replace(/\{(title|event|link|at)\}/g, "").includes("}"))
        return `Template ${k}: only {title}, {event}, {link} and {at} may be used.`;
    }
    return null;
  }

  async send(m: SendInput, cfg: ChannelConfig, secret: string): Promise<SendResult> {
    if (!senderOk(cfg.sender)) return { ok: false, retry: false, error: "sender not set" };
    const to = m.to.replace(/^\+/, "");
    const r = await postJson(
      this.fetchFn,
      `https://${WHATSAPP_API_HOST}/${WHATSAPP_API_VERSION}/${cfg.sender}/messages`,
      { "content-type": "application/json", authorization: `Bearer ${secret}` },
      JSON.stringify(cfg.templates?.approved_template_name && cfg.templates?.approved_template_language
        ? { messaging_product: "whatsapp", to, type: "template",
            template: { name: cfg.templates.approved_template_name, language: { code: cfg.templates.approved_template_language },
              components: [{ type: "body", parameters: [{ type: "text", text: m.text.replace(/\s+/g, " ").slice(0, 1024) }] }] } }
        : { messaging_product: "whatsapp", to, type: "text", text: { body: m.text } }),
    );
    if ("error" in r) return { ok: false, retry: r.error !== "https only", error: r.error };
    const c = classify(r.http);
    const msgs = r.json.messages as { id?: unknown }[] | undefined;
    return c.ok
      ? { ok: true, retry: false, http: r.http, id: str(msgs?.[0]?.id) }
      : { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}` };
  }
}

/**
 * The factory shape of the outbound engine of #2819 (`createAdapters`): the same core,
 * with the narrow settings the engine passes (`{ sender }`). The merge keeps one of the
 * two shapes; the class above is the registry shape.
 */
export function whatsappAdapter(fetchFn: FetchLike): {
  channel: "whatsapp";
  maxText: number;
  validateSecret(secret: string): string | null;
  send(m: SendInput, cfg: { sender: string; templates?: Record<string, string> }, secret: string): Promise<SendResult>;
} {
  const adapter = new WhatsappAdapter(fetchFn);
  return {
    channel: "whatsapp",
    maxText: WHATSAPP_MAX_TEXT,
    validateSecret: (s) => adapter.validateSecret(s),
    send: (m, cfg, secret) =>
      adapter.send(m, { provider: WHATSAPP_PROVIDER, sender: cfg.sender, templates: cfg.templates ?? {}, max_attempts: 3, backoff_minutes: [1, 5, 30] }, secret),
  };
}

/** The channel descriptor (mirrors `ChannelDescriptor` of #3881; the merge unifies the import). */
export const WHATSAPP_CHANNEL = {
  key: "whatsapp",
  settingsRoute: "/admin/settings/alerts/outbound",
  adapter: "whatsapp",
  needsKey: true,
} as const;

/**
 * An adapter plugs into the central registry (called by the notification module setup,
 * and by tests). The registry is the one of #3881; before it merges, any registry with
 * a `register` method takes the adapter. A second registration of the same key replaces
 * the first.
 */
export function registerWhatsappAdapter(
  registry: { register(adapter: ProviderAdapter): void },
  fetchFn?: FetchLike,
): WhatsappAdapter {
  const adapter = new WhatsappAdapter(fetchFn);
  registry.register(adapter);
  return adapter;
}
