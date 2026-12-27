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
 * (`notifications/channel-registry.ts`, #3881) and is the one SMS adapter of `integrations/channels.ts`
 * (`createAdapters`), registered into the registry at startup. The worker passes the full channel config
 * (provider included) and the settings door calls `validateSmsConfig`/`validateSmsSecret` for `sms`.
 * Answer mapping, the POST helper and template rendering are the registry's (`classify`, `postJson`,
 * `renderMessage`); the `*Sms*` names below are thin aliases kept for this module's tests.
 *
 * The table and the settings doors come from #2819 (migration 4038, `outbound_channels`); migration 9650
 * widens the provider check of that table to ('default', 'twilio', 'vonage') and the save door to accept a
 * provider per channel. The quiet-time hold is not decided here: the worker claim (`outbound_claim_channels`,
 * 4038) holds a delivery whose person is in quiet time, so the adapter never sees a held delivery.
 */
import {
  classify,
  postJson,
  renderMessage,
  type ChannelConfig,
  type FetchLike,
  type ProviderAdapter,
  type SendInput,
  type SendResult,
} from "./channel-registry";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";

/**
 * Default SMS transport (package 16): pinned-https only, exactly like the
 * other channels. The fixed provider host is resolved once, every address
 * validated public, the socket connects only to those addresses and
 * redirects are never followed; there is no bare-fetch path.
 */
export const pinnedSmsFetch: SmsFetchLike = async (url, init) => {
  const resolved = await resolveWebhookUrl(url);
  if ("error" in resolved) throw new Error(`provider URL refused: ${resolved.error}`);
  const res = await requestPinnedHttpsBody(resolved.target, {
    method: init.method, headers: init.headers, body: init.body,
    timeoutMs: 10_000, maxResponseBytes: 1_000_000,
  });
  return {
    status: res.status,
    json: async () => JSON.parse(res.body.toString("utf8")) as unknown,
    headers: { get: (name: string) => res.headers[name.toLowerCase()] ?? null },
  };
};
/** The SMS text limit (N-063). */
export const SMS_MAX_TEXT = 480;
/** The built-in text when a channel has no template (the same as the server: the title, then the link). */
export const SMS_DEFAULT_TEMPLATE = "{title}\n{link}";

/** The channel config as the registry passes it (provider, sender, templates, retry). */
export type SmsChannelConfig = ChannelConfig;

type SmsSendInput = SendInput;

type SmsSendResult = SendResult;

/** The provider-adapter shape of the central registry (channel-registry.ts). */
export type SmsProviderAdapter = ProviderAdapter;

export type SmsFetchLike = FetchLike;

/** The seeded SMS row: off, no key, no sender, built-in template, 3 attempts with backoff 1, 5, 30 minutes. */
export const SMS_CHANNEL_DEFAULTS: SmsChannelConfig = {
  provider: "default",
  sender: "",
  templates: { default: SMS_DEFAULT_TEMPLATE },
  max_attempts: 3,
  backoff_minutes: [1, 5, 30],
};

/** 2xx ok; 408, 429 and 5xx are tried again; any other answer is permanent (the registry mapping). */
export const classifySms = classify;

/** One POST over fetch: https only, a host fixed per adapter, no redirects, 10 s timeout, the key never in an error text (the registry helper). */
const postSmsJson = postJson;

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
 * No recipient, no body of the notice. Cut to the SMS limit of 480 characters (the registry rendering).
 */
export function renderSmsText(
  templates: Record<string, unknown> | null | undefined,
  payload: Record<string, unknown>,
  appBaseUrl?: string,
): string {
  return renderMessage(templates, payload, appBaseUrl, SMS_MAX_TEXT);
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
    : { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}`, retryAfterSeconds: r.retryAfterSeconds };
}

/** Per-message statuses that are tried again (throttled, internal error, quota, connection limit, send failed). */
const VONAGE_RETRY_STATUSES = new Set(["1", "5", "9", "10", "13"]);

/** The JSON SMS API: basic authentication with the key and the secret, JSON body. The key is `KEY:SECRET`. */
async function sendViaVonage(fetchFn: SmsFetchLike, m: SmsSendInput, cfg: SmsChannelConfig, secret: string): Promise<SmsSendResult> {
  const r = await postSmsJson(
    fetchFn,
    "https://rest.nexmo.com/sms/json",
    { "content-type": "application/json", authorization: basic(secret) },
    // client-ref carries the delivery id: Vonage dedupe/status matching (package 16).
    JSON.stringify({ from: cfg.sender, to: m.to, text: m.text, "client-ref": m.key.slice(0, 100) }),
  );
  if ("error" in r) return { ok: false, retry: true, error: r.error };
  const c = classifySms(r.http);
  if (!c.ok) return { ok: false, retry: c.retry, http: r.http, error: `HTTP ${r.http}`, retryAfterSeconds: r.retryAfterSeconds };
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
  fetchFn: SmsFetchLike = pinnedSmsFetch,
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
