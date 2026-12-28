/**
 * Pinned HTTPS for outbound calls: resolve once, validate every address, then
 * connect only to those addresses (SSRF / DNS-rebinding defence). A leaf
 * module with no service imports, so the integration framework (OAuth,
 * connection tests) and the outbound service share it without an import
 * cycle through the outbound service.
 */
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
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

/** Item 253: exact hosts a System Admin allowlisted in Settings for a legitimate private/on-prem target. */
export function normalizeHostAllowlist(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out = value
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim().toLowerCase().replace(/\.$/, ''))
    .filter((v) => v !== '' && !/[\s/:@#?[\]]/.test(v));
  return [...new Set(out)].slice(0, 50);
}

/** Exact-host match against a Settings allowlist (never a suffix, never the environment). */
export function hostAllowlisted(host: string, allowlist: readonly string[] = []): boolean {
  const h = host.trim().toLowerCase().replace(/\.$/, '');
  return normalizeHostAllowlist([...allowlist]).includes(h);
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
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { error: "not a URL" };
  }
  if (u.protocol !== "https:") return { error: "https only" };
  if (u.username || u.password) return { error: "no credentials in the URL" };
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host.includes("%")) return { error: "address not allowed" };
  const literal = isIP(host);
  if (literal === 4 || literal === 6) {
    return isBlockedAddress(host)
      ? { error: "address not allowed" }
      : { target: { url: u, host, addresses: [{ address: host, family: literal }] } };
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return { error: "address not allowed" };
  let timer: NodeJS.Timeout | undefined;
  try {
    const all = await Promise.race([
      lookup(host, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("dns timeout")), TIMEOUT_MS);
        timer.unref();
      }),
    ]);
    const addresses: PinnedAddress[] = [];
    for (const a of all) {
      const family = a.family;
      if ((family !== 4 && family !== 6) || isIP(a.address) !== family || isBlockedAddress(a.address)) return { error: "address not allowed" };
      if (!addresses.some((x) => x.address === a.address && x.family === family)) addresses.push({ address: a.address, family });
    }
    if (addresses.length === 0) return { error: "address not allowed" };
    return { target: { url: u, host, addresses } };
  } catch {
    return { error: "host not found" };
  } finally {
    if (timer) clearTimeout(timer);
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

/** Retry-After header (delta-seconds) of a pinned response, bounded. */
export function retryAfterOf(headers: Record<string, string> | undefined): number | undefined {
  const v = headers?.["retry-after"]?.trim();
  return v && /^[0-9]{1,7}$/.test(v) ? Math.min(Number(v), 86400) : undefined;
}

function pinnedHttps(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number },
  maxResponseBytes: number | null,
): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
  const { url: u, host, addresses } = target;
  const body = opts.body ?? "";
  const hostHeader = `${isIP(host) === 6 ? `[${host}]` : host}${u.port ? `:${u.port}` : ""}`;
  return new Promise<{ status: number; body: Buffer; headers: Record<string, string> }>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };
    const requestFn = u.protocol === "http:" ? httpRequest : httpsRequest;
    const req = requestFn(
      {
        protocol: u.protocol,
        hostname: host,
        port: u.port ? Number(u.port) : u.protocol === "http:" ? 80 : 443,
        path: `${u.pathname}${u.search}`,
        method: opts.method,
        agent: false,
        servername: isIP(host) ? undefined : host,
        rejectUnauthorized: true,
        lookup: pinnedLookup(addresses) as unknown as LookupFunction,
        signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
        headers: {
          "user-agent": "sham-outbound/1.0",
          ...opts.headers,
          host: hostHeader,
          ...(opts.body === undefined ? {} : { "content-length": String(Buffer.byteLength(body)) }),
        },
      },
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
 * Resolve a URL once for a pinned request where a private target may be
 * legitimate: an exact Settings-allowlisted host (item 253), or a local
 * model/mail server whose every address must be private (allowPrivate).
 * Anything else keeps the public-only rule of resolveWebhookUrl. The
 * caller must connect through requestPinnedUrlBody with the returned
 * addresses; re-resolving by name would reopen the rebinding window.
 */
export async function resolvePinnedUrl(
  raw: string,
  opts: { allowlist?: readonly string[]; allowPrivate?: boolean; allowHttp?: boolean } = {},
): Promise<{ target: ResolvedWebhookUrl } | { error: string }> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { error: "not a URL" };
  }
  if (u.protocol !== "https:" && !(opts.allowHttp && u.protocol === "http:")) {
    return { error: "https only" };
  }
  if (u.username || u.password) return { error: "no credentials in the URL" };
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host.includes("%")) return { error: "address not allowed" };
  const allowlisted = hostAllowlisted(host, opts.allowlist ?? []);
  const judge = (address: string): boolean => {
    const blocked = isBlockedAddress(address);
    if (opts.allowPrivate) return blocked;
    return allowlisted || !blocked;
  };
  const literal = isIP(host);
  if (literal === 4 || literal === 6) {
    return judge(host)
      ? { target: { url: u, host, addresses: [{ address: host, family: literal }] } }
      : { error: "address not allowed" };
  }
  if (!allowlisted && !opts.allowPrivate
      && (host === "localhost" || host.endsWith(".localhost")
          || host.endsWith(".local") || host.endsWith(".internal"))) {
    return { error: "address not allowed" };
  }
  let timer: NodeJS.Timeout | undefined;
  try {
    const all = await Promise.race([
      lookup(host, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("dns timeout")), TIMEOUT_MS);
        timer.unref();
      }),
    ]);
    const addresses: PinnedAddress[] = [];
    for (const a of all) {
      const family = a.family;
      if ((family !== 4 && family !== 6) || isIP(a.address) !== family || !judge(a.address)) {
        return { error: "address not allowed" };
      }
      if (!addresses.some((x) => x.address === a.address && x.family === family)) {
        addresses.push({ address: a.address, family });
      }
    }
    if (addresses.length === 0) return { error: "address not allowed" };
    return { target: { url: u, host, addresses } };
  } catch {
    return { error: "host not found" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * One pinned request to a URL resolved by resolvePinnedUrl: redirects are
 * never followed, the body is capped after decompression, and the socket
 * connects only to the validated addresses. This is the only transport
 * the mailbox and AI clients use; there is no bare-fetch path.
 */
export async function requestPinnedUrlBody(
  raw: string,
  opts: {
    method: string; headers: Record<string, string>; body?: string | Buffer;
    timeoutMs?: number; maxResponseBytes: number;
    allowlist?: readonly string[]; allowPrivate?: boolean; allowHttp?: boolean;
  },
): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
  const resolved = await resolvePinnedUrl(raw, opts);
  if ("error" in resolved) throw new Error(`pinned URL refused: ${resolved.error}`);
  return pinnedHttps(resolved.target, opts, opts.maxResponseBytes);
}
