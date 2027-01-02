/**
 * Pinned HTTP(S) for outbound calls: resolve once, validate every address,
 * then connect only to those addresses (SSRF / DNS-rebinding defence). A
 * leaf module in common/ with no service imports, so the integration
 * framework (OAuth, connection tests), the outbound service and the OTel
 * exporter (item 39) share the one pinning owner without an import cycle.
 * Webhooks keep the strict profile (https + public addresses only); the
 * OTel exporter may opt into http and/or private on-prem collector
 * addresses from Settings, but metadata/link-local/unspecified/multicast
 * targets are refused under every profile.
 */
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { rootCertificates } from "node:tls";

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

/**
 * True for an address no outbound profile may ever reach, even an explicitly
 * allowed private on-prem collector: unspecified, link-local (cloud
 * metadata 169.254.0.0/16 and fe80::/10), multicast, the Alibaba metadata
 * address and fd00:ec2::254, including IPv4-embedded IPv6 forms.
 */
export function isAlwaysBlockedAddress(addr: string): boolean {
  const v4 = parseIpv4(addr);
  if (v4) {
    const [a, b, c, d] = v4;
    return a === 0 || a >= 224 || (a === 169 && b === 254) ||
      (a === 192 && b === 0 && c === 0) || (a === 100 && b === 100 && c === 100 && d === 200);
  }
  const bytes = parseIpv6(addr);
  if (!bytes) return true;
  const embedded = bytes.slice(12) as [number, number, number, number];
  const is = (prefix: number[]) => prefix.every((v, i) => bytes[i] === v);
  if (bytes.every((v) => v === 0)) return true; // ::
  if (bytes[0] === 0xff) return true; // multicast
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (is([0xfd, 0x00, 0x0e, 0xc2]) && bytes.slice(4, 14).every((v) => v === 0) && bytes[14] === 0x02 && bytes[15] === 0x54) return true; // fd00:ec2::254
  if (is([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff])) return isAlwaysBlockedAddress(embedded.join('.'));
  if (bytes.slice(0, 12).every((v) => v === 0)) return isAlwaysBlockedAddress(embedded.join('.'));
  if (is([0x00, 0x64, 0xff, 0x9b, 0, 0, 0, 0, 0, 0, 0, 0])) return isAlwaysBlockedAddress(embedded.join('.'));
  return false;
}

/** Client certificate for mutual TLS: PEM text from the sealed secret, never config, never returned. */
export interface PinnedMtls { cert: string; key: string; ca?: string }

/**
 * Opt-in transport widening for on-premise providers (SAP/Oracle on the LAN):
 * `allowPrivateHosts` is the admin-entered allowlist (exact hostname, exact IP
 * or CIDR) — a private address is reachable only when the host or the resolved
 * address matches an entry; loopback, link-local (cloud metadata included),
 * multicast and reserved addresses stay blocked even when allowlisted.
 * `mtls` presents a client certificate and may add a private CA; server
 * certificate verification is never relaxed. Absent options keep the public-only
 * behaviour every other caller relies on.
 */
export interface PinnedTransportOptions {
  allowPrivateHosts?: readonly string[];
  mtls?: PinnedMtls | null;
  /** Extra CA PEM added to verification (never a substitute for it). */
  ca?: string;
}

/** True for a LAN address an allowlist may open: RFC1918, unique-local IPv6, or an IPv4-mapped LAN address. */
export function isLanAddress(addr: string): boolean {
  const v4 = parseIpv4(addr);
  if (v4) return v4[0] === 10 || (v4[0] === 172 && v4[1] >= 16 && v4[1] <= 31) || (v4[0] === 192 && v4[1] === 168);
  const b = parseIpv6(addr);
  if (!b) return false;
  if (b.slice(0, 12).every((v, i) => v === (i === 10 || i === 11 ? 0xff : 0))) {
    return isLanAddress(b.slice(12).join("."));
  }
  return (b[0]! & 0xfe) === 0xfc; // fc00::/7 unique-local
}

/** One allowlist entry: exact hostname, exact IP, or CIDR. Null when the entry is not usable. */
export function parseAllowlistEntry(raw: string): { host: string } | { cidr: string; prefix: number } | null {
  const e = raw.trim().toLowerCase().replace(/\.$/, "");
  if (!e || e.length > 253 || /[\s@]/.test(e)) return null;
  const slash = e.lastIndexOf("/");
  if (slash > 0) {
    const addr = e.slice(0, slash).replace(/^\[|\]$/g, "");
    const prefix = Number(e.slice(slash + 1));
    const fam = isIP(addr);
    if ((fam !== 4 && fam !== 6) || !Number.isInteger(prefix) || prefix < 0 || prefix > (fam === 4 ? 32 : 128)) return null;
    // A /0 (or near-/0) entry would open every private address; the allowlist names hosts/ranges, never the world.
    if (prefix < (fam === 4 ? 8 : 16)) return null;
    return { cidr: addr, prefix };
  }
  const host = e.replace(/^\[|\]$/g, "");
  if (isIP(host)) return { host };
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/.test(host)) return null;
  return { host };
}

function addrBytes(addr: string): number[] | null {
  const v4 = parseIpv4(addr);
  if (v4) return [...v4];
  return parseIpv6(addr);
}

/** True when `addr` sits inside the CIDR (same family; an IPv4-mapped IPv6 address matches its IPv4 CIDR). */
export function inCidr(addr: string, cidr: string, prefix: number): boolean {
  let a = addrBytes(addr);
  const c = addrBytes(cidr);
  if (!a || !c) return false;
  if (a.length === 16 && c.length === 4) {
    if (!a.slice(0, 12).every((v, i) => v === (i === 10 || i === 11 ? 0xff : 0))) return false;
    a = a.slice(12);
  }
  if (a.length !== c.length) return false;
  const full = Math.floor(prefix / 8);
  const rest = prefix % 8;
  for (let i = 0; i < full; i += 1) if (a[i] !== c[i]) return false;
  if (rest === 0) return true;
  const mask = (0xff << (8 - rest)) & 0xff;
  return (a[full]! & mask) === (c[full]! & mask);
}

/**
 * May this attempt reach `addr` for `host`? Public addresses always; a LAN
 * address only when the hostname or the address itself is allowlisted;
 * everything else blocked (loopback/link-local/metadata/reserved included,
 * allowlist or not).
 */
export function isAddressAllowed(host: string, addr: string, opts?: PinnedTransportOptions): boolean {
  if (isAlwaysBlockedAddress(addr)) return false; // metadata/link-local: allowlist or not
  if (!isBlockedAddress(addr)) return true;
  if (!isLanAddress(addr)) return false;
  const entries = opts?.allowPrivateHosts ?? [];
  const h = host.toLowerCase().replace(/\.$/, "");
  for (const raw of entries) {
    const e = parseAllowlistEntry(raw);
    if (!e) continue;
    if ("host" in e) {
      if (e.host === h || e.host === addr.toLowerCase()) return true;
    } else if (inCidr(addr, e.cidr, e.prefix)) return true;
  }
  return false;
}

/** True when the hostname itself is named on the allowlist (the .local/.internal gate). */
function hostAllowlisted(host: string, opts?: PinnedTransportOptions): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return (opts?.allowPrivateHosts ?? []).some((raw) => {
    const e = parseAllowlistEntry(raw);
    return e !== null && "host" in e && e.host === h;
  });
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
export interface PinnedUrlOptions extends PinnedTransportOptions {
  /** Allow plain http (on-prem OTel collector). Default https only. */
  allowHttp?: boolean;
  /** Allow loopback/private addresses (explicit Settings opt-in). Metadata/link-local stay refused. */
  allowPrivate?: boolean;
}

export async function resolvePinnedUrl(
  raw: string, opts: PinnedUrlOptions = {},
): Promise<{ target: ResolvedWebhookUrl } | { error: string }> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { error: "not a URL" };
  }
  if (u.protocol !== "https:" && !(opts.allowHttp && u.protocol === "http:")) return { error: "https only" };
  if (u.username || u.password) return { error: "no credentials in the URL" };
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host.includes("%")) return { error: "address not allowed" };
  if (host === "metadata.google.internal") return { error: "address not allowed" };
  const literal = isIP(host);
  if (literal === 4 || literal === 6) {
    const ok = !isAlwaysBlockedAddress(host)
      && (opts.allowPrivate ? true : isAddressAllowed(host, host, opts));
    return ok
      ? { target: { url: u, host, addresses: [{ address: host, family: literal }] } }
      : { error: "address not allowed" };
  }
  if (!opts.allowPrivate && (host === "localhost" || host.endsWith(".localhost"))) {
    return { error: "address not allowed" };
  }
  // On-premise names (.local/.internal) resolve only when allowlisted by exact host
  // (or under the blanket allowPrivate opt-in); resolved addresses still pass below.
  if (!opts.allowPrivate && (host.endsWith(".local") || host.endsWith(".internal"))
      && !hostAllowlisted(host, opts)) {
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
      if ((family !== 4 && family !== 6) || isIP(a.address) !== family || isAlwaysBlockedAddress(a.address) || (!opts.allowPrivate && !isAddressAllowed(host, a.address, opts))) return { error: "address not allowed" };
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

/** Webhook profile: https, public addresses, plus admin-allowlisted LAN hosts (INT-04). */
export function resolveWebhookUrl(raw: string, opts?: PinnedTransportOptions): Promise<{ target: ResolvedWebhookUrl } | { error: string }> {
  return resolvePinnedUrl(raw, opts ?? {});
}

/** The URL is https and every address its host resolves to is public. Returns an error text, or null when it may be called. Save-time check only; delivery resolves again and pins (resolveWebhookUrl). */
export async function checkWebhookUrl(raw: string, opts?: PinnedTransportOptions): Promise<string | null> {
  const r = await resolveWebhookUrl(raw, opts);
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
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number; mtls?: PinnedMtls | null; ca?: string },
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
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number; maxResponseBytes: number; mtls?: PinnedMtls | null; ca?: string },
): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
  return pinnedHttps(target, opts, opts.maxResponseBytes);
}

/** The same pinned request returning status + response headers only (Retry-After for AUTO-01). */
/** One pinned http-or-https request (the OTel exporter profile); same pinning, redirects never followed. */
export function requestPinnedHttpOrHttps(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number; mtls?: PinnedMtls | null; ca?: string },
): Promise<number> {
  return pinnedHttps(target, opts, null).then((r) => r.status);
}

export function requestPinnedHttpsMeta(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number; mtls?: PinnedMtls | null; ca?: string },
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
  opts: { method: string; headers: Record<string, string>; body?: string | Buffer; timeoutMs?: number; mtls?: PinnedMtls | null; ca?: string },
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
    const req = (u.protocol === "http:" ? httpRequest : httpsRequest)(
      {
        protocol: u.protocol,
        hostname: host,
        port: u.port ? Number(u.port) : 443,
        path: `${u.pathname}${u.search}`,
        method: opts.method,
        agent: false,
        servername: u.protocol === "https:" && !isIP(host) ? host : undefined,
        rejectUnauthorized: true,
        // mTLS (INT-04 on-premise): present the sealed client certificate; a private CA
        // is added to verification, never a substitute for it.
        ...(opts.mtls ? { cert: opts.mtls.cert, key: opts.mtls.key } : {}),
        ...((opts.mtls?.ca ?? opts.ca) ? { ca: [...rootCertificates, (opts.mtls?.ca ?? opts.ca)!] } : {}),
        lookup: pinnedLookup(addresses) as unknown as LookupFunction,
        signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
        headers: {
          "user-agent": "app-outbound/1.0",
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
