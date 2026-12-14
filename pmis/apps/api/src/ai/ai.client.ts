import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedAddress } from "../integrations/outbound.service";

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
export interface AiProviderCfg { endpoint_url: string; models: string[]; default_model: string; timeout_ms: number; embeddings_model?: string }
export interface AiConfig {
  access: "off" | "read" | "read_write";
  provider: AiProviderKind;
  providers: Record<AiProviderKind, AiProviderCfg>;
  external_allowed: boolean; fallback: boolean;
  features: Record<string, boolean>; per_user_daily: number; global_daily: number; keep_text: boolean; redact: string[];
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
/** One image for a vision call, carried as a data URL part (the provider-compatible shape; the local model server and the vision servers read it). */
export interface AiImage { mime: string; data_base64: string }
export interface AiCallOpts { onToken?: (token: string) => void; images?: AiImage[] }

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
        const j = JSON.parse(data) as { choices?: { delta?: { content?: unknown }; message?: { content?: unknown } }[] };
        const piece = String(j.choices?.[0]?.delta?.content ?? j.choices?.[0]?.message?.content ?? "");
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
 * One embeddings call against one provider (provider-compatible /embeddings, the same de facto standard as chat). The
 * reply is one vector; no streaming. Throws Error with a short code on any failure.
 */
export async function callEmbeddings(kind: AiProviderKind, p: AiProviderCfg, model: string, apiKey: string | null, input: string): Promise<AiEmbedReply> {
  const bad = await checkAiEndpoint(kind, p.endpoint_url);
  if (bad) throw new Error(`endpoint: ${bad}`);
  const body = JSON.stringify({ model, input });
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await fetch(`${p.endpoint_url.replace(/\/$/, "")}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body, signal: ac.signal,
    });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const text = await res.text();
    const parsed = JSON.parse(text) as { data?: { embedding?: number[] }[] };
    const vector = parsed.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length === 0 || !vector.every((x) => typeof x === "number")) throw new Error("empty reply");
    return { vector, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) };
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
  const content: unknown = opts.images?.length
    ? [{ type: "text", text: prompt }, ...opts.images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.data_base64}` } }))]
    : prompt;
  const body = JSON.stringify({ model, messages: [{ role: "user", content }], stream: true });
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await fetch(`${p.endpoint_url.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body, signal: ac.signal,
    });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const text = (await readStream(res, opts.onToken)).slice(0, MAX_RESPONSE_CHARS);
    if (!text) throw new Error("empty reply");
    return { text, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) };
  } finally {
    clearTimeout(t);
  }
}
