/**
 * Pinned HTTPS for outbound calls: resolve once, validate every address, then
 * connect only to those addresses (SSRF / DNS-rebinding defence). A leaf
 * module with no service imports, so channels and the outbound service share
 * it without an import cycle.
 */
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";

const TIMEOUT_MS = 10_000;

export function isBlockedAddress(addr: string): boolean {
  const v4 = addr.startsWith("::ffff:") ? addr.slice(7) : addr;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split(".").map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0)
    );
  }
  const l = addr.toLowerCase();
  return l === "::" || l === "::1" || l.startsWith("fc") || l.startsWith("fd") || l.startsWith("fe8") || l.startsWith("fe9") || l.startsWith("fea") || l.startsWith("feb") || l.startsWith("ff");
}

export interface PinnedAddress { address: string; family: number }
export interface ResolvedWebhookUrl { url: URL; host: string; addresses: PinnedAddress[] }

export async function resolveWebhookUrl(raw: string): Promise<{ target: ResolvedWebhookUrl } | { error: string }> {
  let u: URL;
  try { u = new URL(raw); } catch { return { error: "not a URL" }; }
  if (u.protocol !== "https:") return { error: "https only" };
  if (u.username || u.password) return { error: "no credentials in the URL" };
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || host.includes("%")) return { error: "address not allowed" };
  const literal = isIP(host);
  if (literal === 4 || literal === 6) {
    return isBlockedAddress(host) ? { error: "address not allowed" }
      : { target: { url: u, host, addresses: [{ address: host, family: literal }] } };
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return { error: "address not allowed" };
  let all: PinnedAddress[];
  try { all = await lookup(host, { all: true }); } catch { return { error: "host not found" }; }
  if (all.length === 0 || all.some((a) => isBlockedAddress(a.address))) return { error: "address not allowed" };
  return { target: { url: u, host, addresses: all } };
}

export function pinnedLookup(addresses: readonly PinnedAddress[]) {
  return (_hostname: string, options: unknown, callback: (err: Error | null, address?: string | PinnedAddress[], family?: number) => void) => {
    const opts = (options ?? {}) as { all?: boolean };
    if (opts.all) callback(null, [...addresses]);
    else callback(null, addresses[0].address, addresses[0].family);
  };
}

/**
 * Pinned request returning status + body (capped at 1 MiB). Redirects are
 * never followed; no Accept-Encoding is sent, so the body is identity-encoded.
 */
export function requestPinnedHttpsBody(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string; timeoutMs?: number },
): Promise<{ status: number; body: Buffer }> {
  const { url: u, host, addresses } = target;
  const body = opts.body ?? "";
  const hostHeader = `${isIP(host) === 6 ? `[${host}]` : host}${u.port ? `:${u.port}` : ""}`;
  return new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => { if (!settled) { settled = true; fn(); } };
    const req = httpsRequest(
      {
        protocol: "https:", hostname: host, port: u.port ? Number(u.port) : 443,
        path: `${u.pathname}${u.search}`, method: opts.method, agent: false,
        servername: isIP(host) ? undefined : host, rejectUnauthorized: true,
        lookup: pinnedLookup(addresses) as unknown as LookupFunction,
        signal: AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS),
        headers: { "user-agent": "sham-outbound/1.0", ...opts.headers, host: hostHeader,
          "content-length": String(Buffer.byteLength(body)) },
      },
      (res) => {
        const chunks: Buffer[] = []; let size = 0;
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > 1024 * 1024) { res.destroy(); done(() => reject(new Error("provider response too large"))); return; }
          chunks.push(chunk);
        });
        res.on("end", () => done(() => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) })));
        res.on("error", (e) => done(() => reject(e)));
      },
    );
    req.on("error", (e) => done(() => reject(e)));
    req.end(body);
  });
}
