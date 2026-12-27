import { randomUUID } from "node:crypto";
import type { Readable } from "node:stream";
import { requestPinnedUrlStream, resolvePinnedUrl, retryAfterOf } from "../integrations/pinned-https";
import { geminiSpeechBody, geminiTranscribeBody, parseGeminiAudio, parseTranscription, speechEndpoint, transcriptionForm, ttsBody } from "./ai-speech";
import {
  aiProviderStyleOf, bedrockRegion, chatReplyText, chatRequest, discoveryCatalogue, discoveryNextCursor,
  discoverySupported, embeddingsVector, mergeDiscoveryPage, resolveChatRequest, resolveDiscoveryRequest,
  resolveEmbeddingsRequest, streamPiece, vertexAccessToken, vertexTarget, type AiDiscoveredModel, type AiDiscoveryConflict,
  type AiProviderStyle,
} from "./ai-providers";
export type { AiProviderStyle } from "./ai-providers";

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
const MAX_STREAM_TOTAL_BYTES = 8 * 1024 * 1024;
/** One line of a stream is a small JSON event; a line that grows past this has no newline coming and is refused (a misbehaving server cannot fill memory). */
const MAX_STREAM_LINE_CHARS = 1_000_000;

export type AiProviderKind = "local" | "external";
export interface AiProviderCfg {
  endpoint_url: string; models: string[]; default_model: string; timeout_ms: number; embeddings_model?: string;
  /** 12411 provider adapters: explicit wire style (empty = detect from host), Bedrock region + access
   * key id, Vertex project + location, and a separate embeddings endpoint (e.g. Voyage for Anthropic).
   * Secrets never live here: they stay in the encrypted write-only key slot. */
  style?: string; region?: string; access_key_id?: string;
  vertex_project?: string; vertex_location?: string; embeddings_endpoint_url?: string; embeddings_key_fallback?: boolean;
  discovery_field_map?: Record<string, string>;
  /** Package 43 speech models of this provider (empty = not configured). */
  speech_model?: string; tts_model?: string; tts_voice?: string;
  /** Package 13: extra local provider endpoints tried in order after the main local one. */
  local_fallbacks?: { endpoint_url: string; default_model: string }[];
}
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
 * attempt re-resolves and re-pins the endpoint, so a retry can never ride a stale DNS answer
 * (a Bedrock SigV4 signature minted for the shape stays valid across the bounded budget). The
 * exhausted failure is durable in the ai_calls audit row the service finishes (with the attempt
 * count in its trace); no prompt outbox is kept, because calls are synchronous and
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
 * One request to a provider endpoint through pinned-https: the final URL (the configured
 * endpoint, a separate embeddings endpoint, or a derived Vertex/Bedrock host — whatever the wire
 * shape carries) is resolved exactly once, every answer must satisfy the kind rule, and the
 * socket connects only to those validated addresses — there is no check-then-fetch window for
 * DNS rebinding, and no name is re-resolved at connect time. Redirects are never followed: a 3xx
 * is refused as an http error, so the provider key in the headers can only ever travel to the
 * endpoint that was resolved and pinned. The rule is enforced here, at the one place that opens
 * the connection, so no caller can reach a forbidden address by skipping checkAiEndpoint.
 */
async function requestPinned(kind: AiProviderKind, method: string, urlText: string,
  headers: Record<string, string>, body: string | Buffer | undefined, timeoutMs: number): Promise<Readable> {
  const resolved = await resolvePinnedUrl(urlText, pinnedRule(kind), { timeoutMs });
  if ("error" in resolved) throw new Error(resolved.error);
  // The body is the AI request the admin configured this provider to receive (prompt/embeddings
  // input, never a local file read): the target was just resolved and pinned under the kind rule
  // above, redirects are refused below, and the service holds the external lock. Sending it to
  // that pinned endpoint is the product function, not file exfiltration.
  // codeql[js/file-access-to-http] false positive: pinned admin-configured AI endpoint, intended request body (see above)
  const res = await requestPinnedUrlStream(resolved.target, { method, headers, body, timeoutMs });
  if (res.status < 200 || res.status > 299) {
    const retryAfter = retryAfterOf(res.headers);
    res.stream.destroy();
    throw new AiHttpError(res.status, retryAfter === undefined ? undefined : retryAfter * 1000);
  }
  return res.stream;
}

/**
 * The Vertex OAuth token exchange transport: the signed service-account assertion travels only
 * to Google's fixed token endpoint, resolved once and pinned as a public https target, redirects
 * refused (a 3xx comes back as the status and vertexAccessToken refuses it). This replaces the
 * global fetch the exchange used before, whose DNS answer could differ from any check and which
 * would follow a redirect with the assertion in the body. The fetch-shaped signature keeps the
 * injectable seam the fake-provider tests stub.
 */
async function pinnedOAuthFetch(url: string, init: { method?: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal } = {}): Promise<Response> {
  const resolved = await resolvePinnedUrl(url, { schemes: ["https"], address: "public" }, { signal: init.signal });
  if ("error" in resolved) throw new Error(`vertex oauth: ${resolved.error}`);
  const res = await requestPinnedUrlStream(resolved.target, {
    method: init.method ?? "POST", headers: init.headers ?? {}, body: init.body, signal: init.signal,
  });
  try {
    let text = "";
    for await (const chunk of res.stream) {
      text += chunk.toString("utf8");
      if (text.length > 65_536) throw new Error("vertex oauth: reply too large");
    }
    return new Response(text, { status: res.status });
  } finally {
    res.stream.destroy();
  }
}

async function readPinnedText(stream: Readable, onActivity?: () => void, maxChars = MAX_STREAM_LINE_CHARS): Promise<string> {
  let text = "";
  for await (const chunk of stream) {
    onActivity?.();
    text += chunk.toString("utf8");
    if (text.length > maxChars) throw new Error("bad stream");
  }
  return text;
}

/**
 * The derived-host rule (12411): Vertex calls go to the constructed
 * <location>-aiplatform.googleapis.com base and Bedrock discovery to the
 * bedrock.<region> control host, not to the endpoint the admin typed. Those
 * hosts must pass the same local/external address rule before any secret or
 * prompt leaves, so a local provider can never be pointed at a cloud adapter
 * (and the OAuth exchange never runs for a refused target).
 */
async function checkDerivedHost(kind: AiProviderKind, p: AiProviderCfg, purpose: "chat" | "embeddings" | "discovery"): Promise<string | null> {
  const style = aiProviderStyleOf(p);
  if (style === "vertex" && !(purpose === "embeddings" && (p.embeddings_endpoint_url ?? "").trim())) {
    const target = vertexTarget(p);
    if (target) return checkAiEndpoint(kind, target.base);
  }
  if (style === "bedrock" && purpose === "discovery") {
    const region = bedrockRegion(p);
    if (region) return checkAiEndpoint(kind, `https://bedrock.${region}.amazonaws.com`);
  }
  return null;
}

/** The endpoint rule. Returns an error text, or null when the endpoint may be called for this
 * provider kind. One door: the same one-resolution pinning rule the connection itself enforces
 * (resolvePinnedUrl), so the save-time/call-time check can never drift from the connect-time
 * rule, and its DNS wait is bounded instead of hanging past the provider timeout. The check
 * alone never authorises a connection — requestPinned re-resolves and pins per attempt. */
export async function checkAiEndpoint(kind: AiProviderKind, endpointUrl: string): Promise<string | null> {
  const resolved = await resolvePinnedUrl(endpointUrl, pinnedRule(kind));
  return "error" in resolved ? resolved.error : null;
}

/** Applies the admin's redaction list (literal substrings) to outgoing text. */
export function redactText(text: string, redact: string[]): string {
  let out = text;
  for (const r of redact ?? []) if (r) out = out.split(r).join("…");
  return out;
}

export interface AiReply { text: string; requestBytes: number; responseBytes: number; attempts: number; dedupeKey: string }

/** Dedupe for one logical provider call (item 21): a fresh idempotency key per call, minted once
 * before the bounded-retry loop and carried unchanged by every attempt, so a provider that honours
 * Idempotency-Key can collapse a retried delivery into the first one instead of billing a second
 * generation. Styles whose wire contract is signed (Bedrock SigV4) or Google-native (Vertex/Gemini)
 * do not carry it: an unsigned extra header could break signature verification, and their retry
 * safety already rests on the emitted-token guard. The key is not a secret; the service stamps it
 * into the ai_calls delivery trace so a delivery can be matched to the provider's own log. */
const DEDUPE_STYLES: ReadonlySet<AiProviderStyle> = new Set(["openai_compatible", "openrouter", "anthropic", "azure_openai"]);
export function dedupeHeaders(style: AiProviderStyle, dedupeKey: string): Record<string, string> {
  return DEDUPE_STYLES.has(style) ? { "idempotency-key": dedupeKey } : {};
}

/** The wire style of a provider (12411): the admin's explicit style wins, else the endpoint host
 * decides — Anthropic, Azure OpenAI, OpenRouter, native Gemini, AWS Bedrock and Google Vertex each
 * speak their own shape; every other server (a local Ollama/vLLM/LM Studio box, OpenAI, Groq, Mistral,
 * DeepSeek, Together, Gemini's compatible endpoint, any paid compatible provider) speaks the
 * chat-completions shape. The admin only enters endpoint, model names, the plain adapter settings
 * (region/project) and the sealed key. */
export function aiProviderStyle(endpointUrl: string): AiProviderStyle {
  return aiProviderStyleOf({ endpoint_url: endpointUrl });
}

/** The exact request for one call, per wire style. Pure, so every provider shape is unit-tested
 * without a network; a Vertex service-account key is exchanged first inside callModel. */
export function aiRequestShape(p: AiProviderCfg, model: string, apiKey: string | null, prompt: string, images: AiImage[] = [], temperature?: number): { style: AiProviderStyle; url: string; headers: Record<string, string>; body: string } {
  const r = chatRequest(p, model, apiKey, prompt, images, temperature);
  return { style: r.style, url: r.url, headers: r.headers, body: r.body };
}
/** One image for a vision call, carried as a data URL part (the provider-compatible shape; the local model server and the vision servers read it). */
export interface AiImage { mime: string; data_base64: string }
export interface AiCallOpts { onToken?: (token: string) => void; images?: AiImage[]; temperature?: number }

/** Reads one server-sent-events body (provider-compatible streaming): `data: {...}` lines, `data: [DONE]` ends. */
async function readStream(res: Readable, onToken: ((token: string) => void) | undefined, onActivity?: () => void): Promise<string> {
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  // Cap total streamed bytes, not only one line / the kept text, so a provider sending endless
  // small lines cannot burn CPU until its timeout.
  let totalBytes = 0;
  for await (const value of res) {
    onActivity?.();
    totalBytes += (value as Buffer).byteLength;
    if (totalBytes > MAX_STREAM_TOTAL_BYTES) throw new Error("bad stream");
    buf += dec.decode(value as Buffer, { stream: true });
    if (buf.length > MAX_STREAM_LINE_CHARS && buf.indexOf("\n") < 0) throw new Error("bad stream");
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") { buf = ""; break; }
      try {
        const piece = streamPiece(JSON.parse(data));
        if (piece) {
          text = (text + piece).slice(0, MAX_RESPONSE_CHARS);
          onToken?.(piece);
        }
      } catch {
        throw new Error("bad stream");
      }
    }
    if (buf === "" && text) {
      // [DONE] consumed; keep reading until the stream closes, harmless if it already ended
    }
  }
  return text;
}

export interface AiEmbedReply { vector: number[]; requestBytes: number; responseBytes: number; attempts: number; dedupeKey: string }

/**
 * One embeddings call against one provider (9735; 12411 shapes per style: compatible/OpenRouter
 * /embeddings, Azure api-key + deployment, native Gemini embedContent, Vertex predict, Bedrock invoke;
 * Anthropic has no embeddings API and needs the separate embeddings endpoint). The reply is one
 * vector; no streaming. Throws Error with a short code on any failure.
 */
export async function callEmbeddings(kind: AiProviderKind, p: AiProviderCfg, model: string, apiKey: string | null, input: string, embeddingsKey: string | null = null): Promise<AiEmbedReply> {
  const bad = await checkAiEndpoint(kind, p.endpoint_url) ?? await checkDerivedHost(kind, p, "embeddings");
  if (bad) throw new Error(`endpoint: ${bad}`);
  if (p.embeddings_endpoint_url) {
    const badEmb = await checkAiEndpoint(kind, p.embeddings_endpoint_url);
    if (badEmb) throw new Error(`embeddings endpoint: ${badEmb}`);
  }
  const shape = await resolveEmbeddingsRequest(p, model, apiKey, input, p.timeout_ms, pinnedOAuthFetch as typeof fetch, new Date(), embeddingsKey);
  const dedupeKey = randomUUID();
  const headers = { ...shape.headers, ...dedupeHeaders(shape.style, dedupeKey) };
  const started = Date.now();
  let responded = false;
  try {
    const { value, attempts } = await withAiRetry(p.timeout_ms, async (_attempt, remainingMs) => {
      const stream = await requestPinned(kind, shape.method, shape.url, headers, shape.body, remainingMs);
      try {
        const text = await readPinnedText(stream, () => { responded = true; });
        const vector = embeddingsVector(shape.style, model, JSON.parse(text));
        if (!vector) throw new Error("empty reply");
        return { vector, responseBytes: Buffer.byteLength(text) };
      } finally {
        stream.destroy();
      }
    }, { emitted: () => responded });
    return { vector: value.vector, requestBytes: Buffer.byteLength(shape.body), responseBytes: value.responseBytes, attempts, dedupeKey };
  } catch (e) {
    if (e && typeof e === "object") (e as { dedupeKey?: string }).dedupeKey = dedupeKey;
    if (Date.now() - started >= p.timeout_ms && !(e instanceof AiHttpError)) throw new Error("timeout", { cause: e });
    throw e;
  }
}

/**
 * Model discovery (12411): asks the configured provider for its model list when it offers one
 * (compatible/OpenRouter/Anthropic/Azure/Gemini/Bedrock/Vertex all do), under the same endpoint rule
 * as a call. The service additionally holds the external lock, so nothing leaves the network while
 * external_allowed is off. Returns the names only; saving them stays the admin's explicit config save.
 */
export async function discoverProviderModels(kind: AiProviderKind, p: AiProviderCfg, apiKey: string | null): Promise<{
  style: AiProviderStyle; models: string[]; catalogue: AiDiscoveredModel[]; conflicts: AiDiscoveryConflict[];
  pages: number; truncated: boolean; attempts: number;
}> {
  if (!discoverySupported(p)) throw new Error("endpoint: not configured");
  const bad = await checkAiEndpoint(kind, p.endpoint_url) ?? await checkDerivedHost(kind, p, "discovery");
  if (bad) throw new Error(`endpoint: ${bad}`);
  // Native pagination to the last page (Anthropic after_id, Gemini/Vertex
  // pageToken, Azure/compatible same-origin nextLink; Bedrock unpaginated),
  // bounded: 20 pages / 500 models inside the provider timeout budget. A
  // repeated cursor is a provider loop and fails closed; hitting a bound is
  // reported as truncated, never silently presented as the whole catalogue.
  const deadline = Date.now() + Math.max(1, p.timeout_ms);
  const merged: { models: AiDiscoveredModel[]; conflicts: AiDiscoveryConflict[] } = { models: [], conflicts: [] };
  const seenCursors = new Set<string>();
  let cursor: string | undefined;
  let style: AiProviderStyle = aiProviderStyleOf(p);
  let pages = 0; let attempts = 0; let truncated = false;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new Error("timeout");
    const shape = await resolveDiscoveryRequest(p, apiKey, remaining, pinnedOAuthFetch as typeof fetch, new Date(), cursor);
    style = shape.style;
    const page = await withAiRetry(remaining, async (_attempt, remainingMs) => {
      const stream = await requestPinned(kind, shape.method, shape.url, shape.headers, undefined, remainingMs);
      try {
        return JSON.parse(await readPinnedText(stream, undefined, 4 * 1024 * 1024)) as unknown;
      } finally {
        stream.destroy();
      }
    });
    attempts += page.attempts; pages += 1;
    mergeDiscoveryPage(merged, discoveryCatalogue(style, page.value, p.discovery_field_map));
    const next = discoveryNextCursor(style, page.value);
    if (!next) break;
    if (seenCursors.has(next)) throw new Error("discovery: pagination cursor repeated");
    seenCursors.add(next);
    if (pages >= 20 || merged.models.length >= 500) { truncated = true; break; }
    cursor = next;
  }
  if (merged.models.length === 0) throw new Error("empty reply");
  return { style, models: merged.models.map((m) => m.id), catalogue: merged.models,
    conflicts: merged.conflicts, pages, truncated, attempts };
}

/**
 * One chat completion against one provider, streamed (stream: true, the provider-compatible de facto standard; every
 * the local model server/the local model server/the local model server server speaks it): the tokens are accumulated and the full text returned; onToken, when given,
 * sees each piece as it arrives (the feature endpoints use it to show progress). Throws Error with a short code on any
 * failure.
 */
export async function callModel(kind: AiProviderKind, p: AiProviderCfg, model: string, apiKey: string | null, prompt: string, opts: AiCallOpts = {}): Promise<AiReply> {
  const bad = await checkAiEndpoint(kind, p.endpoint_url) ?? await checkDerivedHost(kind, p, "chat");
  if (bad) throw new Error(`endpoint: ${bad}`);
  const shape = await resolveChatRequest(p, model, apiKey, prompt, opts.images ?? [], opts.temperature, p.timeout_ms, pinnedOAuthFetch as typeof fetch);
  const dedupeKey = randomUUID();
  const headers = { ...shape.headers, ...dedupeHeaders(shape.style, dedupeKey) };
  const body = shape.body;
  // Generation-started guard for the retry policy: set on the first response byte or token,
  // whether or not the caller listens for tokens — most service calls pass no onToken, and a
  // retry after a partial stream would bill a second generation for the same prompt.
  let emitted = false;
  const markEmitted = () => { emitted = true; };
  const onToken = (tok: string) => { emitted = true; opts.onToken?.(tok); };
  const started = Date.now();
  try {
    const { value: text, attempts } = await withAiRetry(p.timeout_ms, async (_attempt, remainingMs) => {
      const stream = await requestPinned(kind, "POST", shape.url, headers, body, remainingMs);
      try {
        const text = (shape.stream
          ? await readStream(stream, onToken, markEmitted)
          : chatReplyText(shape.style, JSON.parse(await readPinnedText(stream, markEmitted)))).slice(0, MAX_RESPONSE_CHARS);
        if (!text) throw new Error("empty reply");
        return text;
      } finally {
        stream.destroy();
      }
    }, { emitted: () => emitted });
    return { text, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text), attempts, dedupeKey };
  } catch (e) {
    if (e && typeof e === "object") (e as { dedupeKey?: string }).dedupeKey = dedupeKey;
    if (Date.now() - started >= p.timeout_ms && !(e instanceof AiHttpError)) throw new Error("timeout", { cause: e });
    throw e;
  }
}

/** Package 43: one Whisper transcription/translation call (pinned, retry, dedupe). */
export async function callTranscribe(kind: AiProviderKind, p: AiProviderCfg, model: string,
  apiKey: string | null, input: { bytes: Buffer; fileName: string; contentType: string; language?: string; translate?: boolean },
): Promise<{ text: string; language: string | null; attempts: number; dedupeKey: string }> {
  const bad = await checkAiEndpoint(kind, p.endpoint_url) ?? await checkDerivedHost(kind, p, "chat");
  if (bad) throw new Error(`endpoint: ${bad}`);
  const style = aiProviderStyleOf(p);
  if (style === "anthropic" || style === "bedrock")
    throw new Error(`speech unsupported for ${style}: configure a speech-capable provider (compatible, Azure, Gemini or Vertex)`);
  const dedupeKey = randomUUID();
  let url: string; let headers: Record<string, string>; let body: string | Buffer; let native = false;
  if (style === "gemini" || style === "vertex") {
    native = true;
    const token = style === "vertex" ? await vertexAccessToken(apiKey, p.timeout_ms, pinnedOAuthFetch as typeof fetch) : apiKey;
    const base = style === "vertex"
      ? `${vertexTarget(p)?.base ?? ""}/publishers/google/models`
      : `${p.endpoint_url.trim().replace(/\/+$/, "")}/models`;
    if (style === "vertex" && !vertexTarget(p)) throw new Error("vertex: set the Google Cloud project in the provider settings");
    url = `${base}/${encodeURIComponent(model)}:generateContent`;
    headers = { "content-type": "application/json",
      ...(style === "vertex" ? { authorization: `Bearer ${token}` } : token ? { "x-goog-api-key": token } : {}) };
    body = JSON.stringify(geminiTranscribeBody(input));
  } else {
    const form = transcriptionForm({ model, language: input.language, fileName: input.fileName, contentType: input.contentType, bytes: input.bytes });
    url = speechEndpoint(p.endpoint_url, input.translate ? "translations" : "transcriptions")
      + (style === "azure_openai" ? "?api-version=2024-10-21" : "");
    headers = { "content-type": form.contentType, ...dedupeHeaders(style, dedupeKey),
      ...(apiKey ? (style === "azure_openai" ? { "api-key": apiKey } : { authorization: `Bearer ${apiKey}` }) : {}) };
    body = form.body;
  }
  const { value, attempts } = await withAiRetry(p.timeout_ms, async (_a, remainingMs) => {
    const stream = await requestPinned(kind, "POST", url, headers, body, remainingMs);
    try {
      const text = await readPinnedText(stream, undefined, 4 * 1024 * 1024);
      const parsed = native
        ? (() => { const t = chatReplyText(style, JSON.parse(text)).trim(); return t ? { text: t.slice(0, 100000), language: null } : null; })()
        : parseTranscription(text);
      if (!parsed) throw new Error("empty reply");
      return parsed;
    } finally { stream.destroy(); }
  });
  return { ...value, attempts, dedupeKey };
}

/** Package 43: one TTS call; returns the audio bytes (mp3), capped at 16 MB. */
export async function callSpeech(kind: AiProviderKind, p: AiProviderCfg, model: string,
  apiKey: string | null, input: { text: string; voice?: string },
): Promise<{ audio: Buffer; contentType: string; attempts: number; dedupeKey: string }> {
  const bad = await checkAiEndpoint(kind, p.endpoint_url) ?? await checkDerivedHost(kind, p, "chat");
  if (bad) throw new Error(`endpoint: ${bad}`);
  const style = aiProviderStyleOf(p);
  if (style === "anthropic" || style === "bedrock")
    throw new Error(`speech unsupported for ${style}: configure a speech-capable provider (compatible, Azure, Gemini or Vertex)`);
  const dedupeKey = randomUUID();
  let url: string; let headers: Record<string, string>; let body: string; let native = false;
  if (style === "gemini" || style === "vertex") {
    native = true;
    const token = style === "vertex" ? await vertexAccessToken(apiKey, p.timeout_ms, pinnedOAuthFetch as typeof fetch) : apiKey;
    const base = style === "vertex"
      ? `${vertexTarget(p)?.base ?? ""}/publishers/google/models`
      : `${p.endpoint_url.trim().replace(/\/+$/, "")}/models`;
    if (style === "vertex" && !vertexTarget(p)) throw new Error("vertex: set the Google Cloud project in the provider settings");
    url = `${base}/${encodeURIComponent(model)}:generateContent`;
    headers = { "content-type": "application/json",
      ...(style === "vertex" ? { authorization: `Bearer ${token}` } : token ? { "x-goog-api-key": token } : {}) };
    body = JSON.stringify(geminiSpeechBody({ text: input.text, voice: input.voice || p.tts_voice }));
  } else {
    url = speechEndpoint(p.endpoint_url, "speech") + (style === "azure_openai" ? "?api-version=2024-10-21" : "");
    headers = { "content-type": "application/json", ...dedupeHeaders(style, dedupeKey),
      ...(apiKey ? (style === "azure_openai" ? { "api-key": apiKey } : { authorization: `Bearer ${apiKey}` }) : {}) };
    body = JSON.stringify(ttsBody({ model, voice: input.voice || p.tts_voice || "alloy", text: input.text }));
  }
  const { value, attempts } = await withAiRetry(p.timeout_ms, async (_a, remainingMs) => {
    const stream = await requestPinned(kind, "POST", url, headers, body, remainingMs);
    try {
      const chunks: Buffer[] = []; let total = 0;
      for await (const chunk of stream) {
        total += (chunk as Buffer).byteLength;
        if (total > 16 * 1024 * 1024) throw new Error("reply too large");
        chunks.push(chunk as Buffer);
      }
      const raw = Buffer.concat(chunks);
      if (!raw.length) throw new Error("empty reply");
      if (native) {
        const parsed = parseGeminiAudio(raw.toString("utf8"));
        if (!parsed) throw new Error("empty reply");
        return parsed;
      }
      return { audio: raw, contentType: "audio/mpeg" };
    } finally { stream.destroy(); }
  });
  return { audio: value.audio, contentType: value.contentType, attempts, dedupeKey };
}
