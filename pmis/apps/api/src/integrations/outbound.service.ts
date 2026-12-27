import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { decryptSecret, encryptSecret, parseEncKey } from "../common/totp";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { applyContext, jobContext } from "../common/context";
import { JobRunsService } from "../jobs/job-runs.service";
import { gated } from "../jobs/job-gate";
import { AdapterRegistry, createAdapters, CUSTOM_KEY, registerAdaptersIntoCenter } from "./channels";
import { classify, recipientOk, renderMessage, type MessengerChannelKey } from "../notifications/channel-registry";
import { buildCustomRequest, validateCustomChannel, type CustomChannelDefinition } from "../notifications/custom-channel";
import { validateSmsConfig, validateSmsSecret } from "../notifications/sms.adapter";
import { outboundArchiveSchema, outboundChannelKeySchema, outboundChannelSchema, outboundCustomChannelSchema, outboundDestinationSchema, outboundEnabledPutSchema, outboundReasonSchema } from "./outbound.schema";
import { activationProof, activationProofValid, proofFingerprint, ACTIVATION_PROOF_TTL_MS, connectorPackage } from "./framework/connector-package";

const EVERY_MS = 30_000;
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
  opts: { method: string; headers: Record<string, string>; body?: string; timeoutMs?: number },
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
  opts: { method: string; headers: Record<string, string>; body?: string; timeoutMs?: number; maxResponseBytes: number },
): Promise<{ status: number; body: Buffer }> {
  return pinnedHttps(target, opts, opts.maxResponseBytes);
}

function pinnedHttps(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string; timeoutMs?: number },
  maxResponseBytes: number | null,
): Promise<{ status: number; body: Buffer }> {
  const { url: u, host, addresses } = target;
  const body = opts.body ?? "";
  const hostHeader = `${isIP(host) === 6 ? `[${host}]` : host}${u.port ? `:${u.port}` : ""}`;
  return new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (!settled) {
        settled = true;
        fn();
      }
    };
    const req = httpsRequest(
      {
        protocol: "https:",
        hostname: host,
        port: u.port ? Number(u.port) : 443,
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
        if (maxResponseBytes === null) {
          res.destroy();
          done(() => resolve({ status, body: Buffer.alloc(0) }));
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
        stream.on("end", () => done(() => resolve({ status, body: Buffer.concat(chunks, total) })));
      },
    );
    req.on("error", (e) => done(() => reject(e)));
    req.end(body);
  });
}

/** HMAC-SHA256 over `<timestamp>.<body>`, hex. Kept for callers that verify the legacy form; deliveries use signDelivery. */
export function signPayload(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/**
 * Replay expiry for outbound webhook deliveries (ARCH46-27). Every attempt carries a fresh timestamp and nonce,
 * the stable delivery id of its queue row (the receiver's dedup key: a retry of the same delivery keeps the id,
 * a new delivery never reuses one), and an HMAC-SHA256 signature over `<timestamp>.<nonce>.<delivery>.<body>`
 * so none of the three can be swapped on a captured request. A receiver must refuse a timestamp outside
 * OUTBOUND_REPLAY_WINDOW_SECONDS, verify the signature in constant time, and remember each delivery id at
 * least for the window plus the retry horizon, answering a repeat without applying it twice.
 * Receiver contract: docs/spec/outbound-webhook-replay.md.
 */
export const OUTBOUND_REPLAY_WINDOW_SECONDS = 300;

/** HMAC-SHA256 over `<timestamp>.<nonce>.<delivery>.<body>`, hex. */
export function signDelivery(secret: string, timestamp: string, nonce: string, deliveryId: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${nonce}.${deliveryId}.${body}`).digest("hex");
}

/** The signed headers of one delivery attempt. The nonce is fresh per attempt; the delivery id is stable across retries. */
export function webhookDeliveryHeaders(
  secret: string,
  deliveryId: string,
  body: string,
  nowMs: number = Date.now(),
  nonce: string = randomBytes(16).toString("hex"),
): Record<string, string> {
  const ts = String(Math.floor(nowMs / 1000));
  return {
    "x-sham-timestamp": ts,
    "x-sham-nonce": nonce,
    "x-sham-delivery": deliveryId,
    "x-sham-signature-version": "2",
    "x-sham-signature": `sha256=${signDelivery(secret, ts, nonce, deliveryId, body)}`,
  };
}

/**
 * Receiver-side check, exported so an integrating system (and the tests) verify exactly what the sender signs:
 * timestamp inside the replay window, nonce and delivery id well-formed, signature constant-time. Dedup itself
 * is the receiver's store of seen delivery ids; this proves the id it dedups on is the signed one.
 */
export function verifyDelivery(
  secret: string,
  headers: Record<string, string | undefined>,
  body: string,
  nowMs: number = Date.now(),
  windowSeconds: number = OUTBOUND_REPLAY_WINDOW_SECONDS,
): boolean {
  const ts = headers["x-sham-timestamp"];
  const nonce = headers["x-sham-nonce"];
  const deliveryId = headers["x-sham-delivery"];
  const sig = headers["x-sham-signature"];
  if (!ts || !/^[0-9]{9,12}$/.test(ts)) return false;
  if (!nonce || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) return false;
  if (!deliveryId || deliveryId.length > 128) return false;
  const w = Number.isFinite(windowSeconds) && windowSeconds >= 60 && windowSeconds <= 900 ? windowSeconds : OUTBOUND_REPLAY_WINDOW_SECONDS;
  if (Math.abs(nowMs / 1000 - Number(ts)) > w) return false;
  if (!sig || !sig.startsWith("sha256=")) return false;
  const got = Buffer.from(sig.slice(7), "utf8");
  const want = Buffer.from(signDelivery(secret, ts, nonce, deliveryId, body), "utf8");
  return got.length === want.length && timingSafeEqual(got, want);
}

interface OverviewJson {
  enabled: boolean;
  version: number;
  [k: string]: unknown;
}

/**
 * D8 (contract 0.15.475): outbound notifications to a webhook or an email address, off by default. The admin doors need admin.settings. The secret of a webhook is
 * encrypted with the existing key (AES-256-GCM, the destination id is the authenticated data) and is never returned. The worker posts the queued deliveries.
 */
@Injectable()
export class OutboundService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("outbound");
  private timer: NodeJS.Timeout | undefined;
  private busy: Promise<unknown> | null = null;
  /** the provider adapters by channel (N-063); a test replaces them with `useAdapters` */
  private adapters: AdapterRegistry = createAdapters();

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {
    registerAdaptersIntoCenter(this.adapters);
  }

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void gated(this.db, "outbound_send", () => this.processQueue()), EVERY_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.busy) await this.busy.catch(() => undefined);
  }

  useAdapters(a: AdapterRegistry): void {
    this.adapters = a;
    registerAdaptersIntoCenter(a);
  }

  private key(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest("The encryption key is not configured.");
    return k;
  }

  /** GET /settings/integrations/outbound */
  async overview(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: OverviewJson }[]>`SELECT admin_outbound_overview() AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/integrations/outbound/enabled */
  async setEnabled(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(outboundEnabledPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: OverviewJson }[]>(Prisma.sql`
      SELECT admin_save_outbound_enabled(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  /** POST (id undefined) and PUT /settings/integrations/outbound/destinations[/:id] */
  async saveDestination(_auth: AuthContext, id: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(outboundDestinationSchema, raw);
    const did = id ? parse(uuidSchema, id) : randomUUID();
    let target = b.target;
    let enc: string | null = null;
    if (b.kind === "chat") {
      // The URL is the secret: stored encrypted, shown masked. On an edit, the masked value means "keep the saved URL".
      if (id && isMaskedChatTarget(b.target)) {
        enc = null;
      } else {
        const bad = chatUrlProblem(b.target) ?? (await checkWebhookUrl(b.target));
        if (bad) throw problems.validation([{ path: "/target", code: "invalid", message: bad }]);
        enc = encryptSecret(this.key(), did, Buffer.from(b.target, "utf8"));
        target = maskChatUrl(b.target);
      }
    } else if (b.kind === "webhook") {
      if (!b.target.startsWith("https://")) throw problems.validation([{ path: "/target", code: "invalid", message: "An https URL." }]);
      const bad = await checkWebhookUrl(b.target);
      if (bad) throw problems.validation([{ path: "/target", code: "invalid", message: bad }]);
      enc = b.secret ? encryptSecret(this.key(), did, Buffer.from(b.secret, "utf8")) : null;
    }
    if (b.active && (b.kind === "webhook" || b.kind === "chat" || CUSTOM_KEY.test(b.kind))) {
      // Test-fingerprint gate (packages 6 Custom / 9 Webhooks): activating, or changing
      // target/events/secret while on, needs a recent successful Test Connection
      // of exactly this destination. The proof is bound to the sealed secret, so
      // rotating the secret invalidates it; an unchanged already-active save
      // (label only) needs no new test. Create OFF, test, then activate.
      const stored = id ? (await this.db.tx.$queryRaw<{ j: { kind: string; target: string; events: string[]; active: boolean; secret_enc: string | null } }[]>(Prisma.sql`
        SELECT admin_outbound_destination_test_target(${did}::uuid) AS j`))[0]!.j : null;
      const effectiveEnc = enc ?? stored?.secret_enc ?? "";
      const changed = !stored || !stored.active || stored.kind !== b.kind || stored.target !== target
        || JSON.stringify([...stored.events].sort()) !== JSON.stringify([...b.events].sort())
        || effectiveEnc !== (stored.secret_enc ?? "");
      const gateConfig = { id: did, kind: b.kind, target, events: [...b.events].sort() };
      if (changed && !activationProofValid(this.key(), b.activation_proof, b.kind, gateConfig, effectiveEnc)) {
        throw problems.validation([{ path: "/active", code: "invalid",
          message: "Test this destination successfully before activating it. Save it off, run Test Connection, then activate within 10 minutes without changing target, events or secret." }]);
      }
    }
    const r = await this.db.tx.$queryRaw<{ j: OverviewJson }[]>(Prisma.sql`
      SELECT admin_save_outbound_destination(${did}::uuid, ${b.kind}::text, ${b.label}::text, ${target}::text, ${enc}::text,
        ${b.events}::text[], ${b.active}::boolean, ${b.reason}::text, ${b.registers}::text[]) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/outbound/destinations/:id/archive */
  async archive(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const did = parse(uuidSchema, id);
    const b = parse(outboundArchiveSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: OverviewJson }[]>(Prisma.sql`
      SELECT admin_archive_outbound_destination(${did}::uuid, ${b.archived}::boolean, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** GET /settings/integrations/outbound/deliveries?limit=&cursor= (cursor pagination inbound, deduped by id). */
  async deliveries(auth: AuthContext, limitRaw?: string, cursor?: string) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const limit = Math.min(200, Math.max(1, Number(limitRaw) || 100));
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_outbound_deliveries_page(${limit}::int, ${cursor ?? null}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/outbound/destinations/:id/test-connection: synchronous
   *  pinned-SSRF test post through the saved destination (works while OFF); on success
   *  returns the test-fingerprint proof activation requires. Secret never returned. */
  async testConnection(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const did = parse(uuidSchema, id);
    const b = parse(outboundReasonSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: { kind: string; target: string; events: string[]; secret_enc: string | null } }[]>(Prisma.sql`
      SELECT admin_outbound_destination_test_target(${did}::uuid) AS j`);
    const t = rows[0]!.j;
    let error: string | null = null;
    if (CUSTOM_KEY.test(t.kind)) {
      // Package 6: the test is a real send through the admin-defined channel
      // (endpoint, auth, payload template, sealed secret), pinned like a webhook;
      // the destination target is the recipient, never the endpoint.
      const ch = (await this.db.tx.$queryRaw<{ j: { definition: CustomChannelDefinition; secret_enc: string | null } }[]>(Prisma.sql`
        SELECT admin_custom_channel_test_target(${t.kind}::text) AS j`))[0]!.j;
      const def = ch.definition;
      const errs = validateCustomChannel(def);
      if (errs.length || def.key !== t.kind) error = "definition not valid";
      else if (def.auth !== "none" && !ch.secret_enc) error = "no key";
      else {
        const secret = ch.secret_enc
          ? decryptSecret(this.key(), `outbound-channel:${t.kind}`, ch.secret_enc).toString("utf8") : "";
        const req = buildCustomRequest(def, {
          to: t.target, text: "Test connection", key: did, title: "Test connection",
          event: "test", link: "", at: new Date().toISOString(),
        }, secret);
        const bad = await checkWebhookUrl(req.url);
        if (bad) error = `provider URL refused: ${bad}`;
        else {
          const resolved = await resolveWebhookUrl(req.url);
          if ("error" in resolved) error = resolved.error;
          else {
            try {
              const status = await requestPinnedHttps(resolved.target,
                { method: req.method, headers: req.headers, body: req.body });
              if (status < 200 || status >= 300) error = `provider answered ${status}`;
            } catch { error = "provider request failed"; }
          }
        }
      }
    } else if (t.kind === "webhook" || t.kind === "chat") {
      const url = t.kind === "chat" && t.secret_enc
        ? decryptSecret(this.key(), did, t.secret_enc).toString("utf8") : t.target;
      const bad = await checkWebhookUrl(url);
      if (bad) error = `provider URL refused: ${bad}`;
      else {
        const secret = t.kind === "webhook" && t.secret_enc
          ? decryptSecret(this.key(), did, t.secret_enc).toString("utf8") : "";
        const body = JSON.stringify({ event: "test", title: "Test connection", at: new Date().toISOString() });
        const headers: Record<string, string> = { "content-type": "application/json",
          ...(secret ? webhookDeliveryHeaders(secret, randomUUID(), body) : {}) };
        const res = await this.postGuardedForTest(url, headers, body);
        if (!res.ok) error = res.error;
      }
    } else {
      error = "Test Connection is available for webhook, chat and custom destinations.";
    }
    if (error) return { ok: false, detail: error, fingerprint: null, activation_proof: null };
    const exp = Date.now() + ACTIVATION_PROOF_TTL_MS;
    const proof = activationProof(this.key(), t.kind,
      { id: did, kind: t.kind, target: t.target, events: [...t.events].sort() }, t.secret_enc ?? "", exp);
    return { ok: true, detail: "The provider accepted the test post.", fingerprint: proofFingerprint(proof),
      activation_proof: proof, activation_proof_expires_at: new Date(exp).toISOString(), reason: b.reason };
  }

  private async postGuardedForTest(url: string, headers: Record<string, string>, body: string): Promise<{ ok: boolean; error: string | null }> {
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return { ok: false, error: resolved.error };
    try {
      const status = await requestPinnedHttps(resolved.target, { method: "POST", headers, body });
      return status >= 200 && status < 300 ? { ok: true, error: null } : { ok: false, error: `provider answered ${status}` };
    } catch { return { ok: false, error: "provider request failed" }; }
  }

  /** DELETE destination (full-delete lifecycle): deliveries + destination + sealed secret
   *  removed in one audited door; audit history stays. */
  async deleteDestination(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const did = parse(uuidSchema, id);
    const b = parse(outboundReasonSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_delete_outbound_destination(${did}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** DELETE custom channel (full-delete lifecycle): definition + sealed secret removed. */
  async deleteCustomChannel(_auth: AuthContext, key: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const ck = parse(outboundChannelKeySchema, key);
    if (!CUSTOM_KEY.test(ck)) throw problems.validation([{ path: "/key", code: "invalid", message: "Only a custom channel can be deleted this way." }]);
    const b = parse(outboundReasonSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_delete_custom_channel(${ck}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/outbound/channels/:key/test-connection: a real
   *  pinned send through the saved custom definition while OFF; on success the
   *  fingerprint proof enabling the channel requires. Secret never returned. */
  async testCustomChannel(_auth: AuthContext, key: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const ck = parse(outboundChannelKeySchema, key);
    if (!CUSTOM_KEY.test(ck)) throw problems.validation([{ path: "/key", code: "invalid", message: "Only a custom channel can be tested this way." }]);
    parse(outboundReasonSchema, raw);
    const ch = (await this.db.tx.$queryRaw<{ j: { definition: CustomChannelDefinition; sender: string; templates: Record<string, unknown>; secret_enc: string | null } }[]>(Prisma.sql`
      SELECT admin_custom_channel_test_target(${ck}::text) AS j`))[0]!.j;
    const def = ch.definition;
    const errs = validateCustomChannel(def);
    if (errs.length || def.key !== ck) return { ok: false, detail: "definition not valid", fingerprint: null, activation_proof: null };
    if (def.auth !== "none" && !ch.secret_enc) return { ok: false, detail: "no key", fingerprint: null, activation_proof: null };
    const secret = ch.secret_enc
      ? decryptSecret(this.key(), `outbound-channel:${ck}`, ch.secret_enc).toString("utf8") : "";
    const req = buildCustomRequest(def, {
      to: def.sender || "test", text: "Test connection", key: ck, title: "Test connection",
      event: "test", link: "", at: new Date().toISOString(),
    }, secret);
    const bad = await checkWebhookUrl(req.url);
    if (bad) return { ok: false, detail: `provider URL refused: ${bad}`, fingerprint: null, activation_proof: null };
    const resolved = await resolveWebhookUrl(req.url);
    if ("error" in resolved) return { ok: false, detail: resolved.error, fingerprint: null, activation_proof: null };
    let status = 0;
    try {
      status = await requestPinnedHttps(resolved.target, { method: req.method, headers: req.headers, body: req.body });
    } catch { return { ok: false, detail: "provider request failed", fingerprint: null, activation_proof: null }; }
    if (status < 200 || status >= 300) return { ok: false, detail: `provider answered ${status}`, fingerprint: null, activation_proof: null };
    const exp = Date.now() + ACTIVATION_PROOF_TTL_MS;
    const proof = activationProof(this.key(), ck,
      { channel: ck, definition: def as unknown as Record<string, unknown>, sender: ch.sender, templates: ch.templates },
      ch.secret_enc ?? "", exp);
    return { ok: true, detail: "The provider accepted the test post.", fingerprint: proofFingerprint(proof),
      activation_proof: proof, activation_proof_expires_at: new Date(exp).toISOString() };
  }

  /** Unified catalogue entries for packages 6/9 (ar/en, OFF, sealed fields). */
  connectorCatalogue() {
    return [connectorPackage("custom"), connectorPackage("webhooks")];
  }

  /** GET /settings/integrations/outbound/channels */
  async channels(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT admin_outbound_channels() AS j`;
    return r[0]!.j;
  }

  /** POST /settings/integrations/outbound/channels/custom (9627): add one admin-defined channel from settings, created OFF; the secret is sealed write-only. */
  async addCustomChannel(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(outboundCustomChannelSchema, raw);
    const definition = { ...b.definition, enabled: false } as CustomChannelDefinition;
    const errs = validateCustomChannel(definition);
    if (b.definition.auth !== "none" && !b.secret) errs.push("/secret: enter the key of the provider.");
    const badUrl = await checkWebhookUrl(b.definition.endpoint);
    if (badUrl) errs.push(`/endpoint: ${badUrl}.`);
    if (errs.length) throw problems.validation(errs.map((e) => { const i = e.indexOf(":"); return { path: e.slice(0, i), code: "invalid", message: e.slice(i + 2) }; }));
    const enc = b.secret ? encryptSecret(this.key(), `outbound-channel:${b.definition.key}`, Buffer.from(b.secret, "utf8")) : null;
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_add_custom_channel(${JSON.stringify(definition)}::jsonb, ${enc}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/integrations/outbound/channels/:key. The provider key is encrypted with the existing key (AES-256-GCM, the channel is the authenticated data) and never returned. */
  async saveChannel(_auth: AuthContext, key: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const ck = parse(outboundChannelKeySchema, key);
    const b = parse(outboundChannelSchema, raw);
    if (CUSTOM_KEY.test(ck) && b.provider !== "custom") throw problems.validation([{ path: "/provider", code: "invalid", message: "custom." }]);
    if (ck === "sms" && !["default", "twilio", "vonage"].includes(b.provider)) throw problems.validation([{ path: "/provider", code: "invalid", message: "default, twilio or vonage." }]);
    if (!CUSTOM_KEY.test(ck) && ck !== "sms" && b.provider !== "default") throw problems.validation([{ path: "/provider", code: "invalid", message: "default." }]);
    if (ck === "sms") {
      const badCfg = validateSmsConfig({ provider: b.provider, sender: b.sender, templates: b.templates, max_attempts: b.max_attempts, backoff_minutes: b.backoff_minutes });
      if (badCfg) throw problems.validation([{ path: "/provider", code: "invalid", message: badCfg }]);
    }
    if (b.secret && !CUSTOM_KEY.test(ck)) {
      const bad = ck === "sms" ? validateSmsSecret(b.provider, b.secret) : this.adapters[ck as MessengerChannelKey].validateSecret(b.secret);
      if (bad) throw problems.validation([{ path: "/secret", code: "invalid", message: bad }]);
    }
    const enc = b.secret ? encryptSecret(this.key(), `outbound-channel:${ck}`, Buffer.from(b.secret, "utf8")) : null;
    if (b.enabled && CUSTOM_KEY.test(ck)) {
      // Test-fingerprint gate (package 6): enabling a custom channel, or rotating
      // its secret/sender/templates while on, needs a recent successful channel
      // Test Connection bound to the definition and the sealed secret.
      const ch = (await this.db.tx.$queryRaw<{ j: { enabled: boolean; definition: CustomChannelDefinition; sender: string; templates: Record<string, unknown>; secret_enc: string | null } }[]>(Prisma.sql`
        SELECT admin_custom_channel_test_target(${ck}::text) AS j`))[0]!.j;
      const effectiveEnc = b.clear_key ? "" : (enc ?? ch.secret_enc ?? "");
      const changed = !ch.enabled || effectiveEnc !== (ch.secret_enc ?? "")
        || b.sender !== ch.sender
        || JSON.stringify(b.templates) !== JSON.stringify(ch.templates ?? {});
      const gateConfig = { channel: ck, definition: ch.definition as unknown as Record<string, unknown>,
        sender: b.sender, templates: b.templates };
      if (changed && !activationProofValid(this.key(), b.activation_proof, ck, gateConfig, effectiveEnc)) {
        throw problems.validation([{ path: "/enabled", code: "invalid",
          message: "Test this custom channel successfully before enabling it. Run Test Connection, then enable within 10 minutes without changing sender, templates or secret." }]);
      }
    }
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_save_outbound_channel(${ck}::text, ${b.enabled}::boolean, ${b.provider}::text, ${b.sender}::text, ${enc}::text, ${b.clear_key}::boolean,
        ${JSON.stringify(b.templates)}::jsonb, ${b.max_attempts}::int, ${b.backoff_minutes}::int[], ${b.reason}::text, ${b.version ?? null}::int) AS j`);
    if (b.to_recipient === undefined || CUSTOM_KEY.test(ck)) return r[0]!.j;
    const t = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_set_outbound_to_recipient(${ck}::text, ${b.to_recipient}::boolean, ${b.reason}::text) AS j`);
    return t[0]!.j;
  }

  /** POST /settings/integrations/outbound/destinations/:id/test: one test message through the real queue (refused while the channel is off). */
  async test(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const did = parse(uuidSchema, id);
    const b = parse(outboundReasonSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_outbound_test(${did}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/outbound/deliveries/:id/requeue: a dead delivery goes back to the queue. */
  async requeue(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const did = parse(uuidSchema, id);
    const b = parse(outboundReasonSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_outbound_requeue(${did}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  // ------------------------------------------------------------------ the worker
  /** Sends what is due: the webhooks, then the messenger channels. One job_runs row (`outbound_send`) per run that had something to send. Never throws. */
  processQueue(): Promise<{ claimed: number; sent: number; failed: number }> {
    if (this.busy) return this.busy as Promise<{ claimed: number; sent: number; failed: number }>;
    const p = (async () => {
      const a = await this.drain();
      const b = await this.drainChannels();
      return { claimed: a.claimed + b.claimed, sent: a.sent + b.sent, failed: a.failed + b.failed };
    })().finally(() => {
      this.busy = null;
    });
    this.busy = p;
    return p;
  }

  /** The messenger channels (N-063): claim, build the text from the template, call the adapter of the channel, mark the answer. Never throws. */
  private async drainChannels(): Promise<{ claimed: number; sent: number; failed: number }> {
    const out = { claimed: 0, sent: 0, failed: 0 };
    type Claimed = { id: string; destination_id: string; channel: string; target: string; payload: Record<string, unknown>; attempts: number; provider: string; sender: string; secret_enc: string | null; templates: Record<string, unknown>; definition: Record<string, unknown> | null };
    let claimed: Claimed[];
    try {
      claimed = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("outbound_send"));
        return tx.$queryRaw<Claimed[]>(Prisma.sql`SELECT id::text AS id, destination_id::text AS destination_id, channel, target, payload, attempts, provider, sender, secret_enc, templates, definition FROM outbound_claim_channels(10::int)`);
      });
    } catch (e) {
      this.log.warn(`channel claim failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      return out;
    }
    if (claimed.length === 0) return out;
    out.claimed = claimed.length;
    const run = await this.runs.start("outbound_send");
    for (const d of claimed) {
      const r = await this.sendOne(d);
      try {
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("outbound_send"));
          // The function returns void: $executeRaw, not $queryRaw (a void column cannot be read back, and the throw rolled the mark back).
          await tx.$executeRaw(Prisma.sql`SELECT outbound_mark_channel(${d.id}::uuid, ${r.ok}::boolean, ${r.retry}::boolean, ${r.id ?? null}::text, ${r.http ?? null}::int, ${r.error ?? null}::text)`);
        });
      } catch (e) {
        this.log.warn(`channel mark failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      }
      if (r.ok) out.sent++;
      else out.failed++;
    }
    await this.runs.finish(run, out.failed > 0 && out.sent === 0 ? "failed" : "ok", out.claimed, out.failed > 0 ? `${out.failed} message(s) not delivered` : null, { sent: out.sent, failed: out.failed, kind: "channels" });
    return out;
  }

  /** One attempt through the adapter of the channel. Never throws; the key is read here and goes nowhere but the adapter. */
  private async sendOne(d: { id: string; channel: string; target: string; payload: Record<string, unknown>; provider?: string; sender: string; secret_enc: string | null; templates: Record<string, unknown>; definition?: Record<string, unknown> | null }): Promise<{ ok: boolean; retry: boolean; id?: string; http?: number; error?: string }> {
    try {
      if (CUSTOM_KEY.test(d.channel)) return await this.sendCustom(d);
      const adapter = this.adapters[d.channel as MessengerChannelKey];
      if (!adapter) return { ok: false, retry: false, error: "no adapter" };
      if (!recipientOk(d.channel as MessengerChannelKey, d.target)) return { ok: false, retry: false, error: "recipient not valid" };
      let secret = "";
      if (d.channel !== "mock") {
        if (!d.secret_enc) return { ok: false, retry: false, error: "no key" };
        secret = decryptSecret(this.key(), `outbound-channel:${d.channel}`, d.secret_enc).toString("utf8");
      }
      const text = renderMessage(d.templates, d.payload, this.config.appBaseUrl, adapter.maxText);
      const templates: Record<string, string> = {};
      for (const [k, v] of Object.entries(d.templates ?? {})) if (typeof v === "string") templates[k] = v;
      return await adapter.send({ to: d.target, text, key: d.id },
        { provider: d.provider ?? "default", sender: d.sender, templates, max_attempts: 3, backoff_minutes: [1, 5, 30] }, secret);
    } catch (e) {
      return { ok: false, retry: true, error: e instanceof Error && e.name === "TimeoutError" ? "timeout" : "send failed" };
    }
  }

  /** One attempt through an admin-defined channel: definition from the claim, SSRF resolve+pin like a webhook, secret decrypted here only. Never throws. */
  private async sendCustom(d: { id: string; channel: string; target: string; payload: Record<string, unknown>; sender: string; secret_enc: string | null; templates: Record<string, unknown>; definition?: Record<string, unknown> | null }): Promise<{ ok: boolean; retry: boolean; id?: string; http?: number; error?: string }> {
    const def = (d.definition ?? {}) as unknown as CustomChannelDefinition;
    const errs = validateCustomChannel(def);
    if (errs.length || def.key !== d.channel) return { ok: false, retry: false, error: "definition not valid" };
    if (d.target.length < 5 || d.target.length > 100) return { ok: false, retry: false, error: "recipient not valid" };
    let secret = "";
    if (def.auth !== "none") {
      if (!d.secret_enc) return { ok: false, retry: false, error: "no key" };
      secret = decryptSecret(this.key(), `outbound-channel:${d.channel}`, d.secret_enc).toString("utf8");
    }
    const text = renderMessage(d.templates, d.payload, this.config.appBaseUrl, def.max_text);
    const req = buildCustomRequest(def, {
      to: d.target, text, key: d.id,
      title: typeof d.payload.title === "string" ? d.payload.title : text,
      event: typeof d.payload.event === "string" ? d.payload.event : "",
      link: typeof d.payload.link === "string" ? d.payload.link : "",
      at: typeof d.payload.at === "string" ? d.payload.at : "",
    }, secret);
    const resolved = await resolveWebhookUrl(req.url);
    if ("error" in resolved) return { ok: false, retry: false, error: resolved.error };
    const status = await requestPinnedHttps(resolved.target, { method: req.method, headers: req.headers, body: req.body });
    const c = classify(status);
    return c.ok ? { ok: true, retry: false, http: status } : { ok: false, retry: c.retry, http: status, error: `HTTP ${status}` };
  }

  private async drain(): Promise<{ claimed: number; sent: number; failed: number }> {
    const out = { claimed: 0, sent: 0, failed: 0 };
    let claimed: { id: string; destination_id: string; url: string; secret_enc: string; payload: unknown; kind: string }[];
    try {
      claimed = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("outbound_send"));
        return tx.$queryRaw<typeof claimed>(Prisma.sql`SELECT id::text AS id, destination_id::text AS destination_id, url, secret_enc, payload, kind FROM outbound_claim(10::int)`);
      });
    } catch (e) {
      this.log.warn(`outbound claim failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      return out;
    }
    if (claimed.length === 0) return out;
    out.claimed = claimed.length;
    const run = await this.runs.start("outbound_send");
    for (const d of claimed) {
      const r = await this.post(d);
      try {
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("outbound_send"));
          await tx.$queryRaw(Prisma.sql`SELECT outbound_mark(${d.id}::uuid, ${r.ok}::boolean, ${r.http}::int, ${r.error}::text)`);
        });
      } catch (e) {
        this.log.warn(`outbound mark failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      }
      if (r.ok) out.sent++;
      else out.failed++;
    }
    await this.runs.finish(run, out.failed > 0 && out.sent === 0 ? "failed" : "ok", out.claimed, out.failed > 0 ? `${out.failed} webhook(s) not delivered` : null, { sent: out.sent, failed: out.failed });
    return out;
  }

  /** One attempt. Never throws. The URL is resolved again here and the connection is pinned to the validated addresses (the DNS answer may have changed, and must not change again between check and connect); redirects are not followed. */
  private async post(d: { id?: string; destination_id: string; url: string; secret_enc: string; payload: unknown; kind?: string }): Promise<{ ok: boolean; http: number | null; error: string | null }> {
    try {
      if (d.kind === "chat") return await this.postChat(d);
      const resolved = await resolveWebhookUrl(d.url);
      if ("error" in resolved) return { ok: false, http: null, error: resolved.error };
      const secret = decryptSecret(this.key(), d.destination_id, d.secret_enc).toString("utf8");
      const body = JSON.stringify(d.payload);
      // Replay expiry (ARCH46-27): fresh timestamp+nonce per attempt, stable delivery id for receiver dedup,
      // signature over all three plus the body. The legacy unsigned-nonce headers are gone: a receiver that
      // still accepted them could be replayed forever.
      const headers = webhookDeliveryHeaders(secret, d.id ?? randomUUID(), body);
      const status = await requestPinnedHttps(resolved.target, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
      });
      return status >= 200 && status < 300 ? { ok: true, http: status, error: null } : { ok: false, http: status, error: `HTTP ${status}` };
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      return { ok: false, http: null, error: timedOut ? "timeout" : "request failed" };
    }
  }

  /** Slack or Teams incoming webhook: the message is the in-app notice title only. The URL is the decrypted secret; it is checked again and never logged. */
  private async postChat(d: { destination_id: string; secret_enc: string; payload: unknown }): Promise<{ ok: boolean; http: number | null; error: string | null }> {
    const url = decryptSecret(this.key(), d.destination_id, d.secret_enc).toString("utf8");
    const problem = chatUrlProblem(url);
    if (problem) return { ok: false, http: null, error: problem };
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return { ok: false, http: null, error: resolved.error };
    const title = String((d.payload as { title?: unknown } | null)?.title ?? "").slice(0, 300);
    const status = await requestPinnedHttps(resolved.target, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: title }),
    });
    return status >= 200 && status < 300 ? { ok: true, http: status, error: null } : { ok: false, http: status, error: `HTTP ${status}` };
  }
}

const CHAT_HOSTS = [/^hooks\.slack\.com$/, /\.webhook\.office\.com$/, /\.logic\.azure\.com$/, /\.environment\.api\.powerplatform\.com$/];

/** Only a Slack or Teams incoming-webhook host. Null when the URL is acceptable. */
export function chatUrlProblem(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "An https URL.";
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port) return "An https URL.";
  return CHAT_HOSTS.some((r) => r.test(u.hostname.toLowerCase())) ? null : "A Slack or Microsoft Teams incoming-webhook URL.";
}

/** What the list shows instead of the URL: the host and a masked path. */
export function maskChatUrl(raw: string): string {
  return `https://${new URL(raw).hostname.toLowerCase()}/\u2026`;
}

export function isMaskedChatTarget(t: string): boolean {
  return /^https:\/\/[^/\s]+\/\u2026$/.test(t);
}
