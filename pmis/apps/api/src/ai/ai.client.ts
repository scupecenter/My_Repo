import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedAddress } from "../integrations/outbound.service";
import {
  aiProviderStyleOf, chatReplyText, chatRequest, discoveryModels, discoverySupported,
  embeddingsVector, resolveChatRequest, resolveDiscoveryRequest, resolveEmbeddingsRequest,
  streamPiece, type AiProviderStyle,
} from "./ai-providers";
export { AI_PROVIDER_PRESETS, AI_PROVIDER_STYLES, type AiProviderStyle } from "./ai-providers";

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
  /** 12310 provider adapters: explicit wire style (empty = detect from host), Bedrock region + access
   * key id, Vertex project + location, and a separate embeddings endpoint (e.g. Voyage for Anthropic).
   * Secrets never live here: they stay in the encrypted write-only key slot. */
  style?: string; region?: string; access_key_id?: string;
  vertex_project?: string; vertex_location?: string; embeddings_endpoint_url?: string;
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

/** The wire style of a provider (12310): the admin's explicit style wins, else the endpoint host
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
async function readStream(res: Response, onToken: ((token: string) => void) | undefined): Promise<string> {
  if (!res.body) throw new Error("empty reply");
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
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
 * One embeddings call against one provider (9735; 12310 shapes per style: compatible/OpenRouter
 * /embeddings, Azure api-key + deployment, native Gemini embedContent, Vertex predict, Bedrock invoke;
 * Anthropic has no embeddings API and needs the separate embeddings endpoint). The reply is one
 * vector; no streaming. Throws Error with a short code on any failure.
 */
export async function callEmbeddings(kind: AiProviderKind, p: AiProviderCfg, model: string, apiKey: string | null, input: string): Promise<AiEmbedReply> {
  const bad = await checkAiEndpoint(kind, p.endpoint_url);
  if (bad) throw new Error(`endpoint: ${bad}`);
  if (p.embeddings_endpoint_url) {
    const badEmb = await checkAiEndpoint(kind, p.embeddings_endpoint_url);
    if (badEmb) throw new Error(`embeddings endpoint: ${badEmb}`);
  }
  const shape = await resolveEmbeddingsRequest(p, model, apiKey, input, p.timeout_ms);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await fetch(shape.url, { method: shape.method, headers: shape.headers, body: shape.body, signal: ac.signal });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const text = await res.text();
    const vector = embeddingsVector(shape.style, model, JSON.parse(text));
    if (!vector) throw new Error("empty reply");
    return { vector, requestBytes: Buffer.byteLength(shape.body), responseBytes: Buffer.byteLength(text) };
  } finally {
    clearTimeout(t);
  }
}

/**
 * Model discovery (12310): asks the configured provider for its model list when it offers one
 * (compatible/OpenRouter/Anthropic/Azure/Gemini/Bedrock/Vertex all do), under the same endpoint rule
 * as a call. The service additionally holds the external lock, so nothing leaves the network while
 * external_allowed is off. Returns the names only; saving them stays the admin's explicit config save.
 */
export async function discoverProviderModels(kind: AiProviderKind, p: AiProviderCfg, apiKey: string | null): Promise<{ style: AiProviderStyle; models: string[] }> {
  if (!discoverySupported(p)) throw new Error("endpoint: not configured");
  const bad = await checkAiEndpoint(kind, p.endpoint_url);
  if (bad) throw new Error(`endpoint: ${bad}`);
  const shape = await resolveDiscoveryRequest(p, apiKey, p.timeout_ms);
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await fetch(shape.url, { method: shape.method, headers: shape.headers, signal: ac.signal });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const models = discoveryModels(shape.style, JSON.parse(await res.text()));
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
  const bad = await checkAiEndpoint(kind, p.endpoint_url);
  if (bad) throw new Error(`endpoint: ${bad}`);
  const shape = await resolveChatRequest(p, model, apiKey, prompt, opts.images ?? [], opts.temperature, p.timeout_ms);
  const body = shape.body;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await fetch(shape.url, {
      method: "POST",
      headers: shape.headers,
      body, signal: ac.signal,
    });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const text = (shape.stream
      ? await readStream(res, opts.onToken)
      : chatReplyText(shape.style, JSON.parse(await res.text()))).slice(0, MAX_RESPONSE_CHARS);
    if (!text) throw new Error("empty reply");
    return { text, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) };
  } finally {
    clearTimeout(t);
  }
}
