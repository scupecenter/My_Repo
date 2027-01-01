/**
 * Connector/Egress door (one owner): every outbound connector call goes
 * through pinned-https — resolve once, validate every address, connect
 * only to the pinned addresses, cap the reply. No bare fetch anywhere in
 * connector/AI/provider paths; a caller that needs egress calls
 * `egressRequest` (or the `egressPost` / `egressFetch` shapes of it) and
 * inherits the SSRF/rebinding defence.
 *
 * Redirects are never followed by default: a 3xx comes back as the status
 * for the caller to refuse. The one opt-in (`maxRedirects`, GET/HEAD only)
 * re-resolves and re-pins every hop and drops credential headers when the
 * origin changes, so a provider-issued download URL cannot steer the
 * socket to a private address or carry a bearer token to another host.
 */
import { requestPinnedHttpsBody, resolveWebhookUrl } from './pinned-https';

export interface EgressReply {
  status: number;
  ok: boolean;
  body: Buffer;
  headers: Record<string, string>;
  text(): Promise<string>;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface EgressOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer | URLSearchParams;
  timeoutMs?: number;
  maxResponseBytes: number;
  /** 0 (default) never follows; 1..5 follows that many GET/HEAD hops, each re-pinned. */
  maxRedirects?: number;
  signal?: AbortSignal;
}

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']);
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function reply(status: number, body: Buffer, headers: Record<string, string>): EgressReply {
  return {
    status,
    ok: status >= 200 && status < 300,
    body,
    headers,
    text: async () => body.toString('utf8'),
    json: async () => JSON.parse(body.toString('utf8')) as unknown,
    arrayBuffer: async () =>
      body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer,
  };
}

/** Caller headers minus the ones the pinned transport owns or a redirect must not carry. */
function cleanHeaders(headers: Record<string, string> | undefined, dropCredentials: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers ?? {})) {
    const name = k.toLowerCase();
    if (name === 'host' || name === 'content-length') continue;
    if (dropCredentials && (name === 'authorization' || name === 'cookie' || name === 'proxy-authorization')) continue;
    out[k] = v;
  }
  return out;
}

/**
 * One pinned HTTPS request with a hard reply cap. Throws on a refused URL,
 * an unsupported method, a body on GET/HEAD, out-of-range limits, an
 * already-aborted signal, or a reply larger than the cap.
 */
export async function egressRequest(url: string, opts: EgressOptions): Promise<EgressReply> {
  const method = (opts.method ?? 'GET').toUpperCase();
  if (!METHODS.has(method)) throw new Error(`egress: method ${method} not allowed`);
  if ((method === 'GET' || method === 'HEAD') && opts.body !== undefined) {
    throw new Error(`egress: ${method} carries no body`);
  }
  if (!(opts.maxResponseBytes > 0) || opts.maxResponseBytes > 64 * 1024 * 1024) {
    throw new Error('egress: maxResponseBytes 1..64MiB');
  }
  if (opts.timeoutMs !== undefined && (!(opts.timeoutMs > 0) || opts.timeoutMs > 600_000)) {
    throw new Error('egress: timeoutMs 1..600000');
  }
  const maxRedirects = opts.maxRedirects ?? 0;
  if (!Number.isInteger(maxRedirects) || maxRedirects < 0 || maxRedirects > 5) {
    throw new Error('egress: maxRedirects 0..5');
  }
  if (maxRedirects > 0 && method !== 'GET' && method !== 'HEAD') {
    throw new Error('egress: redirects follow GET/HEAD only');
  }
  if (opts.signal?.aborted) throw new Error('egress: aborted before send');
  const body = opts.body instanceof URLSearchParams ? opts.body.toString() : opts.body;
  let current = url;
  let dropCredentials = false;
  for (let hop = 0; ; hop++) {
    const resolved = await resolveWebhookUrl(current);
    if ('error' in resolved) throw new Error(`egress refused: ${resolved.error}`);
    const r = await requestPinnedHttpsBody(resolved.target, {
      method,
      headers: cleanHeaders(opts.headers, dropCredentials),
      body,
      timeoutMs: opts.timeoutMs,
      maxResponseBytes: opts.maxResponseBytes,
      signal: opts.signal,
    });
    const location = r.headers.location;
    if (hop >= maxRedirects || !REDIRECT_STATUSES.has(r.status) || !location) {
      return reply(r.status, r.body, r.headers);
    }
    let next: URL;
    try {
      next = new URL(location, current);
    } catch {
      throw new Error('egress refused: redirect location is not a URL');
    }
    if (next.origin !== new URL(current).origin) dropCredentials = true;
    current = next.toString();
  }
}

/** One pinned HTTPS POST with a hard reply cap. Throws on a refused URL. */
export async function egressPost(
  url: string,
  headers: Record<string, string>,
  body: string,
  opts: { timeoutMs?: number; maxResponseBytes: number },
): Promise<EgressReply> {
  return egressRequest(url, { method: 'POST', headers, body, ...opts });
}

export interface EgressFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string | Buffer | URLSearchParams;
  redirect?: string;
  signal?: AbortSignal;
}

/**
 * The fetch-shaped egress default for injected-fetch seams (notification
 * adapters, build dispatch): same pinned transport, a 1 MiB reply cap and
 * a 15 s ceiling unless the caller's signal fires sooner. Redirects are
 * returned, never followed (`redirect: 'follow'` is refused, not ignored).
 */
export async function egressFetch(url: string, init: EgressFetchInit = {}): Promise<EgressReply & {
  headers: Record<string, string> & { get(name: string): string | null };
}> {
  if (init.redirect === 'follow') throw new Error('egress: redirect follow is not offered; use egressRequest maxRedirects');
  const r = await egressRequest(url, {
    method: init.method,
    headers: init.headers,
    body: init.body,
    timeoutMs: 15_000,
    maxResponseBytes: 1024 * 1024,
    signal: init.signal,
  });
  const headers = Object.assign({ ...r.headers }, {
    get: (name: string) => r.headers[name.toLowerCase()] ?? null,
  });
  return { ...r, headers };
}
