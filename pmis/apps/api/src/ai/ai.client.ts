import { lookup as dnsLookupCb, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { isBlockedAddress } from "../integrations/outbound.service";
import {
  aiProviderStyleOf, bedrockRegion, chatReplyText, chatRequest, discoveryModels, discoverySupported,
  embeddingsVector, resolveChatRequest, resolveDiscoveryRequest, resolveEmbeddingsRequest,
  streamPiece, vertexTarget, type AiProviderStyle,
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

export type AiProviderKind = "local" | "external";
export interface AiProviderCfg {
  endpoint_url: string; models: string[]; default_model: string; timeout_ms: number; embeddings_model?: string;
  /** 12411 provider adapters: explicit wire style (empty = detect from host), Bedrock region + access
   * key id, Vertex project + location, and a separate embeddings endpoint (e.g. Voyage for Anthropic).
   * Secrets never live here: they stay in the encrypted write-only key slot. */
  style?: string; region?: string; access_key_id?: string;
  vertex_project?: string; vertex_location?: string; embeddings_endpoint_url?: string; embeddings_key_fallback?: boolean;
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

/** The address rule of one provider kind: external only public, local only loopback/private. */
function addressAllowed(kind: AiProviderKind, address: string): boolean {
  return kind === "external" ? !isBlockedAddress(address) : isBlockedAddress(address);
}

/**
 * The DNS lookup the connection itself uses (Strix 2026-12-18, same guard as the AI security
 * carrier): the endpoint is checked before the call, but a name can answer differently a
 * moment later (DNS rebinding). The connection resolves the name itself, applies the same
 * address rule to every answer and connects only to a checked address. TLS still verifies
 * against the original host name.
 */
export function guardedLookup(kind: AiProviderKind) {
  return (hostname: string, options: { all?: boolean; family?: number }, cb: (err: Error | null, address?: string | LookupAddress[], family?: number) => void): void => {
    dnsLookupCb(hostname, { all: true, family: options?.family ?? 0 }, (err, all) => {
      if (err) return cb(err);
      if (all.length === 0 || all.some((a) => !addressAllowed(kind, a.address))) return cb(new Error("address not allowed"));
      if (options?.all) return cb(null, all);
      cb(null, all[0]!.address, all[0]!.family);
    });
  };
}

/**
 * One request to a checked provider endpoint over node:http(s) instead of fetch: it never
 * follows a redirect (the endpoint was checked, a redirect target was not, and the provider
 * key would travel with it — a 3xx is refused as an http error) and the connection resolves
 * through guardedLookup, pinning the checked address.
 */
async function requestChecked(kind: AiProviderKind, method: string, urlText: string,
  headers: Record<string, string>, body: string | undefined, signal: AbortSignal): Promise<http.IncomingMessage> {
  const url = new URL(urlText);
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const rq = (url.protocol === "https:" ? https : http).request(url, {
      method, agent: false, signal, lookup: guardedLookup(kind) as http.RequestOptions["lookup"],
      headers: body === undefined ? headers : { ...headers, "content-length": Buffer.byteLength(body) },
    }, resolve);
    rq.on("error", reject);
    // The body is the AI request the admin configured this provider to
    // receive (prompt/embeddings input, never a local file read): every
    // caller passed checkAiEndpoint/checkDerivedHost first, the connection
    // pins the checked address via guardedLookup, redirects are refused,
    // and the service holds the external lock. Sending it to that checked
    // endpoint is the product function, not file exfiltration.
    // codeql[js/file-access-to-http] false positive: checked admin-configured AI endpoint, intended request body (see above)
    rq.end(body);
  });
  if (!res.statusCode || res.statusCode < 200 || res.statusCode > 299) {
    const status = res.statusCode ?? 0;
    res.destroy();
    throw new Error(`http ${status}`);
  }
  return res;
}

async function readCheckedText(res: http.IncomingMessage): Promise<string> {
  let text = "";
  for await (const chunk of res) {
    text += chunk.toString("utf8");
    if (text.length > 1_000_000) throw new Error("bad stream");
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

/** The endpoint rule. Returns an error text, or null when the endpoint may be called for this provider kind. */
export async function checkAiEndpoint(kind: AiProviderKind, endpointUrl: string): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(endpointUrl);
  } catch {
    return "not a URL";
  }
  if (u.username || u.password) return "no credentials in the URL";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (kind === "external") {
    if (u.protocol !== "https:") return "https only";
    if (isIP(host)) return isBlockedAddress(host) ? "address not allowed" : null;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return "address not allowed";
    try {
      const all = await lookup(host, { all: true });
      if (all.length === 0 || all.some((a) => isBlockedAddress(a.address))) return "address not allowed";
    } catch {
      return "host not found";
    }
    return null;
  }
  // local: the model runs inside the network, so http is fine, but the host must resolve to loopback or private addresses only.
  if (u.protocol !== "http:" && u.protocol !== "https:") return "http or https only";
  if (isIP(host)) return isBlockedAddress(host) ? null : "not a private address";
  try {
    const all = await lookup(host, { all: true });
    if (all.length === 0 || all.some((a) => !isBlockedAddress(a.address))) return "not a private address";
  } catch {
    return "host not found";
  }
  return null;
}

/** Applies the admin's redaction list (literal substrings) to outgoing text. */
export function redactText(text: string, redact: string[]): string {
  let out = text;
  for (const r of redact ?? []) if (r) out = out.split(r).join("…");
  return out;
}

export interface AiReply { text: string; requestBytes: number; responseBytes: number }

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
async function readStream(res: http.IncomingMessage, onToken: ((token: string) => void) | undefined): Promise<string> {
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  for await (const value of res) {
    buf += dec.decode(value as Buffer, { stream: true });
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

export interface AiEmbedReply { vector: number[]; requestBytes: number; responseBytes: number }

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
  const shape = await resolveEmbeddingsRequest(p, model, apiKey, input, p.timeout_ms, fetch, new Date(), embeddingsKey);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await requestChecked(kind, shape.method, shape.url, shape.headers, shape.body, ac.signal);
    const text = await readCheckedText(res);
    const vector = embeddingsVector(shape.style, model, JSON.parse(text));
    if (!vector) throw new Error("empty reply");
    return { vector, requestBytes: Buffer.byteLength(shape.body), responseBytes: Buffer.byteLength(text) };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Model discovery (12411): asks the configured provider for its model list when it offers one
 * (compatible/OpenRouter/Anthropic/Azure/Gemini/Bedrock/Vertex all do), under the same endpoint rule
 * as a call. The service additionally holds the external lock, so nothing leaves the network while
 * external_allowed is off. Returns the names only; saving them stays the admin's explicit config save.
 */
export async function discoverProviderModels(kind: AiProviderKind, p: AiProviderCfg, apiKey: string | null): Promise<{ style: AiProviderStyle; models: string[] }> {
  if (!discoverySupported(p)) throw new Error("endpoint: not configured");
  const bad = await checkAiEndpoint(kind, p.endpoint_url) ?? await checkDerivedHost(kind, p, "discovery");
  if (bad) throw new Error(`endpoint: ${bad}`);
  const shape = await resolveDiscoveryRequest(p, apiKey, p.timeout_ms);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await requestChecked(kind, shape.method, shape.url, shape.headers, undefined, ac.signal);
    const models = discoveryModels(shape.style, JSON.parse(await readCheckedText(res)));
    if (models.length === 0) throw new Error("empty reply");
    return { style: shape.style, models };
  } finally {
    clearTimeout(t);
  }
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
  const shape = await resolveChatRequest(p, model, apiKey, prompt, opts.images ?? [], opts.temperature, p.timeout_ms);
  const body = shape.body;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await requestChecked(kind, "POST", shape.url, shape.headers, body, ac.signal);
    const text = (shape.stream
      ? await readStream(res, opts.onToken)
      : chatReplyText(shape.style, JSON.parse(await readCheckedText(res)))).slice(0, MAX_RESPONSE_CHARS);
    if (!text) throw new Error("empty reply");
    return { text, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) };
  } finally {
    clearTimeout(t);
  }
}
