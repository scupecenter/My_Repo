import { lookup as dnsLookupCb, type LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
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
export function providerModel(p: AiProviderCfg): string {
  return p.default_model || p.models[0] || "";
}

/** The address rule of one provider kind: an external provider may only reach public addresses, a local one only loopback or private ones. */
function addressAllowed(kind: AiProviderKind, address: string): boolean {
  return kind === "external" ? !isBlockedAddress(address) : isBlockedAddress(address);
}

/**
 * The DNS lookup the connection itself uses (9981, extracted from the stacked carrier): the endpoint is checked before
 * the call, but a name can answer differently a moment later (DNS rebinding / TOCTOU). The connection therefore resolves
 * the name itself, applies the same address rule to every answer and connects only to an address it has just checked, so
 * the check and the connection cannot disagree. TLS still verifies against the original host name.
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
 * One POST to a checked provider endpoint over node:http(s) instead of fetch: it never follows a redirect (the endpoint
 * was checked, a redirect target was not, and the key would travel with it — a 3xx is refused as an http error) and it
 * lets the connection resolve through guardedLookup above, pinning the checked address.
 */
async function postChecked(kind: AiProviderKind, urlText: string, headers: Record<string, string>, body: string, signal: AbortSignal): Promise<http.IncomingMessage> {
  // The endpoint rule is re-checked here, at the one place that opens the connection, so no caller can reach a
  // forbidden address by skipping the earlier check: protocol and URL credentials are refused outright, then the
  // full kind rule (https/public for external, private-only for local) runs again before any socket opens.
  let url: URL;
  try {
    url = new URL(urlText);
  } catch {
    throw new Error("not a URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("http or https only");
  if (url.username || url.password) throw new Error("no credentials in the URL");
  const endpointError = await checkAiEndpoint(kind, urlText);
  if (endpointError) throw new Error(endpointError);
  const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
    const rq = (url.protocol === "https:" ? https : http).request(url, {
      method: "POST", agent: false, signal, lookup: guardedLookup(kind) as http.RequestOptions["lookup"],
      headers: { ...headers, "content-length": Buffer.byteLength(body) },
    }, resolve);
    rq.on("error", reject);
    // The body is the AI request the admin configured this provider to
    // receive (prompt/embeddings input, never a local file read — this
    // module imports no fs): postChecked itself re-checked the endpoint
    // above (protocol, no URL credentials, the kind rule), the connection
    // pins the checked address via guardedLookup, redirects are refused
    // as http errors below, and the service holds the external lock.
    // Sending it to that checked endpoint is the product function, not
    // file exfiltration.
    // codeql[js/file-access-to-http] false positive: checked admin-configured AI endpoint, intended request body (see above)
    rq.end(body);
  });
  if (!res.statusCode || res.statusCode < 200 || res.statusCode > 299) {
    res.destroy();
    throw new Error(`http ${res.statusCode ?? 0}`);
  }
  return res;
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
    if (buf.length > MAX_STREAM_LINE_CHARS && buf.indexOf("\n") < 0) throw new Error("bad stream");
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
    if (buf === "" && text) {
      // [DONE] consumed; keep reading until the stream closes, harmless if it already ended
    }
  }
  return text;
}

export interface AiEmbedReply { vector: number[]; requestBytes: number; responseBytes: number }

/**
 * One embeddings call against one provider (9735, provider-compatible /embeddings, the same de facto standard as chat). The
 * reply is one vector; no streaming. Throws Error with a short code on any failure.
 */
export async function callEmbeddings(kind: AiProviderKind, p: AiProviderCfg, model: string, apiKey: string | null, input: string): Promise<AiEmbedReply> {
  const bad = await checkAiEndpoint(kind, p.endpoint_url);
  if (bad) throw new Error(`endpoint: ${bad}`);
  const body = JSON.stringify({ model, input });
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  let res: http.IncomingMessage | undefined;
  try {
    res = await postChecked(kind, `${p.endpoint_url.replace(/\/$/, "")}/embeddings`,
      { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) }, body, ac.signal);
    let text = "";
    for await (const chunk of res) {
      text += chunk.toString("utf8");
      if (text.length > MAX_STREAM_LINE_CHARS) throw new Error("bad stream");
    }
    const parsed = JSON.parse(text) as { data?: { embedding?: number[] }[] };
    const vector = parsed.data?.[0]?.embedding;
    if (!Array.isArray(vector) || vector.length === 0 || !vector.every((x) => typeof x === "number")) throw new Error("empty reply");
    return { vector, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) };
  } catch (e) {
    if (ac.signal.aborted) throw new Error("timeout", { cause: e });
    throw e;
  } finally {
    clearTimeout(t);
    res?.destroy();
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
  const shape = aiRequestShape(p, model, apiKey, prompt, opts.images ?? [], opts.temperature);
  const body = shape.body;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), p.timeout_ms);
  let res: http.IncomingMessage | undefined;
  try {
    res = await postChecked(kind, shape.url, shape.headers, body, ac.signal);
    const text = (await readStream(res, opts.onToken)).slice(0, MAX_RESPONSE_CHARS);
    if (!text) throw new Error("empty reply");
    return { text, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) };
  } catch (e) {
    if (ac.signal.aborted) throw new Error("timeout", { cause: e });
    throw e;
  } finally {
    clearTimeout(t);
    res?.destroy();
  }
}
