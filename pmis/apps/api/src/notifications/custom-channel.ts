/**
 * Admin-defined notification channels (add-ability): a new internet program or a new provider is added
 * entirely from settings, with no coding. The admin enters one definition — catalogue key and labels,
 * endpoint, auth, sender, payload template, message templates, events, attempts/backoff — the secret is
 * entered write-only and stored sealed by the settings door (the same AES-256-GCM store as
 * `outbound_channels.secret_enc`, migration 4038 of open PR #2819; this module never stores or logs it),
 * a test send proves the definition, and only then is the channel turned on (OFF by default).
 *
 * This module is the definition contract and the one generic adapter every custom channel sends through:
 * `validateCustomChannel` is the save-time check the settings door runs, `CustomChannelAdapter` plugs
 * into the central registry shape (`validate` / `validateSecret` / `send`), and
 * `customChannelDescriptor` is the catalogue/matrix entry the definition adds (its key joins the
 * type x channel matrix as an extra column, off by default, like the six channels of migration 9623).
 * The endpoint is https only with no credentials in the URL; at delivery the worker must resolve and
 * pin the address through the outbound SSRF guard (`resolveWebhookUrl` of the outbound engine) before
 * calling `send`, exactly as for a webhook destination — `send` itself only uses the injected fetch.
 * Examples an admin can add with no code: a Discord-style chat webhook
 * (`{"content":"{text}"}`, auth `none`, the URL is the secret), a local SMS gateway
 * (`{"to":"{to}","from":"{sender}","text":"{text}"}`, auth `bearer`), any REST provider that takes an
 * API-key header or an HMAC-signed body.
 */
import { createHmac, randomBytes } from "node:crypto";
import { classify, type FetchLike, type SendInput, type SendResult } from "./channel-registry";

const CUSTOM_AUTH_KINDS = ["none", "bearer", "basic", "api_key_header", "hmac_sha256"] as const;
type CustomAuthKind = (typeof CUSTOM_AUTH_KINDS)[number];

/** Placeholders a payload template may use. `{text}` is the rendered message; the rest are its parts. */
const CUSTOM_PAYLOAD_PLACEHOLDERS = ["to", "sender", "text", "title", "event", "link", "at", "key"] as const;

/** One admin-entered channel definition, as stored by the settings door (secret excluded: sealed, write-only). */
export interface CustomChannelDefinition {
  /** catalogue/matrix key: `custom_` + slug, never a built-in channel key */
  key: string;
  label_en: string;
  label_ar: string;
  /** OFF by default; the admin turns it on after a successful test send */
  enabled: boolean;
  /** https endpoint of the program/provider; no credentials in the URL */
  endpoint: string;
  method: "POST" | "PUT";
  auth: CustomAuthKind;
  /** header name for `api_key_header` (default `x-api-key`); signature/timestamp header names for `hmac_sha256` */
  auth_header?: string;
  timestamp_header?: string;
  /** nonce/delivery header names for `hmac_sha256` (defaults `x-nonce` / `x-delivery`): a fresh nonce per
   *  attempt and the stable delivery key, both inside the signature so a captured send cannot be replayed
   *  or re-labelled (ARCH46-27) */
  nonce_header?: string;
  delivery_header?: string;
  /** sender identity the provider expects (number, sender name, bot name); may be empty when the program needs none */
  sender: string;
  /** JSON body template with quoted placeholders, e.g. `{"content":"{text}"}` */
  payload_template: string;
  /** message text templates per event kind plus `default` ({title}/{event}/{link}/{at}), as on the built-in channels */
  templates: Record<string, string>;
  /** notification kinds this channel listens to (the outbound event kinds); at least one */
  events: string[];
  max_text: number;
  max_attempts: number;
  backoff_minutes: number[];
  /** extra static headers (never auth, host or cookie headers) */
  headers?: Record<string, string>;
}

const BUILT_IN_KEYS = ["in_app", "email", "sms", "whatsapp", "telegram", "web_push", "webhook", "chat", "mock"];
const FORBIDDEN_HEADERS = ["host", "cookie", "authorization", "content-length", "transfer-encoding", "connection"];
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;

function placeholdersOf(tpl: string): string[] {
  return [...tpl.matchAll(/\{([A-Za-z_]+)\}/g)].map((m) => m[1] ?? "");
}

/** Render a payload template: placeholders sit inside JSON strings and are JSON-escaped, so a quote or
 *  newline in the message can never break out of its string. Unknown placeholders are left for validation to refuse. */
function renderCustomPayload(tpl: string, vals: Record<string, string>): string {
  return tpl.replace(/\{([A-Za-z_]+)\}/g, (whole, name: string) =>
    name in vals ? JSON.stringify(vals[name]).slice(1, -1) : whole,
  );
}

/** The save-time check of a definition. Returns one error per bad field (`/field: message`), empty when it may be saved. */
export function validateCustomChannel(def: Partial<CustomChannelDefinition>): string[] {
  const errs: string[] = [];
  const key = def.key ?? "";
  if (!/^custom_[a-z][a-z0-9_]{1,39}$/.test(key) || BUILT_IN_KEYS.includes(key))
    errs.push("/key: custom_ followed by a lower-case slug; never a built-in channel.");
  if (!def.label_en?.trim() || def.label_en.length > 80) errs.push("/label_en: 1 to 80 characters.");
  if (!def.label_ar?.trim() || def.label_ar.length > 80) errs.push("/label_ar: 1 to 80 characters.");
  let url: URL | null;
  try {
    url = new URL(def.endpoint ?? "");
  } catch {
    url = null;
  }
  if (!url || url.protocol !== "https:" || url.username || url.password || (def.endpoint ?? "").length > 500)
    errs.push("/endpoint: an https URL of at most 500 characters, with no credentials in it.");
  if (def.method !== "POST" && def.method !== "PUT") errs.push("/method: POST or PUT.");
  if (!CUSTOM_AUTH_KINDS.includes(def.auth as CustomAuthKind))
    errs.push(`/auth: one of ${CUSTOM_AUTH_KINDS.join(", ")}.`);
  for (const [field, value] of [
    ["/auth_header", def.auth_header],
    ["/timestamp_header", def.timestamp_header],
    ["/nonce_header", def.nonce_header],
    ["/delivery_header", def.delivery_header],
  ] as const) {
    if (value !== undefined && (!HEADER_NAME.test(value) || FORBIDDEN_HEADERS.includes(value.toLowerCase())))
      errs.push(`${field}: a plain header name.`);
  }
  if ((def.sender ?? "").length > 100) errs.push("/sender: at most 100 characters.");
  const tpl = def.payload_template ?? "";
  if (!tpl || tpl.length > 2000) errs.push("/payload_template: a JSON text of 1 to 2000 characters.");
  else {
    const unknown = placeholdersOf(tpl).filter(
      (p) => !(CUSTOM_PAYLOAD_PLACEHOLDERS as readonly string[]).includes(p),
    );
    if (unknown.length) errs.push(`/payload_template: unknown placeholder {${unknown[0]}}.`);
    else if (!placeholdersOf(tpl).includes("text") && !placeholdersOf(tpl).includes("title"))
      errs.push("/payload_template: it must carry {text} (or {title}).");
    else {
      try {
        JSON.parse(renderCustomPayload(tpl, Object.fromEntries(CUSTOM_PAYLOAD_PLACEHOLDERS.map((p) => [p, "x"]))));
      } catch {
        errs.push("/payload_template: not valid JSON once the placeholders are filled.");
      }
    }
  }
  for (const [k, v] of Object.entries(def.templates ?? {})) {
    if (k.length > 60 || typeof v !== "string" || v.length < 1 || v.length > 500)
      errs.push(`/templates/${k}: a text of 1 to 500 characters.`);
    else if (placeholdersOf(v).some((p) => !["title", "event", "link", "at"].includes(p)))
      errs.push(`/templates/${k}: only {title}, {event}, {link} and {at} may be used.`);
  }
  if (!Array.isArray(def.events) || def.events.length < 1 || def.events.length > 100 ||
      def.events.some((e) => typeof e !== "string" || !/^[a-z][a-z0-9_]{0,59}$/.test(e)))
    errs.push("/events: 1 to 100 notification kinds.");
  if (!Number.isInteger(def.max_text) || (def.max_text as number) < 1 || (def.max_text as number) > 4000)
    errs.push("/max_text: 1 to 4000.");
  if (!Number.isInteger(def.max_attempts) || (def.max_attempts as number) < 1 || (def.max_attempts as number) > 8)
    errs.push("/max_attempts: 1 to 8.");
  if (!Array.isArray(def.backoff_minutes) || def.backoff_minutes.length < 1 || def.backoff_minutes.length > 8 ||
      def.backoff_minutes.some((b) => !Number.isInteger(b) || b < 1 || b > 1440))
    errs.push("/backoff_minutes: 1 to 8 values of 1 to 1440 minutes.");
  for (const [name, value] of Object.entries(def.headers ?? {})) {
    if (!HEADER_NAME.test(name) || FORBIDDEN_HEADERS.includes(name.toLowerCase()) ||
        typeof value !== "string" || value.length > 200 || /[\r\n]/.test(value))
      errs.push(`/headers/${name}: a plain header name and a value of at most 200 characters.`);
  }
  return errs;
}

/** True when the channel may be turned on: a valid definition, and a sealed secret unless auth is `none`. */
export function customChannelReady(def: CustomChannelDefinition, hasKey: boolean): string | null {
  const errs = validateCustomChannel(def);
  if (errs.length) return errs[0] ?? null;
  if (def.auth !== "none" && !hasKey) return "/secret: enter the key of the provider before turning the channel on.";
  return null;
}

/** The catalogue/matrix entry a definition adds: an extra matrix column, off by default, settings on the outbound page. */
export function customChannelDescriptor(def: CustomChannelDefinition) {
  return {
    key: def.key,
    label_en: def.label_en,
    label_ar: def.label_ar,
    settingsRoute: "/admin/settings/alerts/outbound",
    needsKey: def.auth !== "none",
    defaultOn: false as const,
  };
}

/** The body and headers of one send (also the test send: same builder, a sample message, no queue). The secret
 *  goes only into its auth header or the HMAC; it never appears in the body, a log or an error text. */
export function buildCustomRequest(
  def: CustomChannelDefinition,
  m: SendInput & { title?: string; event?: string; link?: string; at?: string },
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  nonce: string = randomBytes(16).toString("hex"),
): { url: string; method: string; headers: Record<string, string>; body: string } {
  const body = renderCustomPayload(def.payload_template, {
    to: m.to,
    sender: def.sender,
    text: m.text.slice(0, def.max_text),
    title: m.title ?? m.text,
    event: m.event ?? "",
    link: m.link ?? "",
    at: m.at ?? "",
    key: m.key,
  });
  const headers: Record<string, string> = { "content-type": "application/json", ...(def.headers ?? {}) };
  if (def.auth === "bearer") headers.authorization = `Bearer ${secret}`;
  else if (def.auth === "basic") headers.authorization = `Basic ${Buffer.from(secret, "utf8").toString("base64")}`;
  else if (def.auth === "api_key_header") headers[(def.auth_header ?? "x-api-key").toLowerCase()] = secret;
  else if (def.auth === "hmac_sha256") {
    // Replay expiry (ARCH46-27): fresh timestamp + nonce per attempt, the stable delivery key as the
    // receiver's dedup id, and the signature over all three plus the body. A receiver refuses a
    // timestamp outside its window (300s default) and answers a repeated delivery key without
    // applying it twice; neither header can be swapped on a captured request.
    const ts = String(nowSeconds);
    headers[(def.timestamp_header ?? "x-timestamp").toLowerCase()] = ts;
    headers[(def.nonce_header ?? "x-nonce").toLowerCase()] = nonce;
    headers[(def.delivery_header ?? "x-delivery").toLowerCase()] = m.key;
    headers[(def.auth_header ?? "x-signature").toLowerCase()] =
      `sha256=${createHmac("sha256", secret).update(`${ts}.${nonce}.${m.key}.${body}`).digest("hex")}`;
  }
  return { url: def.endpoint, method: def.method, headers, body };
}

/** The one generic adapter: every admin-defined channel sends through it, so a new program needs a definition, never code. */
export class CustomChannelAdapter {
  readonly channel: string;
  readonly maxText: number;
  constructor(
    private readonly def: CustomChannelDefinition,
    private readonly fetchFn: FetchLike,
  ) {
    this.channel = def.key;
    this.maxText = def.max_text;
  }
  validate(): string | null {
    const errs = validateCustomChannel(this.def);
    return errs.length ? (errs[0] ?? null) : null;
  }
  validateSecret(secret: string): string | null {
    if (this.def.auth === "none") return null;
    return secret.length >= 1 && secret.length <= 500 ? null : "The key of the provider (1 to 500 characters).";
  }
  async send(m: SendInput, secret: string): Promise<SendResult> {
    const bad = this.validate();
    if (bad) return { ok: false, retry: false, error: bad };
    if (this.def.auth !== "none" && !secret) return { ok: false, retry: false, error: "no key" };
    const req = buildCustomRequest(this.def, m, secret);
    try {
      const res = await this.fetchFn(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      let id: string | undefined;
      try {
        const j = (await res.json()) as Record<string, unknown>;
        const raw = j?.id ?? j?.message_id ?? j?.sid;
        if (typeof raw === "string" || typeof raw === "number") id = String(raw).slice(0, 200);
      } catch {
        id = undefined;
      }
      const c = classify(res.status);
      return c.ok ? { ok: true, retry: false, http: res.status, id } : { ok: false, retry: c.retry, http: res.status, error: `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, retry: true, error: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "request failed" };
    }
  }
  /** Test send from settings: one sample message through the real definition, before the channel is turned on. */
  testSend(secret: string, to = "test"): Promise<SendResult> {
    return this.send({ to, text: "Test notification", key: "test" }, secret);
  }
}
