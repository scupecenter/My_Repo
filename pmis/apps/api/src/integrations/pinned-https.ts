/**
 * Pinned HTTPS for outbound calls: resolve once, validate every address, then
 * connect only to those addresses (SSRF / DNS-rebinding defence). A leaf
 * module with no service imports, so the integration framework (OAuth,
 * connection tests) and the outbound service share it without an import
 * cycle through the outbound service.
 */
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

const TIMEOUT_MS = 10_000;

/** The four bytes of a dotted IPv4 address, or null when the text is not one. */
function parseIpv4(addr: string): [number, number, number, number] | null {
  const parts = addr.split(".");
  if (parts.length !== 4) return null;
  const bytes: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    bytes.push(n);
  }
  return bytes as [number, number, number, number];
}

/** True for an IPv4 address a webhook must never reach: loopback, private, link-local, unspecified, multicast, reserved, carrier-grade NAT, benchmarking, documentation, deprecated relay. */
function isBlockedIpv4([a, b, c]: [number, number, number, number]): boolean {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113)
  );
}

/** The sixteen bytes of an IPv6 address in any written form (compressed, expanded, hex or dotted embedded IPv4), or null when the text is not one. Zone ids are refused. */
function parseIpv6(addr: string): number[] | null {
  let text = addr.toLowerCase();
  if (text.includes("%")) return null;
  const lastColon = text.lastIndexOf(":");
  if (lastColon >= 0 && text.slice(lastColon + 1).includes(".")) {
    const v4 = parseIpv4(text.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    text = `${text.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const groups = (part: string): number[] | null => {
    if (part === "") return [];
    const out: number[] = [];
    for (const g of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(Number.parseInt(g, 16));
    }
    return out;
  };
  const left = groups(halves[0] ?? "");
  const right = halves.length === 2 ? groups(halves[1] ?? "") : [];
  if (!left || !right) return null;
  let all: number[];
  if (halves.length === 2) {
    if (left.length + right.length > 7) return null;
    all = [...left, ...Array.from({ length: 8 - left.length - right.length }, () => 0), ...right];
  } else {
    if (left.length !== 8) return null;
    all = left;
  }
  const bytes: number[] = [];
  for (const g of all) bytes.push(g >> 8, g & 0xff);
  return bytes;
}

/**
 * True for an address a webhook must never reach. IPv6 forms that embed an IPv4 address are judged by that
 * address in every written form: v4-mapped (::ffff:7f00:1 as well as ::ffff:127.0.0.1), v4-compatible,
 * NAT64 well-known (64:ff9b::/96) and 6to4 (2002::/16). Anything else must be global unicast (2000::/3)
 * outside the special-purpose ranges inside it; unparseable text fails closed.
 */
export function isBlockedAddress(addr: string): boolean {
  const v4 = parseIpv4(addr);
  if (v4) return isBlockedIpv4(v4);
  const b = parseIpv6(addr);
  if (!b) return true;
  const embedded = b.slice(12) as [number, number, number, number];
  const head = (n: number) => b.slice(0, n);
  const is = (prefix: number[]) => prefix.every((v, i) => b[i] === v);
  if (is([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff])) return isBlockedIpv4(embedded); // v4-mapped
  if (head(12).every((v) => v === 0)) return isBlockedIpv4(embedded); // v4-compatible, :: and ::1 included
  if (is([0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0])) return isBlockedIpv4(embedded); // NAT64 well-known
  if (is([0x00, 0x64, 0xff, 0x9b, 0x00, 0x01])) return true; // NAT64 local-use
  if ((b[0]! & 0xe0) !== 0x20) return true; // not global unicast: loopback, unique-local, link-local, multicast, reserved, ...
  if (is([0x20, 0x01, 0x0d, 0xb8])) return true; // documentation 2001:db8::/32
  if (is([0x20, 0x01, 0x00, 0x00])) return true; // Teredo 2001::/32
  if (is([0x20, 0x01, 0x00, 0x02, 0x00, 0x00])) return true; // benchmarking 2001:2::/48
  if (is([0x20, 0x01, 0x00]) && (b[3]! & 0xf0) === 0x20) return true; // ORCHIDv2 2001:20::/28
  if (is([0x3f, 0xff]) && (b[2]! & 0xf0) === 0x00) return true; // documentation 3fff::/20
  if (is([0x20, 0x02])) return isBlockedIpv4(b.slice(2, 6) as [number, number, number, number]); // 6to4 embeds its IPv4 relay/host
  return false;
}

/** True only for an address a local model server may legitimately sit on: loopback, RFC1918
 * private, carrier-grade NAT (a Tailscale-style overlay), IPv6 loopback/unique-local, and the
 * v4-mapped forms of those. Link-local (169.254.0.0/16, fe80::/10 -- the cloud metadata range),
 * unspecified, multicast, documentation and benchmarking ranges are NOT local-model addresses:
 * the private rule must never become a metadata SSRF door. */
export function isLocalModelAddress(addr: string): boolean {
  const v4 = parseIpv4(addr);
  const local4 = ([a, b]: [number, number, number, number]): boolean =>
    a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127);
  if (v4) return local4(v4);
  const bytes = parseIpv6(addr);
  if (!bytes) return false;
  if (bytes.slice(0, 12).every((v, i) => v === (i < 10 ? 0 : 0xff)))
    return local4(bytes.slice(12) as [number, number, number, number]); // v4-mapped
  if (bytes.every((v, i) => v === (i === 15 ? 1 : 0))) return true; // ::1
  return (bytes[0]! & 0xfe) === 0xfc; // unique-local fc00::/7
}

export interface PinnedAddress {
  address: string;
  family: 4 | 6;
}

/** A webhook URL resolved once: the connection is pinned to these validated addresses, so a second DNS answer can never steer it elsewhere. */
export interface ResolvedWebhookUrl {
  url: URL;
  host: string;
  addresses: PinnedAddress[];
}

/**
 * The URL is https and every address its host resolves to is public. Resolution happens exactly once here;
 * the caller must connect through requestPinnedHttps with the returned addresses (never re-resolve by name),
 * which is what closes the DNS-rebinding window between checking and connecting.
 */
export async function resolveWebhookUrl(raw: string): Promise<{ target: ResolvedWebhookUrl } | { error: string }> {
  return resolvePublicUrl(raw, ["https"]);
}

/**
 * The same one-resolution pinning for a caller whose scheme list may include http (link previews):
 * every address the host resolves to must be public under isBlockedAddress, and the caller must
 * connect through requestPinnedUrlBody with the returned addresses, never re-resolve by name.
 * That closes the DNS-rebinding window for user-supplied preview URLs exactly as for webhooks.
 */
export async function resolvePublicUrl(raw: string, schemes: readonly string[]): Promise<{ target: ResolvedWebhookUrl } | { error: string }> {
  return resolvePinnedUrl(raw, { schemes, address: "public" });
}

/**
 * The one-resolution pinning door every outbound caller shares (webhooks, link previews, the AI
 * provider client): the host is resolved exactly once, EVERY answer must satisfy the address rule
 * (public: no blocked address; private: loopback/private only, never link-local/metadata, for a local model server),
 * and the caller must connect through a requestPinned* function with the returned addresses, never
 * re-resolve by name. Checking first and connecting by name afterwards would leave a DNS-rebinding
 * window between the two resolutions; pinning the validated addresses closes it.
 */
export async function resolvePinnedUrl(
  raw: string,
  rule: { schemes: readonly string[]; address: "public" | "private" },
  opts: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<{ target: ResolvedWebhookUrl } | { error: string }> {
  const addressError = rule.address === "public" ? "address not allowed" : "not a private address";
  const addressOk = (addr: string): boolean => (rule.address === "public" ? !isBlockedAddress(addr) : isLocalModelAddress(addr));
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { error: "not a URL" };
  }
  if (!rule.schemes.includes(u.protocol.replace(":", ""))) {
    if (rule.schemes.includes("http") && rule.schemes.includes("https")) return { error: "http or https only" };
    return { error: u.protocol === "https:" ? "scheme not allowed" : "https only" };
  }
  if (u.username || u.password) return { error: "no credentials in the URL" };
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host.includes("%")) return { error: addressError };
  const literal = isIP(host);
  if (literal === 4 || literal === 6) {
    return addressOk(host)
      ? { target: { url: u, host, addresses: [{ address: host, family: literal }] } }
      : { error: addressError };
  }
  if (rule.address === "public" && (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal"))) return { error: addressError };
  // The DNS wait is bounded by the caller's own budget (and abort signal) when it gives one:
  // a resolution that outlives the attempt deadline would silently stretch the call past it.
  const dnsBudgetMs = Math.max(1, Math.min(TIMEOUT_MS, opts.timeoutMs ?? TIMEOUT_MS));
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  try {
    const all = await Promise.race([
      lookup(host, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("dns timeout")), dnsBudgetMs);
        timer.unref();
        if (opts.signal) {
          if (opts.signal.aborted) reject(new Error("dns timeout"));
          else {
            onAbort = () => reject(new Error("dns timeout"));
            opts.signal.addEventListener("abort", onAbort, { once: true });
          }
        }
      }),
    ]);
    const addresses: PinnedAddress[] = [];
    for (const a of all) {
      const family = a.family;
      if ((family !== 4 && family !== 6) || isIP(a.address) !== family || !addressOk(a.address)) return { error: addressError };
      if (!addresses.some((x) => x.address === a.address && x.family === family)) addresses.push({ address: a.address, family });
    }
    if (addresses.length === 0) return { error: addressError };
    return { target: { url: u, host, addresses } };
  } catch {
    return { error: "host not found" };
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort && opts.signal) opts.signal.removeEventListener("abort", onAbort);
  }
}

/** The URL is https and every address its host resolves to is public. Returns an error text, or null when it may be called. Save-time check only; delivery resolves again and pins (resolveWebhookUrl). */
export async function checkWebhookUrl(raw: string): Promise<string | null> {
  const r = await resolveWebhookUrl(raw);
  return "error" in r ? r.error : null;
}

/**
 * A DNS lookup that answers only with the already-validated addresses, whatever name it is asked about.
 * Node's connection code calls this instead of the system resolver, so the socket can only reach an
 * address that passed isBlockedAddress in the same attempt.
 */
export function pinnedLookup(addresses: readonly PinnedAddress[]) {
  return (
    _hostname: string,
    options: { all?: boolean; family?: number },
    callback: (err: NodeJS.ErrnoException | null, address?: string | PinnedAddress[], family?: number) => void,
  ): void => {
    const usable = options?.family ? addresses.filter((a) => a.family === options.family) : [...addresses];
    if (usable.length === 0) {
      const err = new Error("no validated address for this family") as NodeJS.ErrnoException;
      err.code = "ENOTFOUND";
      callback(err);
      return;
    }
    if (options?.all) callback(null, usable);
    else callback(null, usable[0]!.address, usable[0]!.family);
  };
}

/**
 * One https request to a resolved webhook URL, connected only to its pinned addresses. The original
 * hostname is preserved for the Host header, TLS SNI and certificate hostname verification; redirects
 * are never followed (a 3xx is returned as the status); no pooled socket is reused (agent: false), so
 * every attempt connects through its own pinned lookup. Resolves with the HTTP status; the response
 * body is discarded. Rejects on connection, TLS or timeout failure.
 */
export function requestPinnedHttps(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number },
): Promise<number> {
  return pinnedHttps(target, opts, null).then((r) => r.status);
}

/**
 * The same pinned request, returning the response body instead of discarding it. The body is read
 * as a stream and rejected as soon as it grows past maxResponseBytes (counted after decompression,
 * so a compressed body cannot expand past the cap in memory); nothing is buffered beyond the cap.
 * Redirects are never followed: a 3xx comes back as the status, with its body, for the caller to refuse.
 */
export function requestPinnedHttpsBody(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number; maxResponseBytes: number },
): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
  return pinnedHttps(target, opts, opts.maxResponseBytes);
}

/** The same pinned request returning status + response headers only (Retry-After for AUTO-01). */
export function requestPinnedHttpsMeta(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number },
): Promise<{ status: number; headers: Record<string, string> }> {
  return pinnedHttps(target, opts, null).then((r) => ({ status: r.status, headers: r.headers }));
}

/** One pinned request to a resolved public URL (http or https, as resolved), returning status,
 * headers and body. Redirects are never followed: a 3xx comes back for the caller to re-resolve
 * and re-pin the next hop through resolvePublicUrl, so no hop can bounce onto a private address. */
export function requestPinnedUrlBody(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string; timeoutMs?: number; maxResponseBytes: number },
): Promise<{ status: number; headers: Record<string, string>; body: Buffer }> {
  return pinnedHttps(target, opts, opts.maxResponseBytes);
}

/**
 * The same pinned request, returning the response as a stream for a caller that reads it
 * incrementally (the AI provider client's token stream). The connection is opened only to the
 * pinned addresses, the original hostname is preserved for Host/SNI/certificate verification,
 * redirects are never followed (a 3xx comes back as the status for the caller to refuse, so a
 * credential header can never travel to an unchecked redirect target), and no pooled socket is
 * reused. The timeout/signal bounds the whole exchange, stream included; the caller owns the
 * stream and must destroy it when it stops reading. A compressed body is decompressed on the way
 * out, exactly as in the buffered variant.
 */
export function requestPinnedUrlStream(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number; signal?: AbortSignal },
): Promise<{ status: number; headers: Record<string, string>; stream: Readable }> {
  return new Promise((resolve, reject) => {
    const req = openPinnedRequest(target, opts, (res) => {
      const status = res.statusCode ?? 0;
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) {
        if (typeof v === "string") headers[k.toLowerCase()] = v;
      }
      const encoding = String(res.headers["content-encoding"] ?? "identity").toLowerCase().trim();
      let stream: Readable = res;
      if (encoding === "gzip" || encoding === "x-gzip") stream = res.pipe(createGunzip());
      else if (encoding === "deflate") stream = res.pipe(createInflate());
      else if (encoding === "br") stream = res.pipe(createBrotliDecompress());
      else if (encoding !== "identity" && encoding !== "") {
        res.destroy();
        req.destroy();
        reject(new Error(`unsupported content-encoding: ${encoding}`));
        return;
      }
      if (stream !== res) res.on("error", (e) => stream.destroy(e));
      resolve({ status, headers, stream });
    });
    req.on("error", reject);
    req.end(opts.body ?? "");
  });
}

/** Retry-After header of a pinned response, bounded: delta-seconds or the HTTP-date form. */
export function retryAfterOf(headers: Record<string, string> | undefined): number | undefined {
  const v = headers?.["retry-after"]?.trim();
  if (!v) return undefined;
  if (/^[0-9]{1,7}$/.test(v)) return Math.min(Number(v), 86400);
  const at = Date.parse(v);
  if (Number.isNaN(at)) return undefined;
  return Math.min(86400, Math.max(0, Math.ceil((at - Date.now()) / 1000)));
}

function pinnedHttps(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number },
  maxResponseBytes: number | null,
): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
  const body = opts.body ?? "";
  return new Promise<{ status: number; body: Buffer; headers: Record<string, string> }>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };
    const req = openPinnedRequest(target, opts,
      (res) => {
        const status = res.statusCode ?? 0;
        const headers: Record<string, string> = {};
        for (const [k, v] of Object.entries(res.headers)) {
          if (typeof v === "string") headers[k.toLowerCase()] = v;
        }
        if (maxResponseBytes === null) {
          res.destroy();
          done(() => resolve({ status, body: Buffer.alloc(0), headers }));
          return;
        }
        const fail = (e: Error) => {
          res.destroy();
          req.destroy();
          done(() => reject(e));
        };
        const encoding = String(res.headers["content-encoding"] ?? "identity").toLowerCase().trim();
        if (encoding === "identity" || encoding === "") {
          const declared = Number(res.headers["content-length"]);
          if (Number.isFinite(declared) && declared > maxResponseBytes) {
            fail(new Error(`response body larger than ${maxResponseBytes} bytes`));
            return;
          }
        }
        let stream: Readable = res;
        if (encoding === "gzip" || encoding === "x-gzip") stream = res.pipe(createGunzip());
        else if (encoding === "deflate") stream = res.pipe(createInflate());
        else if (encoding === "br") stream = res.pipe(createBrotliDecompress());
        else if (encoding !== "identity" && encoding !== "") {
          fail(new Error(`unsupported content-encoding: ${encoding}`));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("error", (e) => done(() => reject(e)));
        stream.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxResponseBytes) {
            fail(new Error(`response body larger than ${maxResponseBytes} bytes`));
            return;
          }
          chunks.push(chunk);
        });
        stream.on("error", (e: Error) => done(() => reject(e)));
        stream.on("end", () => done(() => resolve({ status, body: Buffer.concat(chunks, total), headers })));
      },
    );
    req.on("error", (e) => done(() => reject(e)));
    req.end(body);
  });
}

/**
 * Opens one request to a resolved target, connected only to its pinned addresses: the socket's
 * lookup answers with the validated addresses whatever name it is asked about, the original
 * hostname rides along for the Host header, TLS SNI and certificate hostname verification, and
 * agent:false means no pooled socket can carry a previous attempt's resolution into this one.
 */
function openPinnedRequest(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number; signal?: AbortSignal },
  onResponse: (res: import("node:http").IncomingMessage) => void,
): import("node:http").ClientRequest {
  const { url: u, host, addresses } = target;
  const hostHeader = `${isIP(host) === 6 ? `[${host}]` : host}${u.port ? `:${u.port}` : ""}`;
  const signal = opts.signal ?? AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS);
  return (u.protocol === "https:" ? httpsRequest : httpRequest)(
    {
      protocol: u.protocol,
      hostname: host,
      port: u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80,
      path: `${u.pathname}${u.search}`,
      method: opts.method,
      agent: false,
      servername: isIP(host) ? undefined : host,
      rejectUnauthorized: true,
      lookup: pinnedLookup(addresses) as unknown as LookupFunction,
      signal,
      headers: {
        "user-agent": "alm-platform-outbound/1.0",
        ...opts.headers,
        host: hostHeader,
        ...(opts.body === undefined ? {} : { "content-length": String(Buffer.byteLength(opts.body)) }),
      },
    },
    onResponse,
  );
}
