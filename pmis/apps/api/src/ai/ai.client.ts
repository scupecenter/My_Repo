import { createHash, createSign } from "node:crypto";
import { Readable } from "node:stream";
import { requestPinnedUrlStream, resolvePinnedUrl, retryAfterOf } from "../integrations/pinned-https";
import { egressPost } from "../integrations/egress";

/**
 * AI foundation (migration 1661, contract 0.15.1661): the one HTTPS client that talks to a configured provider
 * (provider-compatible chat completions; a local model server or an external provider speak the same API).
 * No SDK, no new dependency. The provider abstraction: the setting picks the active provider and each provider carries
 * its own endpoint, model list with a default, and timeout; a failed call may fall back to the other provider once.
 * The endpoint rule (checked again at every call): an external provider needs https and a public address and is locked
 * unless the admin switched external_allowed on (no data leaves the network otherwise); a local provider needs every
 * address of the host to be loopback or private. The browser never talks to the model.
 */

const MAX_RESPONSE_CHARS = 200_000;
/** Hard read cap for one external provider reply through the egress door (main); a larger body is refused, never buffered whole. */
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_STREAM_TOTAL_BYTES = 8 * 1024 * 1024;
/** One line of a stream is a small JSON event; a line that grows past this has no newline coming and is refused (a misbehaving server cannot fill memory). */
const MAX_STREAM_LINE_CHARS = 1_000_000;

export type AiProviderKind = "local" | "external";
export interface AiProviderCfg { endpoint_url: string; models: string[]; default_model: string; timeout_ms: number; embeddings_model?: string }
export interface AiConfig {
  access: "off" | "read" | "read_write";
  provider: AiProviderKind;
  providers: Record<AiProviderKind, AiProviderCfg>;
  external_allowed: boolean; fallback: boolean;
  features: Record<string, boolean>; per_user_daily: number; global_daily: number; keep_text: boolean; redact: string[];
  ask?: { temperature?: number };
  governance?: unknown;
}

/** The model a provider serves: its default, else the first of its list, else nothing configured. */
/** Package 25: the forced connection-test fingerprint. A successful test is bound to exactly
 * this provider kind, endpoint, chat model and embeddings model; activation refuses any other
 * fingerprint, so a test of one endpoint/model can never carry another into service. No secret
 * rides in it (key replacement/clearing stales the test through the audit trail instead). */
export function aiConnectionFingerprint(kind: AiProviderKind, p: AiProviderCfg): string {
  return createHash("sha256")
    .update([kind, p.endpoint_url.trim(), providerModel(p), (p.embeddings_model ?? "").trim()].join("\n"))
    .digest("hex");
}

export function providerModel(p: AiProviderCfg): string {
  return p.default_model || p.models[0] || "";
}

/** The address rule of one provider kind, as a pinned-https resolution rule: an external provider
 * may only reach public addresses over https, a local one only loopback/private addresses. */
function pinnedRule(kind: AiProviderKind): { schemes: readonly string[]; address: "public" | "private" } {
  return kind === "external" ? { schemes: ["https"], address: "public" } : { schemes: ["http", "https"], address: "private" };
}

/** A provider HTTP failure. The message stays the short `http <status>` code the service audits;
 * headers, body and the key never ride along in an error (zero secrets in logs/audit). */
export class AiHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs: number | undefined;
  attempts = 1;
  constructor(status: number, retryAfterMs?: number) {
    super(`http ${status}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

/** Bounded retry policy for one provider call: at most 3 attempts inside the provider's own
 * timeout budget (the service's deadline semantics are unchanged), exponential backoff with
 * jitter, a provider Retry-After honoured up to a cap. Only transient failures retry — 429 and
 * gateway statuses (502/503/504) and connection-level network errors before any token streamed.
 * A redirect (3xx), any other 4xx, an endpoint refusal, a bad stream and an empty reply never
 * retry: re-sending would either repeat a refusal or risk a second billed generation. Every
 * attempt re-resolves and re-pins the endpoint, so a retry can never ride a stale DNS answer.
 * The exhausted failure is durable in the ai_calls audit row the service finishes (with the
 * attempt count in its trace); no prompt outbox is kept, because calls are synchronous and
 * keep_text=false forbids storing the prompt for a later replay. */
export const AI_RETRY_MAX_ATTEMPTS = 3;
const AI_RETRY_BASE_MS = 250;
const AI_RETRY_AFTER_CAP_MS = 5_000;
const RETRYABLE_NETWORK_CODES = new Set(["ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "EPIPE", "EAI_AGAIN", "ENOTFOUND", "UND_ERR_SOCKET"]);

function isRetryable(e: unknown): boolean {
  if (e instanceof AiHttpError) return e.status === 429 || e.status === 502 || e.status === 503 || e.status === 504;
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === "string" && RETRYABLE_NETWORK_CODES.has(code);
}

export async function withAiRetry<T>(
  budgetMs: number,
  run: (attempt: number, remainingMs: number) => Promise<T>,
  opts: { emitted?: () => boolean; sleep?: (ms: number) => Promise<void>; random?: () => number } = {},
): Promise<{ value: T; attempts: number }> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const deadline = Date.now() + Math.max(1, budgetMs);
  let lastError: unknown;
  for (let attempt = 1; attempt <= AI_RETRY_MAX_ATTEMPTS; attempt += 1) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    try {
      const value = await run(attempt, remaining);
      return { value, attempts: attempt };
    } catch (e) {
      lastError = e;
      if (e instanceof AiHttpError) e.attempts = attempt;
      else if (e && typeof e === "object") (e as { attempts?: number }).attempts = attempt;
      const left = deadline - Date.now();
      if (attempt === AI_RETRY_MAX_ATTEMPTS || !isRetryable(e) || opts.emitted?.()) throw e;
      const retryAfter = e instanceof AiHttpError ? e.retryAfterMs : undefined;
      const backoff = retryAfter !== undefined
        ? Math.min(retryAfter, AI_RETRY_AFTER_CAP_MS)
        : AI_RETRY_BASE_MS * 2 ** (attempt - 1) + Math.floor((opts.random ?? Math.random)() * AI_RETRY_BASE_MS);
      if (backoff >= left) throw e;
      await sleep(backoff);
    }
  }
  throw lastError ?? new Error("timeout");
}

/**
 * One POST to a provider endpoint through pinned-https (999712): the final URL is resolved exactly
 * once, every answer must satisfy the kind rule, and the socket connects only to those validated
 * addresses — there is no check-then-fetch window for DNS rebinding, and no name is re-resolved
 * at connect time. Redirects are never followed: a 3xx is refused as an http error, so the
 * provider key in the headers can only ever travel to the endpoint that was resolved and pinned.
 * The endpoint rule is enforced here, at the one place that opens the connection, so no caller
 * can reach a forbidden address by skipping the earlier checkAiEndpoint.
 */
async function postPinned(kind: AiProviderKind, urlText: string, headers: Record<string, string>, body: string, timeoutMs: number): Promise<Readable> {
  if (kind === "external") {
    // Main's one egress door owns every outbound connector call: resolve once,
    // connect only to the validated public addresses, never follow redirects,
    // cap the reply at MAX_RESPONSE_BYTES. The buffered body is handed back as
    // a one-chunk stream so retry/status handling below stays single-path.
    const r = await egressPost(urlText, headers, body, { timeoutMs, maxResponseBytes: MAX_RESPONSE_BYTES });
    if (r.status < 200 || r.status > 299) {
      const retryAfter = retryAfterOf(r.headers);
      throw new AiHttpError(r.status, retryAfter === undefined ? undefined : retryAfter * 1000);
    }
    return Readable.from([r.body]);
  }
  const resolved = await resolvePinnedUrl(urlText, pinnedRule(kind));
  if ("error" in resolved) throw new Error(resolved.error);
  // The body is the AI request the admin configured this provider to receive (prompt/embeddings
  // input, never a local file read — this module imports no fs): the target was just resolved and
  // pinned under the kind rule above, redirects are refused below, and the service holds the
  // external lock. Sending it to that pinned endpoint is the product function, not exfiltration.
  // codeql[js/file-access-to-http] false positive: pinned admin-configured AI endpoint, intended request body (see above)
  const res = await requestPinnedUrlStream(resolved.target, { method: "POST", headers, body, timeoutMs });
  if (res.status < 200 || res.status > 299) {
    const retryAfter = retryAfterOf(res.headers);
    res.stream.destroy();
    throw new AiHttpError(res.status, retryAfter === undefined ? undefined : retryAfter * 1000);
  }
  return res.stream;
}

/** The endpoint rule. Returns an error text, or null when the endpoint may be called for this provider kind.
 * Save-time and pre-call check only — the connection itself re-resolves and pins in postPinned, so this
 * check can never be the thing that lets a rebound address through. It runs the exact resolution the
 * connection will run (resolvePinnedUrl under the kind rule: one bounded resolution, every answer
 * judged, trailing-dot and credential forms judged the same way), so the rule an admin saves under is
 * the rule the socket connects under, with no second, divergent DNS implementation to drift apart.
 * A query or fragment in the saved endpoint is refused: the client appends its fixed path
 * (/chat/completions, /embeddings, /messages) to the endpoint text, so a smuggled `?` or `#` would
 * silently move that fixed path into the query/fragment and send the key to a request target that was
 * never the configured one. The one legitimate query (Azure api-version) is added by the client itself. */
export async function checkAiEndpoint(kind: AiProviderKind, endpointUrl: string): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(endpointUrl);
  } catch {
    return "not a URL";
  }
  if (u.search || u.hash) return "no query or fragment in the endpoint";
  const resolved = await resolvePinnedUrl(endpointUrl, pinnedRule(kind));
  return "error" in resolved ? resolved.error : null;
}

/** Applies the admin's redaction list (literal substrings) to outgoing text. */
export function redactText(text: string, redact: string[]): string {
  let out = text;
  for (const r of redact ?? []) if (r) out = out.split(r).join("…");
  return out;
}

export interface AiReply { text: string; requestBytes: number; responseBytes: number; attempts: number }

/** The wire style of an endpoint, from its host: Anthropic and Azure OpenAI speak their own shapes; every other
 * server (a local Ollama/vLLM/LM Studio box, OpenAI, Gemini's compatible endpoint, any paid compatible provider)
 * speaks the chat-completions shape. The admin only enters endpoint, model names and the sealed key. */
export type AiProviderStyle = "openai_compatible" | "anthropic" | "azure_openai" | "bedrock" | "vertex";
export function aiProviderStyle(endpointUrl: string): AiProviderStyle {
  let host: string;
  try { host = new URL(endpointUrl).hostname.toLowerCase(); } catch { return "openai_compatible"; }
  if (host === "api.anthropic.com") return "anthropic";
  if (host.endsWith(".openai.azure.com")) return "azure_openai";
  if (/^bedrock-runtime\.[a-z0-9-]+\.amazonaws\.com$/.test(host)) return "bedrock";
  if (host.endsWith("-aiplatform.googleapis.com") || host === "aiplatform.googleapis.com") return "vertex";
  return "openai_compatible";
}

/** The exact request for one call, per wire style. Pure, so the paid/local shapes are unit-tested without a network. */
export function aiRequestShape(p: AiProviderCfg, model: string, apiKey: string | null, prompt: string, images: AiImage[] = [], temperature?: number, vertexToken?: string | null): { style: AiProviderStyle; url: string; headers: Record<string, string>; body: string } {
  const style = aiProviderStyle(p.endpoint_url);
  const base = p.endpoint_url.replace(/\/$/, "");
  if (style === "bedrock") {
    // Amazon Bedrock Converse API; the sealed secret is the Bedrock API key (Bearer), header only.
    const content = images.length
      ? [{ text: prompt }, ...images.map((im) => ({ image: { format: im.mime.split("/")[1] ?? "png", source: { bytes: im.data_base64 } } }))]
      : [{ text: prompt }];
    return {
      style, url: `${base}/model/${encodeURIComponent(model)}/converse`,
      headers: { "content-type": "application/json", accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ messages: [{ role: "user", content }], inferenceConfig: { maxTokens: 4096, ...(temperature !== undefined ? { temperature } : {}) } }),
    };
  }
  if (style === "vertex") {
    // Google Vertex AI generateContent; endpoint carries project/location/model.
    // OAuth2 Bearer when a token was exchanged, else the express API key header.
    const parts: unknown[] = images.length
      ? [{ text: prompt }, ...images.map((im) => ({ inlineData: { mimeType: im.mime, data: im.data_base64 } }))]
      : [{ text: prompt }];
    return {
      style, url: `${base}:generateContent`,
      headers: { "content-type": "application/json",
        ...(vertexToken ? { authorization: `Bearer ${vertexToken}` }
          : apiKey ? { "x-goog-api-key": apiKey } : {}) },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { maxOutputTokens: 4096, ...(temperature !== undefined ? { temperature } : {}) } }),
    };
  }
  if (style === "anthropic") {
    const content: unknown = images.length
      ? [{ type: "text", text: prompt }, ...images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.mime, data: im.data_base64 } }))]
      : prompt;
    return {
      style, url: `${base}/messages`,
      headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", ...(apiKey ? { "x-api-key": apiKey } : {}) },
      body: JSON.stringify({ model, max_tokens: 4096, messages: [{ role: "user", content }], stream: true, ...(temperature !== undefined ? { temperature } : {}) }),
    };
  }
  const content: unknown = images.length
    ? [{ type: "text", text: prompt }, ...images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.data_base64}` } }))]
    : prompt;
  const body = JSON.stringify({ model, messages: [{ role: "user", content }], stream: true, ...(temperature !== undefined ? { temperature } : {}) });
  if (style === "azure_openai") {
    return {
      style, url: `${base}/chat/completions?api-version=2024-10-21`,
      headers: { "content-type": "application/json", ...(apiKey ? { "api-key": apiKey } : {}) },
      body,
    };
  }
  return {
    style, url: `${base}/chat/completions`,
    headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body,
  };
}

/** Vertex OAuth2 (audit wave): a project-path Vertex endpoint does not accept
 *  an API key; it needs an OAuth2 access token. The sealed secret from the
 *  Settings screen is either a service-account JSON (client_email +
 *  private_key, exchanged through a signed RS256 JWT assertion) or an
 *  authorized-user JSON (client_id/client_secret/refresh_token, refreshed).
 *  The token exchange rides the same pinned-https door to
 *  oauth2.googleapis.com, the access token is cached in memory only until
 *  shortly before expiry and then refreshed, and no secret or token is ever
 *  returned, logged or put in a URL. A plain API key stays valid only for
 *  the express (non-project) endpoint; a project path without an OAuth
 *  credential fails closed instead of sending a key Google will refuse. */
export type VertexCredential =
  | { kind: "service_account"; clientEmail: string; privateKey: string; tokenUri: string }
  | { kind: "authorized_user"; clientId: string; clientSecret: string; refreshToken: string };

export function parseVertexCredential(secret: string | null): VertexCredential | null {
  if (!secret || !secret.trim().startsWith("{")) return null;
  let j: Record<string, unknown>;
  try { j = JSON.parse(secret) as Record<string, unknown>; } catch { return null; }
  const str = (k: string) => (typeof j[k] === "string" && (j[k] as string).trim() !== ""
    ? (j[k] as string).trim() : null);
  if (j.type === "service_account") {
    const clientEmail = str("client_email");
    const privateKey = typeof j.private_key === "string" && j.private_key.includes("PRIVATE KEY")
      ? j.private_key : null;
    const tokenUri = str("token_uri") ?? "https://oauth2.googleapis.com/token";
    if (!clientEmail || !privateKey || tokenUri !== "https://oauth2.googleapis.com/token") return null;
    return { kind: "service_account", clientEmail, privateKey, tokenUri };
  }
  if (j.type === "authorized_user") {
    const clientId = str("client_id"); const clientSecret = str("client_secret");
    const refreshToken = str("refresh_token");
    if (!clientId || !clientSecret || !refreshToken) return null;
    return { kind: "authorized_user", clientId, clientSecret, refreshToken };
  }
  return null;
}

const b64url = (v: string | Buffer): string =>
  (typeof v === "string" ? Buffer.from(v, "utf8") : v).toString("base64url");

/** The signed JWT assertion a service account exchanges for an access token. */
export function vertexJwtAssertion(cred: VertexCredential, nowSec: number): string {
  if (cred.kind !== "service_account") throw new Error("vertex_oauth_required");
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: cred.clientEmail,
    scope: "https://www.googleapis.com/auth/cloud-platform",
    aud: "https://oauth2.googleapis.com/token",
    iat: nowSec, exp: nowSec + 3600,
  }));
  const signer = createSign("RSA-SHA256");
  signer.update(`${header}.${claims}`);
  return `${header}.${claims}.${b64url(signer.sign(cred.privateKey))}`;
}

/** The token-exchange request (JWT bearer or refresh-token grant). */
export function vertexTokenRequest(cred: VertexCredential, nowSec: number):
  { url: string; headers: Record<string, string>; body: string } {
  const form = cred.kind === "service_account"
    ? new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: vertexJwtAssertion(cred, nowSec),
      })
    : new URLSearchParams({
        grant_type: "refresh_token", client_id: cred.clientId,
        client_secret: cred.clientSecret, refresh_token: cred.refreshToken,
      });
  return {
    url: "https://oauth2.googleapis.com/token",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: form.toString(),
  };
}

const vertexTokenCache = new Map<string, { token: string; expiresAtMs: number }>();

/** A live Vertex access token for the sealed credential, refreshed through
 *  pinned-https when the cached one is near expiry. Null when the secret is
 *  not an OAuth credential; throws a short code on exchange failure. */
export async function vertexAccessToken(secret: string | null, timeoutMs: number): Promise<string | null> {
  const cred = parseVertexCredential(secret);
  if (!cred) return null;
  const cacheKey = createHash("sha256").update(secret!).digest("hex");
  const cached = vertexTokenCache.get(cacheKey);
  if (cached && cached.expiresAtMs > Date.now() + 60_000) return cached.token;
  const req = vertexTokenRequest(cred, Math.floor(Date.now() / 1000));
  const stream = await postPinned("external", req.url, req.headers, req.body, timeoutMs);
  let raw = ""; let bytes = 0;
  const dec = new TextDecoder();
  try {
    for await (const chunk of stream) {
      bytes += chunk.byteLength;
      if (bytes > 64 * 1024) throw new Error("bad stream");
      raw += dec.decode(chunk, { stream: true });
    }
  } finally { stream.destroy(); }
  const j = JSON.parse(raw) as { access_token?: unknown; expires_in?: unknown };
  if (typeof j.access_token !== "string" || j.access_token === "") {
    throw new Error("vertex_oauth_failed");
  }
  const expiresIn = typeof j.expires_in === "number" && Number.isFinite(j.expires_in)
    ? Math.min(86_400, Math.max(60, j.expires_in)) : 3600;
  vertexTokenCache.set(cacheKey, { token: j.access_token, expiresAtMs: Date.now() + expiresIn * 1000 });
  return j.access_token;
}

/** The credential presented to Vertex: OAuth Bearer for a project path (or
 *  whenever the sealed secret is an OAuth credential), else the express
 *  API key. Returns the token to shape headers with, or null for api-key. */
async function vertexBearer(p: AiProviderCfg, apiKey: string | null): Promise<string | null> {
  const token = await vertexAccessToken(apiKey, p.timeout_ms);
  if (token) return token;
  if (/\/projects\/[^/]+\//.test(p.endpoint_url)) throw new Error("vertex_oauth_required");
  return null;
}

/** Text of a non-streaming JSON reply (Bedrock Converse / Vertex generateContent). */
export function parseAiJsonReply(style: AiProviderStyle, j: unknown): string {
  const rec = (j ?? {}) as Record<string, unknown>;
  if (style === "bedrock") {
    const content = (((rec.output as Record<string, unknown>)?.message as Record<string, unknown>)?.content ?? []) as Record<string, unknown>[];
    return content.map((c) => String(c.text ?? "")).join("");
  }
  if (style === "vertex") {
    const cand = (Array.isArray(rec.candidates) ? rec.candidates[0] : undefined) as Record<string, unknown> | undefined;
    const parts = (((cand?.content as Record<string, unknown>)?.parts) ?? []) as Record<string, unknown>[];
    return parts.map((c) => String(c.text ?? "")).join("");
  }
  return "";
}

/** Embeddings request per wire style (Bedrock InvokeModel / Vertex predict / compatible /embeddings). */
export function aiEmbedShape(p: AiProviderCfg, model: string, apiKey: string | null, input: string, vertexToken?: string | null): { style: AiProviderStyle; url: string; headers: Record<string, string>; body: string } {
  const style = aiProviderStyle(p.endpoint_url);
  const base = p.endpoint_url.replace(/\/$/, "");
  if (style === "bedrock") return { style, url: `${base}/model/${encodeURIComponent(model)}/invoke`,
    headers: { "content-type": "application/json", accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ inputText: input }) };
  if (style === "vertex") return { style, url: `${base}:predict`,
    headers: { "content-type": "application/json",
      ...(vertexToken ? { authorization: `Bearer ${vertexToken}` }
        : apiKey ? { "x-goog-api-key": apiKey } : {}) },
    body: JSON.stringify({ instances: [{ content: input }] }) };
  return { style, url: `${base}/embeddings`,
    headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ model, input }) };
}

/** One image for a vision call, carried as a data URL part (the provider-compatible shape; the local model server and the vision servers read it). */
export interface AiImage { mime: string; data_base64: string }
export interface AiCallOpts { onToken?: (token: string) => void; images?: AiImage[]; temperature?: number }

/** Reads one server-sent-events body (provider-compatible streaming): `data: {...}` lines, `data: [DONE]` ends. */
async function readStream(body: AsyncIterable<Uint8Array>, onToken: ((token: string) => void) | undefined): Promise<string> {
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  // TEST2-20261218-11: cap total streamed bytes, not only one line / the kept text, so a
  // provider sending endless small lines cannot burn CPU until its timeout.
  let totalBytes = 0;
  for await (const value of body) {
    totalBytes += value.byteLength;
    if (totalBytes > MAX_STREAM_TOTAL_BYTES) throw new Error("bad stream");
    buf += dec.decode(value, { stream: true });
    // One line is capped whether or not its newline eventually arrives: a multi-megabyte
    // single line must not be buffered whole before the cap is judged.
    const firstNl = buf.indexOf("\n");
    if ((firstNl < 0 && buf.length > MAX_STREAM_LINE_CHARS) || firstNl > MAX_STREAM_LINE_CHARS) throw new Error("bad stream");
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") { buf = ""; break; }
      try {
        const j = JSON.parse(data) as { choices?: { delta?: { content?: unknown }; message?: { content?: unknown } }[]; delta?: { type?: string; text?: unknown }; content_block?: { text?: unknown } };
        const piece = String(j.choices?.[0]?.delta?.content ?? j.choices?.[0]?.message?.content ?? (j.delta?.type === "text_delta" ? j.delta.text : undefined) ?? j.content_block?.text ?? "");
        if (piece) {
          text = (text + piece).slice(0, MAX_RESPONSE_CHARS);
          onToken?.(piece);
        }
      } catch {
        throw new Error("bad stream");
      }
    }
  }
  return text;
}

export interface AiEmbedReply { vector: number[]; requestBytes: number; responseBytes: number; attempts: number }

/**
 * One embeddings call against one provider (9735, provider-compatible /embeddings, the same de facto standard as chat). The
 * reply is one vector; no streaming. Throws Error with a short code on any failure.
 */
export async function callEmbeddings(kind: AiProviderKind, p: AiProviderCfg, model: string, apiKey: string | null, input: string): Promise<AiEmbedReply> {
  const bad = await checkAiEndpoint(kind, p.endpoint_url);
  if (bad) throw new Error(`endpoint: ${bad}`);
  const vertexToken = aiProviderStyle(p.endpoint_url) === "vertex" ? await vertexBearer(p, apiKey) : null;
  const shape = aiEmbedShape(p, model, apiKey, input, vertexToken);
  const body = shape.body;
  const url = shape.url;
  const headers = shape.headers;
  const started = Date.now();
  try {
    const { value, attempts } = await withAiRetry(p.timeout_ms, async (_attempt, remainingMs) => {
      const stream = await postPinned(kind, url, headers, body, remainingMs);
      try {
        let text = "";
        let bytes = 0;
        const dec = new TextDecoder();
        for await (const chunk of stream) {
          bytes += chunk.byteLength;
          if (bytes > MAX_STREAM_LINE_CHARS) throw new Error("bad stream");
          text += dec.decode(chunk, { stream: true });
        }
        text += dec.decode();
        const parsed = JSON.parse(text) as { data?: { embedding?: number[] }[]; embedding?: number[]; predictions?: { embeddings?: { values?: number[] } }[] };
        const vector = parsed.data?.[0]?.embedding ?? parsed.embedding ?? parsed.predictions?.[0]?.embeddings?.values;
        // Finite, bounded-dimension numbers only: JSON 1e999 parses to Infinity and a
        // hostile/broken provider must not store a non-finite or unbounded vector.
        if (!Array.isArray(vector) || vector.length === 0 || vector.length > 16384
          || !vector.every((x) => typeof x === "number" && Number.isFinite(x))) throw new Error("empty reply");
        return { vector, responseBytes: Buffer.byteLength(text) };
      } finally {
        stream.destroy();
      }
    });
    return { vector: value.vector, requestBytes: Buffer.byteLength(body), responseBytes: value.responseBytes, attempts };
  } catch (e) {
    if (Date.now() - started >= p.timeout_ms && !(e instanceof AiHttpError)) throw new Error("timeout", { cause: e });
    throw e;
  }
}

/**
 * One chat completion against one provider, streamed (stream: true, the provider-compatible de facto standard; every
 * the local model server/the local model server/the local model server server speaks it): the tokens are accumulated and the full text returned; onToken, when given,
 * sees each piece as it arrives (the feature endpoints use it to show progress). Throws Error with a short code on any
 * failure.
 */
export async function callModel(kind: AiProviderKind, p: AiProviderCfg, model: string, apiKey: string | null, prompt: string, opts: AiCallOpts = {}): Promise<AiReply> {
  const bad = await checkAiEndpoint(kind, p.endpoint_url);
  if (bad) throw new Error(`endpoint: ${bad}`);
  const vertexToken = aiProviderStyle(p.endpoint_url) === "vertex" ? await vertexBearer(p, apiKey) : null;
  const shape = aiRequestShape(p, model, apiKey, prompt, opts.images ?? [], opts.temperature, vertexToken);
  const body = shape.body;
  let emitted = false;
  const onToken = opts.onToken ? (tok: string) => { emitted = true; opts.onToken!(tok); } : undefined;
  const started = Date.now();
  try {
    const { value: text, attempts } = await withAiRetry(p.timeout_ms, async (_attempt, remainingMs) => {
      const stream = await postPinned(kind, shape.url, shape.headers, body, remainingMs);
      try {
        if (shape.style === "bedrock" || shape.style === "vertex") {
          let raw = ""; let bytes = 0;
          const dec = new TextDecoder();
          for await (const chunk of stream) { bytes += chunk.byteLength; if (bytes > MAX_STREAM_TOTAL_BYTES) throw new Error("bad stream"); raw += dec.decode(chunk, { stream: true }); }
          const text = parseAiJsonReply(shape.style, JSON.parse(raw) as unknown).slice(0, MAX_RESPONSE_CHARS);
          if (!text) throw new Error("empty reply");
          onToken?.(text);
          return text;
        }
        const text = (await readStream(stream, onToken)).slice(0, MAX_RESPONSE_CHARS);
        if (!text) throw new Error("empty reply");
        return text;
      } finally {
        stream.destroy();
      }
    }, { emitted: () => emitted });
    return { text, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text), attempts };
  } catch (e) {
    if (Date.now() - started >= p.timeout_ms && !(e instanceof AiHttpError)) throw new Error("timeout", { cause: e });
    throw e;
  }
}
