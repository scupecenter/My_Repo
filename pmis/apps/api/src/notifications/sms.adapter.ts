/**
 * SMS channel adapter (channel `sms`, N-063).
 *
 * One adapter for the SMS channel; the provider is a setting, not a build choice. The admin picks the provider on
 * Settings > Alerts > Outbound (SMS card), enters the provider key and the sender, and turns the channel on. Until
 * then the channel is inert: nothing is fetched and nothing is sent. No credential is hardcoded anywhere; the key
 * arrives from the settings door, goes only into the provider request, and never appears in a log or an error text.
 *
 * Providers (the host is fixed per provider; the key is in a header, never in a URL or a log):
 *   - `default` — the account REST API of the first provider (#2819 shipped this behaviour under `default`):
 *     POST https://api.twilio.com/2010-04-01/Accounts/{ACCOUNT}/Messages.json, Basic ACCOUNT:TOKEN, form body.
 *   - `twilio` — the same request as `default`, chosen explicitly.
 *   - `vonage` — POST https://rest.nexmo.com/sms/json, Basic KEY:SECRET, JSON body { from, to, text }.
 *
 * Answer mapping: 2xx ok; 429 and 5xx retry; other 4xx dead at once (a wrong key or number is not retried). The
 * provider's own per-message status is mapped the same way for `vonage` (throttled / internal / quota errors retry).
 *
 * Where this plugs in: the adapter implements the provider-adapter interface of the central channel registry
 * (open PR #3881, `notifications/channel-registry.ts`) and is registered there with `registerSmsAdapter`. It also
 * replaces the Twilio-only adapter of open PR #2819 (`integrations/channels.ts`) at merge time: the worker then
 * passes the full channel config (provider included) instead of `{ sender }` only, and the settings door calls
 * `validateSmsConfig` for `sms` in addition to the key-shape check. The two small helpers below (`classify`,
 * `postSmsJson`) duplicate the registry's `classify`/`postJson` on purpose, so this file compiles on main before
 * #3881 merges; the merge keeps the registry copy and deletes the local one. The template rendering
 * (`renderSmsText`) likewise mirrors the registry's `renderMessage` with the SMS limit of 480 characters.
 *
 * The table and the settings doors come from #2819 (migration 4038, `outbound_channels`); the provider choice
 * itself needs migration 9650 in this PR, which widens the provider check of that table to
 * ('default', 'twilio', 'vonage') and the save door to accept a provider per channel. Merge order: #2819, then
 * #3881, then this PR. The quiet-time hold is not decided here: the worker claim (`outbound_claim_channels`,
 * 4038) holds a delivery whose person is in quiet time, so the adapter never sees a held delivery.
 */
export type SmsProvider = "default" | "twilio" | "vonage";
export const SMS_PROVIDERS: readonly SmsProvider[] = ["twilio", "vonage"];
export const SMS_CHANNEL = "sms" as const;
/** The SMS text limit (N-063). */
export const SMS_MAX_TEXT = 480;
/** The built-in text when a channel has no template (the same as the server: the title, then the link). */
export const SMS_DEFAULT_TEMPLATE = "{title}\n{link}";
/** The placeholders a template may use. */
export const SMS_TEMPLATE_PLACEHOLDERS = ["title", "event", "link", "at"] as const;

/** The channel config as the registry passes it (provider, sender, templates, retry). */
export interface SmsChannelConfig {
  provider: string;
  sender: string;
  templates: Record<string, string>;
  max_attempts: number;
  backoff_minutes: number[];
}

export interface SmsSendInput {
  /** the recipient number in international form */
  to: string;
  text: string;
  /** the delivery id, usable as an idempotency key by a provider that supports one */
  key: string;
}

export interface SmsSendResult {
  ok: boolean;
  /** the message id the provider gave */
  id?: string;
  /** false for a permanent answer (a wrong key or number): the delivery ends dead at once */
  retry: boolean;
  http?: number;
  error?: string;
}

/** The provider-adapter shape of the central registry (channel-registry.ts of #3881). */
export interface SmsProviderAdapter {
  readonly channel: "sms";
  readonly maxText: number;
  validate(cfg: SmsChannelConfig): string | null;
  validateSecret(secret: string): string | null;
  send(m: SmsSendInput, cfg: SmsChannelConfig, secret: string): Promise<SmsSendResult>;
}

export type SmsFetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; redirect: "manual"; signal: AbortSignal },
) => Promise<{ status: number; json(): Promise<unknown> }>;

export const SMS_ADAPTER_TIMEOUT_MS = 10_000;

/** The seeded SMS row: off, no key, no sender, built-in template, 3 attempts with backoff 1, 5, 30 minutes. */
export const SMS_CHANNEL_DEFAULTS: SmsChannelConfig = {
  provider: "default",
  sender: "",
  templates: { default: SMS_DEFAULT_TEMPLATE },
  max_attempts: 3,
  backoff_minutes: [1, 5, 30],
};

/** 2xx ok; 408, 429 and 5xx are tried again; any other answer is permanent. */
export function classifySms(status: number): { ok: boolean; retry: boolean } {
  if (status >= 200 && status < 300) return { ok: true, retry: false };
  return { ok: false, retry: status === 408 || status === 429 || status >= 500 };
}

/** One POST over fetch: https only, a host fixed per adapter, no redirects, 10 s timeout, the key never in an error text. */
export async function postSmsJson(
  fetchFn: SmsFetchLike,
  url: string,
  headers: Record<string, string>,
  body: string,
): Promise<{ http: number; json: Record<string, unknown> } | { error: string }> {
  if (!url.startsWith("https://")) return { error: "https only" };
  try {
    const res = await fetchFn(url, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(SMS_ADAPTER_TIMEOUT_MS) });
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
const cut = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);

/** True when the recipient has the shape the channel expects (the database checks the same at save). */
export function smsRecipientOk(to: string): boolean {
  return /^\+[1-9][0-9]{6,14}$/.test(to);
}

const SENDER_RE = /^(\+[1-9][0-9]{6,14}|[A-Za-z0-9 ]{3,11})$/;

/** The key-shape check for one provider (also used when the key alone is saved). */
export function validateSmsSecret(provider: string, secret: string): string | null {
  if (provider === "vonage") {
    return /^[A-Za-z0-9]{6,32}:[A-Za-z0-9]{8,64}$/.test(secret) ? null : "The key as KEY:SECRET.";
  }
  if (provider === "default" || provider === "twilio") {
    return /^[A-Za-z0-9]{8,64}:[A-Za-z0-9]{8,128}$/.test(secret) ? null : "The key as ACCOUNT:TOKEN.";
  }
  return "Unknown SMS provider.";
}

/**
 * The settings errors of an SMS config, shown on save; null when the config is valid. An empty sender is not an
 * error here: the settings door refuses to turn the channel on without one, so a saved-but-off channel may keep
 * the sender empty. The event names of per-event templates are checked by the settings door against the
 * notification kinds; this check covers only their shape and their placeholders.
 */
export function validateSmsConfig(cfg: SmsChannelConfig): string | null {
  if (!cfg || typeof cfg !== "object") return "The SMS settings are missing.";
  if (cfg.provider !== "default" && cfg.provider !== "twilio" && cfg.provider !== "vonage") return "Unknown SMS provider.";
  if (typeof cfg.sender !== "string") return "The sender is missing.";
  if (cfg.sender !== "" && !SENDER_RE.test(cfg.sender)) {
    return "A number in international form or a sender name of 3 to 11 letters and digits.";
  }
  if (!cfg.templates || typeof cfg.templates !== "object" || Array.isArray(cfg.templates)) return "The templates are missing.";
  for (const [k, v] of Object.entries(cfg.templates)) {
    if (k !== "default" && !/^[a-z0-9_]{1,60}$/.test(k)) return `The template name "${cut(k, 60)}" is not valid.`;
    if (typeof v !== "string" || v.length < 1 || v.length > 500) return `The template "${k}" is 1 to 500 characters.`;
    const stripped = v.replace(/\{(title|event|link|at)\}/g, "");
    if (stripped.includes("{") || stripped.includes("}")) {
      return `The template "${k}" may only use {title}, {event}, {link} and {at}.`;
    }
  }
  if (!Number.isInteger(cfg.max_attempts) || cfg.max_attempts < 1 || cfg.max_attempts > 8) return "The attempts are 1 to 8.";
  if (
    !Array.isArray(cfg.backoff_minutes) ||
    cfg.backoff_minutes.length < 1 ||
    cfg.backoff_minutes.length > 8 ||
    cfg.backoff_minutes.some((b) => !Number.isInteger(b) || b < 1 || b > 1440)
  ) {
    return "The backoff is 1 to 8 values of 1 to 1440 minutes.";
  }
  return null;
}

/**
 * The words of the message: the template of the event, else the default of the channel, else the built-in one.
 * No recipient, no body of the notice. Cut to the SMS limit of 480 characters.
 */
export function renderSmsText(
  templates: Record<string, unknown> | null | undefined,
  payload: Record<string, unknown>,
  appBaseUrl?: string,
): string {
  const event = typeof payload.event === "string" ? payload.event : "";
  const pick = (k: string): string | undefined =>
    typeof templates?.[k] === "string" && (templates[k] as string) ? (templates[k] as string) : undefined;
  const tpl = pick(event) ?? pick("default") ?? SMS_DEFAULT_TEMPLATE;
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
  return text.length > SMS_MAX_TEXT ? text.slice(0, SMS_MAX_TEXT - 1) + "…" : text;
}

/** Whether the channel can send right now: on and with a key. When this is false the channel is inert — no fetch, no send, no error. */
export function smsSendable(row: { enabled: boolean; has_key: boolean } | null | undefined): boolean {
  return !!row && row.enabled && row.has_key;
}

function basic(secret: string): string {
  return `Basic ${Buffer.from(secret, "utf8").toString("base64")}`;
}

/** The account REST API: a form post with basic authentication. The key is `ACCOUNT:TOKEN`. */
async function sendViaTwilio(fetchFn: SmsFetchLike, m: SmsSendInput, cfg: SmsChannelConfig, secret: string): Promise<SmsSendResult> {
  const account = secret.split(":")[0] ?? "";
  const body = new URLSearchParams({ To: m.to, From: cfg.sender, Body: m.text }).toString();
  const r = await postSmsJson(
    fetchFn,
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(account)}/Messages.json`,
    { "content-type": "application/x-www-form-urlencoded", authorization: basic(secret) },
    body,
  );
  if ("error" in r) return { ok: false, retry: true, error: r.error };
  const c = classifySms(r.http);
  return c.ok
    ? { ok: true, retry: false, http: r.http, id: str(r.json.sid) }
    : { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}` };
}

/** Per-message statuses that are tried again (throttled, internal error, quota, connection limit, send failed). */
const VONAGE_RETRY_STATUSES = new Set(["1", "5", "9", "10", "13"]);

/** The JSON SMS API: basic authentication with the key and the secret, JSON body. The key is `KEY:SECRET`. */
async function sendViaVonage(fetchFn: SmsFetchLike, m: SmsSendInput, cfg: SmsChannelConfig, secret: string): Promise<SmsSendResult> {
  const r = await postSmsJson(
    fetchFn,
    "https://rest.nexmo.com/sms/json",
    { "content-type": "application/json", authorization: basic(secret) },
    JSON.stringify({ from: cfg.sender, to: m.to, text: m.text }),
  );
  if ("error" in r) return { ok: false, retry: true, error: r.error };
  const c = classifySms(r.http);
  if (!c.ok) return { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}` };
  const msgs = r.json.messages as { status?: unknown; "message-id"?: unknown; "error-text"?: unknown }[] | undefined;
  const first = msgs?.[0];
  const status = first?.status !== undefined ? String(first.status) : undefined;
  if (status === "0") return { ok: true, retry: false, http: r.http, id: str(first?.["message-id"]) };
  return {
    ok: false,
    retry: status !== undefined && VONAGE_RETRY_STATUSES.has(status),
    http: r.http,
    error: cut(typeof first?.["error-text"] === "string" && first["error-text"] ? first["error-text"] : `SMS status ${status ?? "?"}`, 200),
  };
}

/** One SMS adapter for the channel: the provider comes from the channel config, so one registration covers both providers. */
export function createSmsAdapter(
  fetchFn: SmsFetchLike = (url, init) => fetch(url, init) as ReturnType<SmsFetchLike>,
): SmsProviderAdapter {
  return {
    channel: "sms",
    maxText: SMS_MAX_TEXT,
    validate: (cfg) => validateSmsConfig(cfg),
    validateSecret: (secret) => {
      if (validateSmsSecret("twilio", secret) === null || validateSmsSecret("vonage", secret) === null) return null;
      return "The key as ACCOUNT:TOKEN or KEY:SECRET.";
    },
    async send(m, cfg, secret) {
      if (!secret) return { ok: false, retry: false, error: "no key" };
      if (!cfg.sender) return { ok: false, retry: false, error: "sender not set" };
      if (!smsRecipientOk(m.to)) return { ok: false, retry: false, error: "recipient not valid" };
      if (cfg.provider === "vonage") return sendViaVonage(fetchFn, m, cfg, secret);
      if (cfg.provider === "default" || cfg.provider === "twilio") return sendViaTwilio(fetchFn, m, cfg, secret);
      return { ok: false, retry: false, error: "unknown provider" };
    },
  };
}

/** An adapter plugs into the central registry (called by the notification module setup, and by tests). */
export function registerSmsAdapter(registry: { register(adapter: SmsProviderAdapter): void }, fetchFn?: SmsFetchLike): void {
  registry.register(fetchFn ? createSmsAdapter(fetchFn) : createSmsAdapter());
}
