import { createHash, createHmac, createPrivateKey, sign } from "node:crypto";

/**
 * Provider adapters (12411): the wire shapes of every provider the admin can pick in Settings > AI,
 * beyond the original three. No SDK, no new dependency: each adapter is a pure request shape plus a
 * reply reader, so a fake provider in the tests proves the exact bytes without a network or a real key.
 *
 * Styles: openai_compatible (OpenAI, Groq, Mistral, DeepSeek, Together, a local Ollama/LM Studio/vLLM
 * box, Gemini's compatible endpoint), openrouter (compatible plus its attribution headers), anthropic
 * (native /messages), azure_openai (api-key + api-version, deployment in the path), gemini (native
 * generateContent), bedrock (AWS Bedrock Converse, SigV4-signed with the admin's IAM keys) and vertex
 * (Google Vertex AI generateContent, OAuth2 minted from the admin's service-account JSON).
 *
 * The secret never lives in the settings document: it stays in the one encrypted, write-only key slot
 * per provider kind. For Bedrock that slot holds the secret access key (or a JSON object with
 * secret_access_key and an optional session_token) and the non-secret access key id + region are plain
 * settings; for Vertex it holds the service-account JSON (or a ready OAuth access token) and the
 * project + location are plain settings. Activation, the external lock, the daily limits and the audit
 * are the existing AI doors: every adapter is reached only through callModel/callEmbeddings/discovery,
 * which the service gates exactly like the original providers.
 */

export type AiProviderStyle =
  | "openai_compatible" | "openrouter" | "anthropic" | "azure_openai" | "gemini" | "bedrock" | "vertex";
const AI_PROVIDER_STYLES: readonly AiProviderStyle[] = [
  "openai_compatible", "openrouter", "anthropic", "azure_openai", "gemini", "bedrock", "vertex",
];

/** The per-provider settings the adapters read (all optional; absent = the pre-12411 behaviour). */
export interface AiProviderAdapterCfg {
  endpoint_url: string;
  /** Explicit wire style chosen by the admin/preset; empty/absent = detect from the endpoint host. */
  style?: string;
  /** AWS region for Bedrock (else read from the bedrock-runtime.<region> host). */
  region?: string;
  /** AWS access key id for Bedrock (not a secret; the secret stays in the encrypted key slot). */
  access_key_id?: string;
  /** Google Cloud project for Vertex (else read from a /projects/<id>/ endpoint path). */
  vertex_project?: string;
  /** Vertex location, e.g. us-central1 (else read from the endpoint host/path). */
  vertex_location?: string;
  /** Separate embeddings endpoint (e.g. Voyage AI for an Anthropic chat provider, which has no
   * embeddings API of its own); empty = embeddings go to the chat endpoint in its own shape. */
  embeddings_endpoint_url?: string;
  /** Explicit fallback for a separate embeddings endpoint with no dedicated embeddings key: on
   * (the default) the provider key is sent only when the embeddings endpoint is the same origin as
   * the chat endpoint; off, no key is sent until a dedicated embeddings key is set. The provider
   * key never travels to another origin, and the dedicated embeddings key never travels anywhere
   * except the embeddings endpoint. */
  embeddings_key_fallback?: boolean;
  /** Admin custom field mapping for model discovery: target field -> dot path in the
   * provider's model object (e.g. {name: "display_name", context_tokens: "limits.context"}).
   * Identity is never remapped: an id path naming a different value is a reported
   * conflict and the native id wins. */
  discovery_field_map?: Record<string, string>;
}

/** Where an embeddings call's key comes from, for the settings state the admin reads:
 * dedicated (the independent embeddings slot), provider_fallback (the explicit same-origin
 * fallback to the provider key), provider (no separate endpoint: the provider's own shape and
 * key), or none (no key will be sent; set a dedicated embeddings key). */
export type AiEmbeddingsKeySource = "dedicated" | "provider_fallback" | "provider" | "none";

const sameOrigin = (a: string, b: string): boolean => {
  try { return new URL(a).origin === new URL(b).origin; } catch { return false; }
};

export function embeddingsKeySource(p: AiProviderAdapterCfg, hasProviderKey: boolean, hasEmbeddingsKey: boolean): AiEmbeddingsKeySource {
  const separate = trimBase((p.embeddings_endpoint_url ?? "").trim());
  if (separate) {
    if (hasEmbeddingsKey) return "dedicated";
    if (p.embeddings_key_fallback !== false && hasProviderKey && sameOrigin(separate, trimBase(p.endpoint_url))) return "provider_fallback";
    return "none";
  }
  if (aiProviderStyleOf(p) === "anthropic") return "none";
  return hasProviderKey ? "provider" : "none";
}

export interface AiImage { mime: string; data_base64: string }
export interface AiWireRequest {
  style: AiProviderStyle;
  method: "GET" | "POST";
  url: string;
  headers: Record<string, string>;
  body: string;
  /** True when the reply is a server-sent-events stream, false when it is one JSON document. */
  stream: boolean;
}

const trimBase = (u: string) => u.replace(/\/+$/, "");
const hostOf = (u: string): string => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };
const pathOf = (u: string): string => { try { return new URL(u).pathname; } catch { return ""; } };

/** The wire style of a provider: the admin's explicit choice wins, else the endpoint host decides.
 * Gemini's compatible endpoint (.../v1beta/openai) stays openai_compatible; its native base
 * (.../v1beta) is the gemini style, so the two presets differ only in the endpoint they fill. */
export function aiProviderStyleOf(p: AiProviderAdapterCfg): AiProviderStyle {
  if (p.style && (AI_PROVIDER_STYLES as readonly string[]).includes(p.style)) return p.style as AiProviderStyle;
  const host = hostOf(p.endpoint_url);
  if (host === "api.anthropic.com") return "anthropic";
  if (host.endsWith(".openai.azure.com")) return "azure_openai";
  if (host === "openrouter.ai" || host.endsWith(".openrouter.ai")) return "openrouter";
  if (host.startsWith("bedrock-runtime.") && host.endsWith(".amazonaws.com")) return "bedrock";
  if (host === "aiplatform.googleapis.com" || /^[a-z0-9-]+-aiplatform\.googleapis\.com$/.test(host)) return "vertex";
  if (host === "generativelanguage.googleapis.com" && !pathOf(p.endpoint_url).includes("/openai")) return "gemini";
  return "openai_compatible";
}

/** Ready-made connections for Settings > AI: picking one fills the endpoint and the wire style (and the
 * region/project placeholders the admin edits); model names come from discovery or by hand, and the
 * secret goes to the encrypted key slot. This is the one catalogue: AiService.state serves it
 * as provider_presets and the settings screen renders that, never a second copy. */
export interface AiProviderPreset {
  key: string; kind: "local" | "external"; style: AiProviderStyle; endpoint_url: string;
  region?: string; vertex_location?: string;
}
export const AI_PROVIDER_PRESETS: readonly AiProviderPreset[] = [
  { key: "ollama", kind: "local", style: "openai_compatible", endpoint_url: "http://localhost:11434/v1" },
  { key: "lmstudio", kind: "local", style: "openai_compatible", endpoint_url: "http://localhost:1234/v1" },
  { key: "vllm", kind: "local", style: "openai_compatible", endpoint_url: "http://localhost:8000/v1" },
  { key: "openai", kind: "external", style: "openai_compatible", endpoint_url: "https://api.openai.com/v1" },
  { key: "openrouter", kind: "external", style: "openrouter", endpoint_url: "https://openrouter.ai/api/v1" },
  { key: "groq", kind: "external", style: "openai_compatible", endpoint_url: "https://api.groq.com/openai/v1" },
  { key: "mistral", kind: "external", style: "openai_compatible", endpoint_url: "https://api.mistral.ai/v1" },
  { key: "deepseek", kind: "external", style: "openai_compatible", endpoint_url: "https://api.deepseek.com/v1" },
  { key: "together", kind: "external", style: "openai_compatible", endpoint_url: "https://api.together.xyz/v1" },
  { key: "anthropic", kind: "external", style: "anthropic", endpoint_url: "https://api.anthropic.com/v1" },
  { key: "azure", kind: "external", style: "azure_openai", endpoint_url: "https://RESOURCE.openai.azure.com/openai/deployments/DEPLOYMENT" },
  { key: "gemini", kind: "external", style: "gemini", endpoint_url: "https://generativelanguage.googleapis.com/v1beta" },
  { key: "gemini_compatible", kind: "external", style: "openai_compatible", endpoint_url: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { key: "bedrock", kind: "external", style: "bedrock", endpoint_url: "https://bedrock-runtime.us-east-1.amazonaws.com", region: "us-east-1" },
  { key: "vertex", kind: "external", style: "vertex", endpoint_url: "https://us-central1-aiplatform.googleapis.com", vertex_location: "us-central1" },
  { key: "custom_local", kind: "local", style: "openai_compatible", endpoint_url: "" },
  { key: "custom", kind: "external", style: "openai_compatible", endpoint_url: "" },
];

const AZURE_API_VERSION = "2024-10-21";
const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const hmac = (key: Buffer | string, s: string) => createHmac("sha256", key).update(s, "utf8").digest();

export interface AwsCredentials { accessKeyId: string; secretAccessKey: string; sessionToken?: string }

/** The Bedrock credentials: access key id from the plain settings (or the key JSON), the secret (and an
 * optional session token) from the encrypted key slot, which holds either the bare secret or a JSON
 * object {access_key_id?, secret_access_key, session_token?}. Null when either half is missing. */
export function bedrockCredentials(p: AiProviderAdapterCfg, apiKey: string | null): AwsCredentials | null {
  if (!apiKey) return null;
  let accessKeyId = (p.access_key_id ?? "").trim();
  let secretAccessKey = apiKey.trim();
  let sessionToken: string | undefined;
  if (secretAccessKey.startsWith("{")) {
    try {
      const j = JSON.parse(secretAccessKey) as Record<string, unknown>;
      accessKeyId = accessKeyId || String(j.access_key_id ?? j.accessKeyId ?? "");
      secretAccessKey = String(j.secret_access_key ?? j.secretAccessKey ?? "");
      sessionToken = typeof (j.session_token ?? j.sessionToken) === "string" ? String(j.session_token ?? j.sessionToken) : undefined;
    } catch { return null; }
  }
  if (!accessKeyId || !secretAccessKey) return null;
  return { accessKeyId, secretAccessKey, ...(sessionToken ? { sessionToken } : {}) };
}

export function bedrockRegion(p: AiProviderAdapterCfg): string {
  if (p.region?.trim()) return p.region.trim();
  const m = hostOf(p.endpoint_url).match(/^bedrock(?:-runtime)?\.([a-z0-9-]+)\.amazonaws\.com$/);
  return m?.[1] ?? "";
}

/** AWS Signature Version 4 signing (service bedrock), pure given the clock so the tests pin it exactly. */
export function signSigV4(req: { method: string; url: string; headers: Record<string, string>; body: string },
  creds: AwsCredentials, region: string, service: string, now: Date): Record<string, string> {
  const u = new URL(req.url);
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const headers: Record<string, string> = { ...req.headers, host: u.host, "x-amz-date": amzDate };
  if (creds.sessionToken) headers["x-amz-security-token"] = creds.sessionToken;
  const signedNames = Object.keys(headers).map((h) => h.toLowerCase()).sort();
  const canonicalHeaders = signedNames.map((h) => `${h}:${String(headers[h] ?? headers[Object.keys(headers).find((k) => k.toLowerCase() === h) ?? h]).trim()}\n`).join("");
  const canonicalUri = u.pathname.split("/").map((seg) => encodeURIComponent(decodeURIComponent(seg))).join("/") || "/";
  const canonicalQuery = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const canonicalRequest = [req.method, canonicalUri, canonicalQuery, canonicalHeaders, signedNames.join(";"), sha256Hex(req.body)].join("\n");
  const scope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256Hex(canonicalRequest)].join("\n");
  const kSigning = hmac(hmac(hmac(hmac(`AWS4${creds.secretAccessKey}`, dateStamp), region), service), "aws4_request");
  const signature = createHmac("sha256", kSigning).update(stringToSign, "utf8").digest("hex");
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${scope}, SignedHeaders=${signedNames.join(";")}, Signature=${signature}`;
  return headers;
}

export interface VertexTarget { project: string; location: string; base: string }
/** The Vertex project/location/base: plain settings win, else a /projects/<id>/locations/<loc> path or a
 * <location>-aiplatform host in the endpoint. Null when the project is unknown (the admin must set it). */
export function vertexTarget(p: AiProviderAdapterCfg): VertexTarget | null {
  const path = pathOf(p.endpoint_url);
  const project = (p.vertex_project ?? "").trim() || path.match(/\/projects\/([^/]+)/)?.[1] || "";
  const location = (p.vertex_location ?? "").trim()
    || path.match(/\/locations\/([^/]+)/)?.[1]
    || hostOf(p.endpoint_url).match(/^([a-z0-9-]+)-aiplatform\.googleapis\.com$/)?.[1]
    || "us-central1";
  if (!project) return null;
  // The location becomes part of the constructed host and the project part of the path: only the
  // GCP id alphabet may pass, so a path-derived value can never steer the bearer token elsewhere.
  if (!/^[a-z0-9-]+$/.test(project) || !/^[a-z0-9-]+$/.test(location)) return null;
  const base = `https://${location}-aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(location)}`;
  return { project, location, base };
}

interface ServiceAccount { client_email: string; private_key: string; token_uri?: string }
function parseServiceAccount(apiKey: string | null): ServiceAccount | null {
  if (!apiKey?.trim().startsWith("{")) return null;
  try {
    const j = JSON.parse(apiKey) as Record<string, unknown>;
    if (typeof j.client_email === "string" && typeof j.private_key === "string")
      return { client_email: j.client_email, private_key: j.private_key, token_uri: typeof j.token_uri === "string" ? j.token_uri : undefined };
  } catch { /* not JSON: a ready access token */ }
  return null;
}
const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");
/** The signed JWT a service account exchanges for a Vertex OAuth2 access token (RS256, cloud-platform scope). */
function vertexJwt(sa: ServiceAccount, now: Date): string {
  // Only a well-formed Google service-account address may become the issuer; it is
  // rebuilt from the validated parts, never copied raw from the sealed credential.
  const email = /^([a-z0-9._-]+)@([a-z0-9-]+(?:\.[a-z0-9-]+)*\.gserviceaccount\.com)$/.exec(sa.client_email);
  if (!email) throw new Error("vertex: service-account client_email is not a Google service account");
  const iat = Math.floor(now.getTime() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({
    iss: `${email[1]}@${email[2]}`, scope: "https://www.googleapis.com/auth/cloud-platform",
    // The audience is Google's token endpoint by construction, never the
    // credential's token_uri: the assertion is addressed only there, and
    // vertexAccessToken refuses any other token_uri before minting.
    aud: "https://oauth2.googleapis.com/token", iat, exp: iat + 3600,
  }));
  const signingInput = `${head}.${claims}`;
  // RS256 is mandated by Google's OAuth2 JWT-bearer exchange: RSA PKCS#1
  // v1.5 over SHA-256 of the signing input, signed with the service
  // account's private key. Nothing here hashes or stores a password; the
  // private key itself never enters the signed bytes.
  // codeql[js/insufficient-password-hash] false positive: RS256 JWT signing, not password hashing (see above)
  const signature = sign("RSA-SHA256", Buffer.from(signingInput, "utf8"), createPrivateKey(sa.private_key));
  return `${signingInput}.${b64url(signature)}`;
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>();
/** A Vertex bearer token: a bare key is already an access token; a service-account JSON is exchanged via
 * OAuth2 and cached until a minute before expiry. fetchImpl/clock are injectable for the fake-provider tests. */
export async function vertexAccessToken(apiKey: string | null, timeoutMs: number,
  fetchImpl: typeof fetch = fetch, now: Date = new Date()): Promise<string> {
  const sa = parseServiceAccount(apiKey);
  if (!sa) {
    if (apiKey?.trim()) return apiKey.trim();
    throw new Error("vertex: no service-account key or access token configured");
  }
  const cached = tokenCache.get(sa.client_email);
  if (cached && cached.expiresAt > now.getTime() + 60_000) return cached.token;
  const ac = new AbortController();
  const t = setTimeout(() => ac.abort(), timeoutMs);
  try {
    // The signed assertion travels only to Google's token endpoint (Strix 2026-12-18):
    // a service-account JSON naming another token_uri is refused, never followed.
    const tokenUri = sa.token_uri || "https://oauth2.googleapis.com/token";
    if (tokenUri !== "https://oauth2.googleapis.com/token") throw new Error("vertex oauth: token_uri not allowed");
    const res = await fetchImpl(tokenUri, {
      method: "POST", signal: ac.signal, redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: vertexJwt(sa, now) }).toString(),
    });
    if (!res.ok) throw new Error(`vertex oauth http ${res.status}`);
    const j = JSON.parse(await res.text()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) throw new Error("vertex oauth: empty reply");
    tokenCache.set(sa.client_email, { token: j.access_token, expiresAt: now.getTime() + (j.expires_in ?? 3600) * 1000 });
    return j.access_token;
  } finally { clearTimeout(t); }
}

/** Test hook: forget cached Vertex tokens (the fake provider mints a fresh one per case). */
export function clearVertexTokenCache(): void { tokenCache.clear(); }

const geminiParts = (prompt: string, images: AiImage[]) => [
  { text: prompt },
  ...images.map((im) => ({ inline_data: { mime_type: im.mime, data: im.data_base64 } })),
];
const imageFormat = (mime: string) => (mime.split("/")[1] ?? "png").replace("jpg", "jpeg");

/**
 * The exact chat request for one call, per wire style. Pure except Vertex, whose bearer token is minted
 * first (resolveChatRequest); a bare-token Vertex key shapes synchronously too. Throws a short code when
 * the adapter is not configured (no Bedrock credentials/region, no Vertex project/token).
 */
export function chatRequest(p: AiProviderAdapterCfg, model: string, apiKey: string | null, prompt: string,
  images: AiImage[] = [], temperature?: number, now: Date = new Date()): AiWireRequest {
  const style = aiProviderStyleOf(p);
  const base = trimBase(p.endpoint_url);
  if (style === "anthropic") {
    const content: unknown = images.length
      ? [{ type: "text", text: prompt }, ...images.map((im) => ({ type: "image", source: { type: "base64", media_type: im.mime, data: im.data_base64 } }))]
      : prompt;
    return {
      style, method: "POST", url: `${base}/messages`, stream: true,
      headers: { "content-type": "application/json", "anthropic-version": "2023-06-01", ...(apiKey ? { "x-api-key": apiKey } : {}) },
      body: JSON.stringify({ model, max_tokens: 4096, messages: [{ role: "user", content }], stream: true, ...(temperature !== undefined ? { temperature } : {}) }),
    };
  }
  if (style === "gemini") {
    return {
      style, method: "POST", stream: true,
      url: `${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      headers: { "content-type": "application/json", ...(apiKey ? { "x-goog-api-key": apiKey } : {}) },
      body: JSON.stringify({ contents: [{ role: "user", parts: geminiParts(prompt, images) }], ...(temperature !== undefined ? { generationConfig: { temperature } } : {}) }),
    };
  }
  if (style === "vertex") {
    const target = vertexTarget(p);
    if (!target) throw new Error("vertex: set the Google Cloud project in the provider settings");
    if (!apiKey || parseServiceAccount(apiKey)) throw new Error("vertex: oauth token required");
    return {
      style, method: "POST", stream: true,
      url: `${target.base}/publishers/google/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey.trim()}` },
      body: JSON.stringify({ contents: [{ role: "user", parts: geminiParts(prompt, images) }], ...(temperature !== undefined ? { generationConfig: { temperature } } : {}) }),
    };
  }
  if (style === "bedrock") {
    const creds = bedrockCredentials(p, apiKey);
    const region = bedrockRegion(p);
    if (!creds) throw new Error("bedrock: set the access key id in the settings and the secret access key in the key slot");
    if (!region) throw new Error("bedrock: set the AWS region in the provider settings");
    const url = `${base}/model/${encodeURIComponent(model)}/converse`;
    const body = JSON.stringify({
      messages: [{ role: "user", content: [{ text: prompt }, ...images.map((im) => ({ image: { format: imageFormat(im.mime), source: { bytes: im.data_base64 } } }))] }],
      inferenceConfig: { maxTokens: 4096, ...(temperature !== undefined ? { temperature } : {}) },
    });
    const headers = signSigV4({ method: "POST", url, headers: { "content-type": "application/json" }, body }, creds, region, "bedrock", now);
    return { style, method: "POST", url, headers, body, stream: false };
  }
  const content: unknown = images.length
    ? [{ type: "text", text: prompt }, ...images.map((im) => ({ type: "image_url", image_url: { url: `data:${im.mime};base64,${im.data_base64}` } }))]
    : prompt;
  const body = JSON.stringify({ model, messages: [{ role: "user", content }], stream: true, ...(temperature !== undefined ? { temperature } : {}) });
  if (style === "azure_openai") {
    return {
      style, method: "POST", stream: true, url: `${base}/chat/completions?api-version=${AZURE_API_VERSION}`,
      headers: { "content-type": "application/json", ...(apiKey ? { "api-key": apiKey } : {}) }, body,
    };
  }
  return {
    style, method: "POST", stream: true, url: `${base}/chat/completions`,
    headers: {
      "content-type": "application/json",
      ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      ...(style === "openrouter" ? { "x-title": "Telecom ALM" } : {}),
    },
    body,
  };
}

/** chatRequest with the Vertex OAuth exchange done first when the key slot holds a service account. */
export async function resolveChatRequest(p: AiProviderAdapterCfg, model: string, apiKey: string | null, prompt: string,
  images: AiImage[] = [], temperature: number | undefined, timeoutMs: number,
  fetchImpl: typeof fetch = fetch, now: Date = new Date()): Promise<AiWireRequest> {
  if (aiProviderStyleOf(p) === "vertex")
    return chatRequest(p, model, await vertexAccessToken(apiKey, timeoutMs, fetchImpl, now), prompt, images, temperature, now);
  return chatRequest(p, model, apiKey, prompt, images, temperature, now);
}

/** The text of a non-streaming chat reply (Bedrock Converse); empty when the shape carries none. */
export function chatReplyText(style: AiProviderStyle, json: unknown): string {
  const j = json as { output?: { message?: { content?: { text?: unknown }[] } }; candidates?: { content?: { parts?: { text?: unknown }[] } }[] };
  if (style === "bedrock")
    return (j.output?.message?.content ?? []).map((c) => (typeof c.text === "string" ? c.text : "")).join("");
  if (style === "gemini" || style === "vertex")
    return (j.candidates?.[0]?.content?.parts ?? []).map((c) => (typeof c.text === "string" ? c.text : "")).join("");
  return "";
}

/** One streamed piece from an SSE data payload, across the compatible, Anthropic and Gemini shapes. */
export function streamPiece(json: unknown): string {
  const j = json as {
    choices?: { delta?: { content?: unknown }; message?: { content?: unknown } }[];
    delta?: { type?: string; text?: unknown }; content_block?: { text?: unknown };
    candidates?: { content?: { parts?: { text?: unknown }[] } }[];
  };
  const gemini = (j.candidates?.[0]?.content?.parts ?? []).map((c) => (typeof c.text === "string" ? c.text : "")).join("");
  return String(j.choices?.[0]?.delta?.content ?? j.choices?.[0]?.message?.content
    ?? (j.delta?.type === "text_delta" ? j.delta.text : undefined) ?? j.content_block?.text ?? gemini ?? "");
}

/**
 * The exact embeddings request, per wire style. Anthropic has no embeddings API: without a separate
 * embeddings endpoint (e.g. Voyage AI, Anthropic's recommended embeddings partner, in the compatible
 * shape) it refuses with a clear code instead of sending an OpenAI shape to the wrong host. Azure uses
 * its api-key + api-version and swaps the deployment segment for the embeddings deployment.
 */
export function embeddingsRequest(p: AiProviderAdapterCfg, model: string, apiKey: string | null, input: string,
  now: Date = new Date(), embeddingsKey: string | null = null): AiWireRequest {
  const style = aiProviderStyleOf(p);
  const base = trimBase(p.endpoint_url);
  const separate = trimBase((p.embeddings_endpoint_url ?? "").trim());
  if (separate) {
    // The dedicated embeddings key (its own sealed slot) is sent only here, to the embeddings
    // endpoint. Without one, the explicit fallback (embeddings_key_fallback, default on) sends
    // the provider key only to a same-origin embeddings endpoint; a separate host on another
    // origin (e.g. Voyage for Anthropic) never receives the chat key.
    const source = embeddingsKeySource(p, !!apiKey, !!embeddingsKey);
    const bearer = source === "dedicated" ? embeddingsKey : source === "provider_fallback" ? apiKey : null;
    return {
      style, method: "POST", stream: false, url: `${separate}/embeddings`,
      headers: { "content-type": "application/json", ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      body: JSON.stringify({ model, input }),
    };
  }
  if (style === "anthropic")
    throw new Error("embeddings unsupported for anthropic: set a separate embeddings endpoint (e.g. Voyage AI) in the provider settings");
  if (style === "azure_openai") {
    const deploymentBase = /\/openai\/deployments\/[^/]+$/.test(base)
      ? base.replace(/\/openai\/deployments\/[^/]+$/, `/openai/deployments/${encodeURIComponent(model)}`) : base;
    return {
      style, method: "POST", stream: false, url: `${deploymentBase}/embeddings?api-version=${AZURE_API_VERSION}`,
      headers: { "content-type": "application/json", ...(apiKey ? { "api-key": apiKey } : {}) },
      body: JSON.stringify({ input }),
    };
  }
  if (style === "gemini") {
    return {
      style, method: "POST", stream: false, url: `${base}/models/${encodeURIComponent(model)}:embedContent`,
      headers: { "content-type": "application/json", ...(apiKey ? { "x-goog-api-key": apiKey } : {}) },
      body: JSON.stringify({ content: { parts: [{ text: input }] } }),
    };
  }
  if (style === "vertex") {
    const target = vertexTarget(p);
    if (!target) throw new Error("vertex: set the Google Cloud project in the provider settings");
    if (!apiKey || parseServiceAccount(apiKey)) throw new Error("vertex: oauth token required");
    return {
      style, method: "POST", stream: false,
      url: `${target.base}/publishers/google/models/${encodeURIComponent(model)}:predict`,
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey.trim()}` },
      body: JSON.stringify({ instances: [{ content: input }] }),
    };
  }
  if (style === "bedrock") {
    const creds = bedrockCredentials(p, apiKey);
    const region = bedrockRegion(p);
    if (!creds) throw new Error("bedrock: set the access key id in the settings and the secret access key in the key slot");
    if (!region) throw new Error("bedrock: set the AWS region in the provider settings");
    const url = `${base}/model/${encodeURIComponent(model)}/invoke`;
    const body = model.includes("cohere")
      ? JSON.stringify({ texts: [input], input_type: "search_document" })
      : JSON.stringify({ inputText: input });
    const headers = signSigV4({ method: "POST", url, headers: { "content-type": "application/json", accept: "application/json" }, body }, creds, region, "bedrock", now);
    return { style, method: "POST", url, headers, body, stream: false };
  }
  return {
    style, method: "POST", stream: false, url: `${base}/embeddings`,
    headers: { "content-type": "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    body: JSON.stringify({ model, input }),
  };
}

/** embeddingsRequest with the Vertex OAuth exchange done first when needed. */
export async function resolveEmbeddingsRequest(p: AiProviderAdapterCfg, model: string, apiKey: string | null,
  input: string, timeoutMs: number, fetchImpl: typeof fetch = fetch, now: Date = new Date(),
  embeddingsKey: string | null = null): Promise<AiWireRequest> {
  if (aiProviderStyleOf(p) === "vertex" && !(p.embeddings_endpoint_url ?? "").trim())
    return embeddingsRequest(p, model, await vertexAccessToken(apiKey, timeoutMs, fetchImpl, now), input, now);
  return embeddingsRequest(p, model, apiKey, input, now, embeddingsKey);
}

/** The vector of an embeddings reply, across the compatible/Azure, Gemini, Vertex and Bedrock shapes. */
export function embeddingsVector(style: AiProviderStyle, model: string, json: unknown): number[] | null {
  const j = json as {
    data?: { embedding?: unknown }[]; embedding?: { values?: unknown } | unknown;
    predictions?: { embeddings?: { values?: unknown } }[];
    embeddings?: unknown;
  };
  const ok = (v: unknown): number[] | null =>
    Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "number") ? (v as number[]) : null;
  if (style === "gemini") return ok((j.embedding as { values?: unknown } | undefined)?.values);
  if (style === "vertex") return ok(j.predictions?.[0]?.embeddings?.values);
  if (style === "bedrock") {
    if (model.includes("cohere")) {
      const e = j.embeddings as { float?: unknown[] } | unknown[] | undefined;
      return ok(Array.isArray(e) ? e[0] : e?.float?.[0]);
    }
    return ok(j.embedding);
  }
  return ok(j.data?.[0]?.embedding);
}

/** Whether this provider offers a model-list API discovery can call (every adapter here does). */
export function discoverySupported(p: AiProviderAdapterCfg): boolean {
  return Boolean(p.endpoint_url);
}

/**
 * The exact model-discovery request, per wire style, when the provider offers one: compatible/OpenRouter
 * and Anthropic list /models, Azure lists the resource models, Gemini lists models, Bedrock lists
 * foundation models on the control-plane host, Vertex lists the publisher models of the project.
 */
export function discoveryRequest(p: AiProviderAdapterCfg, apiKey: string | null, now: Date = new Date(), cursor?: string): AiWireRequest {
  const style = aiProviderStyleOf(p);
  const base = trimBase(p.endpoint_url);
  if (style === "anthropic")
    return { style, method: "GET", stream: false, body: "",
      url: `${base}/models?limit=100${cursor ? `&after_id=${encodeURIComponent(cursor)}` : ""}`,
      headers: { "anthropic-version": "2023-06-01", ...(apiKey ? { "x-api-key": apiKey } : {}) } };
  if (style === "azure_openai") {
    const origin = new URL(base).origin;
    return { style, method: "GET", stream: false, body: "",
      url: cursor ? sameOriginNextLink(cursor, origin) : `${origin}/openai/models?api-version=${AZURE_API_VERSION}`,
      headers: { ...(apiKey ? { "api-key": apiKey } : {}) } };
  }
  if (style === "gemini")
    return { style, method: "GET", stream: false, body: "",
      url: `${base}/models?pageSize=200${cursor ? `&pageToken=${encodeURIComponent(cursor)}` : ""}`,
      headers: { ...(apiKey ? { "x-goog-api-key": apiKey } : {}) } };
  if (style === "vertex") {
    const target = vertexTarget(p);
    if (!target) throw new Error("vertex: set the Google Cloud project in the provider settings");
    if (!apiKey || parseServiceAccount(apiKey)) throw new Error("vertex: oauth token required");
    return { style, method: "GET", stream: false, body: "",
      url: `${target.base}/publishers/google/models?pageSize=100${cursor ? `&pageToken=${encodeURIComponent(cursor)}` : ""}`,
      headers: { authorization: `Bearer ${apiKey.trim()}` } };
  }
  if (style === "bedrock") {
    const creds = bedrockCredentials(p, apiKey);
    const region = bedrockRegion(p);
    if (!creds) throw new Error("bedrock: set the access key id in the settings and the secret access key in the key slot");
    if (!region) throw new Error("bedrock: set the AWS region in the provider settings");
    // ListFoundationModels is one unpaginated control-plane reply (no cursor in its contract).
    const url = `https://bedrock.${region}.amazonaws.com/foundation-models`;
    const headers = signSigV4({ method: "GET", url, headers: { accept: "application/json" }, body: "" }, creds, region, "bedrock", now);
    return { style, method: "GET", url, headers, body: "", stream: false };
  }
  return { style, method: "GET", stream: false, body: "",
    url: cursor ? sameOriginNextLink(cursor, new URL(base).origin) : `${base}/models`,
    headers: { ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}), ...(style === "openrouter" ? { "x-title": "Telecom ALM" } : {}) } };
}

/** A provider-supplied next link is followed only on the configured origin: a reply can
 * never steer the sealed key to another host (pinned-https re-checks the address too). */
function sameOriginNextLink(cursor: string, origin: string): string {
  let u: URL;
  try { u = new URL(cursor); } catch { throw new Error("discovery: bad pagination cursor"); }
  if (u.origin !== origin || (u.protocol !== "https:" && u.protocol !== "http:"))
    throw new Error("discovery: pagination cursor leaves the provider origin");
  return u.toString();
}

/** The next-page cursor of a discovery reply, per native contract: Anthropic
 * has_more/last_id, Gemini and Vertex nextPageToken, Azure/compatible nextLink-style
 * links. Null = last page. Bedrock's list is unpaginated by contract. */
export function discoveryNextCursor(style: AiProviderStyle, json: unknown): string | null {
  const j = (json ?? {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 2000) : null);
  if (style === "anthropic") return j.has_more === true ? str(j.last_id) : null;
  if (style === "gemini" || style === "vertex") return str(j.nextPageToken);
  if (style === "bedrock") return null;
  return str(j.nextLink) ?? str(j.next_link) ?? str(j.next) ?? str(j.nextPageToken) ?? str(j.next_token);
}

/** discoveryRequest with the Vertex OAuth exchange done first when needed. */
export async function resolveDiscoveryRequest(p: AiProviderAdapterCfg, apiKey: string | null, timeoutMs: number,
  fetchImpl: typeof fetch = fetch, now: Date = new Date(), cursor?: string): Promise<AiWireRequest> {
  if (aiProviderStyleOf(p) === "vertex")
    return discoveryRequest(p, await vertexAccessToken(apiKey, timeoutMs, fetchImpl, now), now, cursor);
  return discoveryRequest(p, apiKey, now, cursor);
}

/** One discovered model, field-mapped from the provider's native object. */
export interface AiDiscoveredModel {
  id: string; name: string; owner: string; context_tokens: number | null;
  capabilities: string[]; status: string;
}
export interface AiDiscoveryConflict { id: string; field: string; kept: string; rejected: string }

const DISCOVERY_MAP_TARGETS = new Set(["id", "name", "owner", "context_tokens", "capabilities", "status"]);
/** A custom mapping path is a plain dot path of identifier segments only: no
 * prototype walks, no brackets, no secret-shaped targets. */
export function validDiscoveryFieldMap(map: unknown): map is Record<string, string> {
  if (!map || typeof map !== "object" || Array.isArray(map)) return false;
  return Object.entries(map as Record<string, unknown>).every(([k, v]) =>
    DISCOVERY_MAP_TARGETS.has(k) && typeof v === "string" && v.length <= 80
    && v.split(".").every((seg) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(seg)
      && !["__proto__", "constructor", "prototype"].includes(seg)));
}
function pathValue(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const seg of path.split(".")) {
    if (!cur || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}
const asText = (v: unknown, max = 200): string => (typeof v === "string" ? v.trim().slice(0, max) : "");
const asTokens = (v: unknown): number | null =>
  (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.min(Math.floor(v), 100_000_000) : null);
const asCaps = (v: unknown): string[] =>
  (Array.isArray(v) ? [...new Set(v.map((x) => asText(x, 60)).filter(Boolean))].slice(0, 20) : []);

/** The structured catalogue of one discovery page: native fields mapped per style
 * (Gemini displayName/inputTokenLimit/supportedGenerationMethods, Bedrock
 * modelName/providerName/modalities/lifecycle, Vertex displayName/versionId/
 * launchStage, Anthropic display_name, Azure status/capabilities, compatible
 * owned_by/context_length/architecture), then the admin's custom mapping over
 * display fields. A custom id naming another value, and a duplicate id whose
 * mapped fields disagree, are conflicts: the first/native value is kept and the
 * disagreement is reported, never silently merged. */
export function discoveryCatalogue(style: AiProviderStyle, json: unknown,
  fieldMap?: Record<string, string>): { models: AiDiscoveredModel[]; conflicts: AiDiscoveryConflict[] } {
  const j = (json ?? {}) as Record<string, unknown>;
  const list = (v: unknown): Record<string, unknown>[] =>
    (Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === "object") : []);
  const rows: Record<string, unknown>[] =
    style === "gemini" || style === "vertex" ? (list(j.models).length ? list(j.models) : list(j.publisherModels))
    : style === "bedrock" ? list(j.modelSummaries)
    : list(j.data);
  const map = validDiscoveryFieldMap(fieldMap) ? fieldMap : {};
  const models: AiDiscoveredModel[] = [];
  const conflicts: AiDiscoveryConflict[] = [];
  for (const m of rows) {
    if (!m || typeof m !== "object") continue;
    if (style === "gemini" && Array.isArray(m.supportedGenerationMethods)
      && !(m.supportedGenerationMethods as unknown[]).includes("generateContent")) continue;
    if (style === "bedrock" && Array.isArray(m.outputModalities)
      && !(m.outputModalities as unknown[]).includes("TEXT")) continue;
    const nativeId = style === "gemini" ? asText(m.name).replace(/^models\//, "")
      : style === "vertex" ? (asText(m.name).split("/").pop() ?? "")
      : style === "bedrock" ? asText(m.modelId) : asText(m.id);
    if (!nativeId || nativeId.length > 200) continue;
    const model: AiDiscoveredModel = {
      id: nativeId,
      name: asText(m.display_name ?? m.displayName ?? m.modelName ?? (style === "gemini" || style === "vertex" ? "" : m.name)) || nativeId,
      owner: asText(m.owned_by ?? m.providerName ?? m.publisher ?? m.owner),
      context_tokens: asTokens(m.context_length ?? m.context_window ?? m.inputTokenLimit ?? m.max_input_tokens ?? m.context_tokens),
      capabilities: asCaps(m.supportedGenerationMethods ?? m.outputModalities ?? m.capabilities
        ?? pathValue(m, "architecture.input_modalities") ?? m.supportedActions),
      status: asText(m.status ?? m.lifecycle_status ?? pathValue(m, "modelLifecycle.status") ?? m.launchStage, 60),
    };
    if (style === "vertex" && model.name.includes("/")) model.name = nativeId;
    for (const [target, path] of Object.entries(map)) {
      const v = pathValue(m, path);
      if (v === undefined) continue;
      if (target === "id") {
        const mapped = asText(v);
        if (mapped && mapped !== nativeId)
          conflicts.push({ id: nativeId, field: "id", kept: nativeId, rejected: mapped.slice(0, 200) });
      } else if (target === "context_tokens") {
        const t = asTokens(v); if (t !== null) model.context_tokens = t;
      } else if (target === "capabilities") {
        const c = asCaps(v); if (c.length) model.capabilities = c;
      } else {
        const t = asText(v, target === "status" ? 60 : 200);
        if (t) (model as unknown as Record<string, unknown>)[target] = t;
      }
    }
    const prior = models.find((x) => x.id === model.id);
    if (prior) {
      for (const f of ["name", "owner", "status"] as const)
        if (prior[f] && model[f] && prior[f] !== model[f])
          conflicts.push({ id: model.id, field: f, kept: prior[f], rejected: model[f] });
      if (prior.context_tokens !== null && model.context_tokens !== null && prior.context_tokens !== model.context_tokens)
        conflicts.push({ id: model.id, field: "context_tokens", kept: String(prior.context_tokens), rejected: String(model.context_tokens) });
      continue;
    }
    models.push(model);
  }
  return { models, conflicts };
}

/** Merge one more discovery page into the catalogue: first occurrence wins,
 * disagreeing duplicates become conflicts (same rule as within a page). */
export function mergeDiscoveryPage(into: { models: AiDiscoveredModel[]; conflicts: AiDiscoveryConflict[] },
  page: { models: AiDiscoveredModel[]; conflicts: AiDiscoveryConflict[] }): void {
  into.conflicts.push(...page.conflicts);
  for (const model of page.models) {
    const prior = into.models.find((x) => x.id === model.id);
    if (!prior) { into.models.push(model); continue; }
    for (const f of ["name", "owner", "status"] as const)
      if (prior[f] && model[f] && prior[f] !== model[f])
        into.conflicts.push({ id: model.id, field: f, kept: prior[f], rejected: model[f] });
  }
}

/** The model names of a discovery reply: deduplicated, bounded, in the provider's own order. */
export function discoveryModels(style: AiProviderStyle, json: unknown): string[] {
  return discoveryCatalogue(style, json).models.map((m) => m.id);
}
