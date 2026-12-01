import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { isBlockedAddress } from "../integrations/outbound.service";

/**
 * AI foundation (migration 1661, contract 0.15.1661): the one HTTPS client that talks to the configured model endpoint
 * (OpenAI-compatible chat completions; a local Ollama/vLLM/llama.cpp server or an external provider speak the same API).
 * No SDK, no new dependency. The endpoint rule (checked again at every call): mode "external" needs https and a public
 * address; mode "local" needs every address of the host to be loopback or private (the outbound webhook guard is
 * stricter and not reused, so an on-prem server is possible). The browser never talks to the model.
 */

const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_CHARS = 200_000;

export interface AiConfig {
  enabled: boolean; mode: "local" | "external"; endpoint_url: string; model: string;
  features: Record<string, boolean>; per_user_daily: number; global_daily: number; keep_text: boolean; redact: string[];
}

/** The endpoint rule. Returns an error text, or null when the endpoint may be called in this mode. */
export async function checkAiEndpoint(cfg: Pick<AiConfig, "mode" | "endpoint_url">): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(cfg.endpoint_url);
  } catch {
    return "not a URL";
  }
  if (u.username || u.password) return "no credentials in the URL";
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (cfg.mode === "external") {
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

/** One chat completion against the configured endpoint. Throws Error with a short code on any failure. */
export async function callModel(cfg: AiConfig, apiKey: string | null, prompt: string): Promise<AiReply> {
  const bad = await checkAiEndpoint(cfg);
  if (bad) throw new Error(`endpoint: ${bad}`);
  const body = JSON.stringify({ model: cfg.model, messages: [{ role: "user", content: prompt }], stream: false });
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${cfg.endpoint_url.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
      body, signal: ac.signal,
    });
    if (!res.ok) throw new Error(`http ${res.status}`);
    const json = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const text = String(json.choices?.[0]?.message?.content ?? "").slice(0, MAX_RESPONSE_CHARS);
    if (!text) throw new Error("empty reply");
    return { text, requestBytes: Buffer.byteLength(body), responseBytes: Buffer.byteLength(text) };
  } finally {
    clearTimeout(t);
  }
}
