import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import {
  isBlockedAddress,
  pinnedLookup,
  type PinnedAddress,
} from "../integrations/pinned-https";
import { egressPost } from "../integrations/egress";
import { isBlockedAddress } from "../integrations/outbound.service";
import { limit } from "../common/ops-limits";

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
/** Hard read cap for one provider reply (SSE framing included); a larger body is refused, never buffered whole. */
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

/** ARCH46-24: one provider answer on the wire, bounded by the ai.max_response_kb setting (Settings > Security > Limits). */
export function aiResponseCapBytes(): number {
  return Math.max(1, limit("ai.max_response_kb")) * 1024;
}

/** A whole provider body read by streaming under the cap; past it the read is cancelled and refused. */
export async function readCappedText(res: Response): Promise<string> {
  if (!res.body) throw new Error("empty reply");
  const cap = aiResponseCapBytes();
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let total = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch((err: unknown) => { console.warn('[p1] swallowed error in ai.client.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      throw new Error(`response too large (over ${Math.round(cap / 1024)} KB)`);
    }
    text += dec.decode(value, { stream: true });
  }
  return text + dec.decode();
}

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

/** The wire style of an endpoint, from its host: Anthropic and Azure OpenAI speak their own shapes; every other
 * server (a local Ollama/vLLM/LM Studio box, OpenAI, Gemini's compatible endpoint, any paid compatible provider)
 * speaks the chat-completions shape. The admin only enters endpoint, model names and the sealed key. */
export type AiProviderStyle = "openai_compatible" | "anthropic" | "azure_openai";
export function aiProviderStyle(endpointUrl: string): AiProviderStyle {
  let host: string;
  try { host = new URL(endpointUrl).hostname.toLowerCase(); } catch { return "openai_compatible"; }
  if (host === "api.anthropic.com") return "anthropic";
  if (host.endsWith(".openai.azure.com")) return "azure_openai";
  return "openai_compatible";
}

/** The exact request for one call, per wire style. Pure, so the paid/local shapes are unit-tested without a network. */
export function aiRequestShape(p: AiProviderCfg, model: string, apiKey: string | null, prompt: string, images: AiImage[] = [], temperature?: number): { style: AiProviderStyle; url: string; headers: Record<string, string>; body: string } {
  const style = aiProviderStyle(p.endpoint_url);
  const base = p.endpoint_url.replace(/\/$/, "");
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
/** One image for a vision call, carried as a data URL part (the provider-compatible shape; the local model server and the vision servers read it). */
export interface AiImage { mime: string; data_base64: string }
export interface AiCallOpts { onToken?: (token: string) => void; images?: AiImage[]; temperature?: number }

/** Parses one server-sent-events body already read under the byte cap. */
function parseStreamText(body: string, onToken: ((token: string) => void) | undefined): string {
/** Reads one server-sent-events body (provider-compatible streaming): `data: {...}` lines, `data: [DONE]` ends.
 * ARCH46-24: the wire bytes are capped by ai.max_response_kb, so a provider that never sends a newline or never
 * stops sending tokens is cancelled and refused instead of filling memory; tokens past the text cap are not forwarded. */
export async function readAiStream(res: Response, onToken: ((token: string) => void) | undefined): Promise<string> {
  if (!res.body) throw new Error("empty reply");
  const cap = aiResponseCapBytes();
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let text = "";
  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") break;
    try {
      const j = JSON.parse(data) as { choices?: { delta?: { content?: unknown }; message?: { content?: unknown } }[]; delta?: { type?: string; text?: unknown }; content_block?: { text?: unknown } };
      const piece = String(j.choices?.[0]?.delta?.content ?? j.choices?.[0]?.message?.content ?? (j.delta?.type === "text_delta" ? j.delta.text : undefined) ?? j.content_block?.text ?? "");
      if (piece) {
        text = (text + piece).slice(0, MAX_RESPONSE_CHARS);
        onToken?.(piece);
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch((err: unknown) => { console.warn('[p1] swallowed error in ai.client.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      throw new Error(`response too large (over ${Math.round(cap / 1024)} KB)`);
    }
    buf += dec.decode(value, { stream: true });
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
        if (piece && text.length < MAX_RESPONSE_CHARS) {
          const kept = piece.slice(0, MAX_RESPONSE_CHARS - text.length);
          text += kept;
          if (kept) onToken?.(kept);
        }
      } catch {
        throw new Error("bad stream");
      }
    } catch {
      throw new Error("bad stream");
    }
  }
  return text;
}

/**
 * One provider POST with no bare fetch and no redirect following.
 * External: resolved once and connected only to the validated public
 * addresses through pinned-https (DNS rebinding cannot steer the socket).
 * Local: resolved once, every address must be loopback/private, and the
 * socket connects through the same pinned lookup. The reply body is read
 * under MAX_RESPONSE_BYTES in both cases; a 3xx is an error, never followed.
 */
async function pinnedProviderPost(
  kind: AiProviderKind,
  url: string,
  headers: Record<string, string>,
  body: string,
  timeoutMs: number,
): Promise<{ status: number; text: string }> {
  if (!(timeoutMs > 0) || timeoutMs > 600_000) throw new Error('endpoint: timeout_ms 1..600000');
  const timeout = timeoutMs;
  if (kind === "external") {
    const r = await egressPost(url, headers, body, { timeoutMs: timeout, maxResponseBytes: MAX_RESPONSE_BYTES });
    return { status: r.status, text: r.body.toString("utf8") };
  }
  let u: URL;
  try { u = new URL(url); } catch { throw new Error("endpoint: not a URL"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("endpoint: http or https only");
  if (u.username || u.password) throw new Error("endpoint: no credentials in the URL");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  let addresses: PinnedAddress[];
  const literal = isIP(host);
  if (literal === 4 || literal === 6) {
    if (!isBlockedAddress(host)) throw new Error("endpoint: not a private address");
    addresses = [{ address: host, family: literal }];
  } else {
    let all: { address: string; family: number }[];
    try { all = await lookup(host, { all: true, verbatim: true }); }
    catch { throw new Error("endpoint: host not found"); }
    if (all.length === 0 || all.some((a) => (a.family !== 4 && a.family !== 6) || !isBlockedAddress(a.address))) {
      throw new Error("endpoint: not a private address");
    }
    addresses = all.map((a) => ({ address: a.address, family: a.family as 4 | 6 }));
  }
  const doRequest = u.protocol === "https:" ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = doRequest(
      {
        protocol: u.protocol,
        hostname: host,
        port: u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80,
        path: `${u.pathname}${u.search}`,
        method: "POST",
        agent: false,
        servername: isIP(host) ? undefined : host,
        rejectUnauthorized: true,
        lookup: pinnedLookup(addresses) as never,
        signal: AbortSignal.timeout(timeout),
        headers: { ...headers, host: `${isIP(host) === 6 ? `[${host}]` : host}${u.port ? `:${u.port}` : ""}`, "content-length": String(Buffer.byteLength(body)) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > MAX_RESPONSE_BYTES) {
            res.destroy();
            req.destroy();
            reject(new Error("reply too large"));
            return;
          }
          chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks, total).toString("utf8") }));
      },
    );
    req.on("error", reject);
    req.end(body);
  });
}

export interface AiEmbedReply { vector: number[]; requestBytes: number; responseBytes: number }

/**
 * One embeddings call against one provider (9735, provider-compatible /embeddings, the same de facto standard as chat). The
 * reply is one vector; no streaming. Throws Error with a short code on any failure.
 */
export async function callEmbeddings(kind: AiProviderKind, p: AiProviderCfg, model: string, apiKey: string | null, input: string): Promise<AiEmbedReply> {
  const body = JSON.stringify({ model, input });
  const res = await pinnedProviderPost(
    kind,
    `${p.endpoint_url.replace(/\/$/, "")}/embeddings`,
    { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body,
    p.timeout_ms,
  );
  if (res.status < 200 || res.status >= 300) throw new Error(`http ${res.status}`);
  const parsed = JSON.parse(res.text) as { data?: { embedding?: number[] }[] };
  const vector = parsed.data?.[0]?.embedding;
  if (!Array.isArray(vector) || vector.length === 0 || !vector.every((x) => typeof x === "number")) throw new Error("empty reply");
  return { vector, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(res.text) };
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await fetch(`${p.endpoint_url.replace(/\/$/, "")}/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body, signal: ac.signal,
    });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const text = await readCappedText(res);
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
  const shape = aiRequestShape(p, model, apiKey, prompt, opts.images ?? [], opts.temperature);
  const body = shape.body;
  const res = await pinnedProviderPost(kind, shape.url, shape.headers, body, p.timeout_ms);
  if (res.status < 200 || res.status >= 300) throw new Error(`http ${res.status}`);
  const text = parseStreamText(res.text, opts.onToken).slice(0, MAX_RESPONSE_CHARS);
  if (!text) throw new Error("empty reply");
  return { text, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) };
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  try {
    const res = await fetch(shape.url, {
      method: "POST",
      headers: shape.headers,
      body, signal: ac.signal,
    });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const text = (await readAiStream(res, opts.onToken)).slice(0, MAX_RESPONSE_CHARS);
    if (!text) throw new Error("empty reply");
    return { text, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) };
  } finally {
    clearTimeout(t);
  }
}
