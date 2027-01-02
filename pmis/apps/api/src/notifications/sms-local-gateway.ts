/**
 * SMS local gateway mode (row 7): an explicit Settings opt-in that lets the
 * SMS channel post to a gateway on the customer's own network over plain
 * http. This is the one deliberate exception to the https-only outbound
 * rule, and it is narrow by construction:
 *
 *   - the mode exists only when the admin selects provider `local_http`
 *     AND saves a local-gateway definition with `enabled: true`;
 *   - the endpoint host and port must match an exact allowlist entry the
 *     admin entered (no wildcards, no suffix matching);
 *   - the host must be a private or loopback address (or a name that
 *     resolves only to such addresses) — a public host is refused here and
 *     belongs on a normal https provider;
 *   - cloud metadata addresses and names are refused unconditionally,
 *     even if allowlisted;
 *   - resolution happens once and the socket is pinned to the validated
 *     addresses (the pinned-https lookup), so DNS cannot rebind the
 *     request elsewhere between check and connect;
 *   - redirects are never followed, the reply is capped, and the sealed
 *     key travels only in the Authorization header.
 *
 * Saving the definition is audited in the database door
 * (`admin_save_sms_local_gateway`); every send lands in the outbound
 * delivery log through the normal channel mark.
 */
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { pinnedLookup, type PinnedAddress } from "../integrations/pinned-https";
import { classify, type SendInput, type SendResult, type SmsLocalGatewayConfig } from "./channel-registry";

export type { SmsLocalGatewayConfig };

const METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "instance-data",
]);
const METADATA_ADDRESSES = new Set([
  "169.254.169.254", // cloud metadata (link-local)
  "169.254.170.2", // ECS task metadata
  "100.100.100.200", // Alibaba metadata
  "fd00:ec2::254", // EC2 IPv6 metadata
  "fe80::a9fe:a9fe",
]);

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

/** Private or loopback only: 10/8, 172.16/12, 192.168/16, 127/8, ::1, fc00::/7. Link-local (incl. metadata) is NOT local here. */
export function isPrivateOrLoopbackAddress(addr: string): boolean {
  const v4 = parseIpv4(addr);
  if (v4) {
    const [a, b] = v4;
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  const lower = addr.toLowerCase();
  if (lower === "::1") return true;
  // IPv4-mapped forms are judged by the embedded address.
  const mapped = /^::ffff:([0-9.]+)$/.exec(lower);
  if (mapped) return isPrivateOrLoopbackAddress(mapped[1]!);
  // Unique-local fc00::/7.
  return /^f[cd][0-9a-f]{2}:/.test(lower);
}

export function isMetadataTarget(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  return METADATA_HOSTS.has(h) || METADATA_ADDRESSES.has(h);
}

interface ParsedEndpoint {
  url: URL;
  host: string;
  port: number;
}

function parseEndpoint(raw: string): ParsedEndpoint | { error: string } {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return { error: "The local gateway endpoint is not a URL." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { error: "The local gateway endpoint is http or https." };
  if (u.username || u.password) return { error: "No credentials in the local gateway endpoint; the key is sealed separately." };
  if (u.search || u.hash) return { error: "No query or fragment in the local gateway endpoint." };
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (!host || host.includes("%")) return { error: "The local gateway host is not valid." };
  const port = u.port ? Number(u.port) : u.protocol === "https:" ? 443 : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return { error: "The local gateway port is 1 to 65535." };
  return { url: u, host, port };
}

/**
 * Settings-time validation of a local-gateway definition. Returns an error
 * text for the admin, or null when the definition may be saved. Saving is
 * still audited; sending re-validates and pins (below), so a definition
 * edited outside Settings cannot widen the exception.
 */
export function validateSmsLocalGateway(cfg: SmsLocalGatewayConfig | null | undefined): string | null {
  if (!cfg || typeof cfg !== "object") return "Enter the local gateway settings first.";
  if (cfg.enabled !== true) return "Turn the local gateway mode on explicitly, or choose a normal SMS provider.";
  if (cfg.auth !== "bearer" && cfg.auth !== "basic") return "The local gateway auth is bearer or basic.";
  if (!Array.isArray(cfg.allowlist) || cfg.allowlist.length < 1 || cfg.allowlist.length > 8) {
    return "Allowlist 1 to 8 exact host and port pairs for the local gateway.";
  }
  for (const e of cfg.allowlist) {
    if (!e || typeof e.host !== "string" || !e.host.trim() || e.host.includes("*") || e.host.includes("/")) {
      return "Each allowlist entry is one exact host (no wildcards).";
    }
    if (!Number.isInteger(e.port) || e.port < 1 || e.port > 65535) return "Each allowlist port is 1 to 65535.";
    if (isMetadataTarget(e.host)) return "A cloud metadata address can never be an SMS gateway.";
  }
  const parsed = parseEndpoint(typeof cfg.endpoint === "string" ? cfg.endpoint : "");
  if ("error" in parsed) return parsed.error;
  if (isMetadataTarget(parsed.host)) return "A cloud metadata address can never be an SMS gateway.";
  const allowed = cfg.allowlist.some(
    (e) => e.host.trim().toLowerCase().replace(/\.$/, "") === parsed.host && e.port === parsed.port,
  );
  if (!allowed) return "The endpoint host and port must match one allowlist entry exactly.";
  if (isIP(parsed.host) && !isPrivateOrLoopbackAddress(parsed.host)) {
    return "The local gateway address must be private or loopback; a public host uses a normal https provider.";
  }
  return null;
}

export type LocalGatewayResolver = (host: string) => Promise<PinnedAddress[]>;
export type LocalGatewayTransport = (
  target: { url: URL; host: string; port: number; addresses: PinnedAddress[] },
  init: { headers: Record<string, string>; body: string },
) => Promise<{ status: number; json: Record<string, unknown>; retryAfterSeconds?: number }>;

const systemResolver: LocalGatewayResolver = async (host) => {
  const all = await lookup(host, { all: true, verbatim: true });
  return all
    .filter((a) => a.family === 4 || a.family === 6)
    .map((a) => ({ address: a.address, family: a.family as 4 | 6 }));
};

/** The real transport: one request, pinned lookup, no redirects, capped reply. */
const pinnedLocalGatewayTransport: LocalGatewayTransport = (target, init) =>
  new Promise((resolve, reject) => {
    const isHttps = target.url.protocol === "https:";
    const requestFn = isHttps ? httpsRequest : httpRequest;
    const hostHeader = `${isIP(target.host) === 6 ? `[${target.host}]` : target.host}:${target.port}`;
    let settled = false;
    const done = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };
    const req = requestFn(
      {
        protocol: target.url.protocol,
        hostname: target.host,
        port: target.port,
        path: target.url.pathname,
        method: "POST",
        agent: false,
        ...(isHttps
          ? { servername: isIP(target.host) ? undefined : target.host, rejectUnauthorized: true }
          : {}),
        lookup: pinnedLookup(target.addresses) as unknown as LookupFunction,
        signal: AbortSignal.timeout(10_000),
        headers: {
          "user-agent": "workspace-outbound/1.0",
          ...init.headers,
          host: hostHeader,
          "content-length": String(Buffer.byteLength(init.body)),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > 64 * 1024) {
            res.destroy();
            req.destroy();
            done(() => reject(new Error("response too large")));
            return;
          }
          chunks.push(chunk);
        });
        res.on("error", (e) => done(() => reject(e)));
        res.on("end", () => {
          let json: Record<string, unknown> = {};
          try {
            const j = JSON.parse(Buffer.concat(chunks, total).toString("utf8")) as unknown;
            if (j && typeof j === "object") json = j as Record<string, unknown>;
          } catch {
            json = {};
          }
          const retryAfter = res.headers["retry-after"];
          done(() =>
            resolve({
              status: res.statusCode ?? 0,
              json,
              retryAfterSeconds:
                typeof retryAfter === "string" && /^[0-9]{1,7}$/.test(retryAfter.trim())
                  ? Math.min(Number(retryAfter.trim()), 86400)
                  : undefined,
            }),
          );
        });
      },
    );
    req.on("error", (e) => done(() => reject(e)));
    req.end(init.body);
  });

/**
 * One send through the local gateway: re-validate, resolve once, refuse
 * any non-private or metadata address, then post {from,to,text} pinned to
 * the validated addresses. The key never appears in an error text.
 */
export async function sendViaSmsLocalGateway(
  m: SendInput,
  sender: string,
  cfg: SmsLocalGatewayConfig | null | undefined,
  secret: string,
  deps: { resolve?: LocalGatewayResolver; transport?: LocalGatewayTransport } = {},
): Promise<SendResult> {
  const bad = validateSmsLocalGateway(cfg);
  if (bad) return { ok: false, retry: false, error: "local gateway not valid" };
  const parsed = parseEndpoint(cfg!.endpoint) as ParsedEndpoint;
  let addresses: PinnedAddress[];
  const literal = isIP(parsed.host);
  if (literal === 4 || literal === 6) {
    addresses = [{ address: parsed.host, family: literal }];
  } else {
    try {
      addresses = await (deps.resolve ?? systemResolver)(parsed.host);
    } catch {
      return { ok: false, retry: true, error: "local gateway host not found" };
    }
  }
  if (
    addresses.length === 0 ||
    addresses.some((a) => isMetadataTarget(a.address) || !isPrivateOrLoopbackAddress(a.address))
  ) {
    return { ok: false, retry: false, error: "local gateway address not allowed" };
  }
  const authorization =
    cfg!.auth === "basic"
      ? `Basic ${Buffer.from(secret, "utf8").toString("base64")}`
      : `Bearer ${secret}`;
  try {
    const r = await (deps.transport ?? pinnedLocalGatewayTransport)(
      { url: parsed.url, host: parsed.host, port: parsed.port, addresses },
      {
        headers: { "content-type": "application/json", authorization, "idempotency-key": m.key },
        body: JSON.stringify({ from: sender, to: m.to, text: m.text }),
      },
    );
    const c = classify(r.status);
    const id =
      typeof r.json.id === "string" ? r.json.id
      : typeof r.json.message_id === "string" ? r.json.message_id
      : undefined;
    return c.ok
      ? { ok: true, retry: false, http: r.status, id }
      : { ok: false, retry: c.retry, http: r.status, error: `HTTP ${r.status}`, retryAfterSeconds: r.retryAfterSeconds };
  } catch (e) {
    return {
      ok: false,
      retry: true,
      error: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "request failed",
    };
  }
}
