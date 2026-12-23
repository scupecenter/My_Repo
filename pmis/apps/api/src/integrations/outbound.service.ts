import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { createHmac, randomUUID } from "node:crypto";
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
import { SelfHealingService } from "./self-healing/self-healing.service";
import { adaptiveBackoffSeconds, permanentFailureKind, selfHealingSettings } from "./self-healing/suppression";
import { outboundArchiveSchema, outboundChannelKeySchema, outboundChannelSchema, outboundCustomChannelSchema, outboundDestinationSchema, outboundEnabledPutSchema, outboundReasonSchema } from "./outbound.schema";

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
): Promise<{ status: number; body: Buffer; headers: Record<string, string> }> {
  return pinnedHttps(target, opts, opts.maxResponseBytes);
}

/** The same pinned request returning status + response headers only (Retry-After for AUTO-01). */
export function requestPinnedHttpsMeta(
  target: ResolvedWebhookUrl,
  opts: { method: string; headers: Record<string, string>; body?: string; timeoutMs?: number },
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
  opts: { method: string; headers: Record<string, string>; body?: string; timeoutMs?: number },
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

/** HMAC-SHA256 over `<timestamp>.<body>`, hex. The receiver recomputes it with the shared secret. */
export function signPayload(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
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
    @Optional() private readonly selfHealing?: SelfHealingService,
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

  /** GET /settings/integrations/outbound/deliveries */
  async deliveries(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT admin_outbound_deliveries(100::int) AS j`;
    return { items: r[0]!.j };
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
  /** Circuit settings for outbound destinations/channels: integrations.global.circuit (99994). */
  private async circuitCfg(): Promise<Record<string, unknown>> {
    try {
      const rows = await this.db.client.$queryRaw<{ v: Record<string, unknown> | null }[]>(
        Prisma.sql`SELECT value -> 'circuit' AS v FROM settings WHERE key = 'integrations.global'`);
      return rows[0]?.v ?? {};
    } catch { return {}; }
  }

  private async circuitGate(key: string, cfg: Record<string, unknown>): Promise<{ allowed: boolean; retryAfter: number }> {
    try {
      const rows = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("outbound_send"));
        return tx.$queryRaw<{ j: { allowed?: boolean; retry_after_seconds?: number } }[]>(
          Prisma.sql`SELECT integration_circuit_allow(${key}::text, ${JSON.stringify(cfg)}::jsonb) AS j`);
      });
      const j = rows[0]?.j ?? {};
      return { allowed: j.allowed === true, retryAfter: Number(j.retry_after_seconds ?? 60) };
    } catch { return { allowed: true, retryAfter: 0 }; }
  }

  private async circuitRecord(key: string, cfg: Record<string, unknown>, ok: boolean, error: string | null): Promise<void> {
    await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext("outbound_send"));
      await tx.$queryRaw(Prisma.sql`SELECT integration_circuit_record(${key}::text, ${JSON.stringify(cfg)}::jsonb, ${ok}::boolean, ${error}::text) AS j`);
    }).catch((e) => this.log.warn(`circuit record failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`));
  }

  private async circuitDefer(id: string, retryAfter: number): Promise<void> {
    await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext("outbound_send"));
      await tx.$queryRaw(Prisma.sql`SELECT integration_circuit_defer('outbound'::text, ${id}::uuid, ${retryAfter}::int) AS j`);
    }).catch((e) => this.log.warn(`circuit defer failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`));
  }

  /** Adaptive 429/503 defer (AUTO-01): settings-bounded Retry-After/exponential delay. */
  private async deferAdaptive(id: string, retryAfterSeconds: number | null): Promise<boolean> {
    try {
      const rows = await this.db.client.$queryRaw<{ v: Record<string, unknown> | null }[]>(
        Prisma.sql`SELECT value AS v FROM settings WHERE key = 'integrations.self_healing'`);
      const cfg = selfHealingSettings(rows[0]?.v ?? {});
      if (!cfg.enabled || !cfg.adaptive_backoff) return false;
      const seconds = adaptiveBackoffSeconds(cfg, 1, retryAfterSeconds, id);
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("outbound_send"));
        await tx.$queryRaw(Prisma.sql`SELECT outbound_defer_adaptive(${id}::uuid, ${seconds}::int, 'rate_limited'::text) AS j`);
      });
      return true;
    } catch {
      return false;
    }
  }

  /** One circuit-gated pass over claimed deliveries (99994): gate per key, defer while the circuit is open, send, record the outcome, mark. Shared by the webhook and channel drains so the gate/record/mark order exists once. */
  private async drainClaimed<D extends { id: string }, R extends { ok: boolean; error?: string | null; http?: number | null; retryAfterSeconds?: number }>(
    claimed: D[],
    gateKey: (d: D) => string,
    send: (d: D) => Promise<R>,
    mark: (d: D, r: R) => Promise<void>,
    markFailLabel: string,
    identityOf?: (d: D) => { channel: string; identity: string },
  ): Promise<{ sent: number; failed: number }> {
    const out = { sent: 0, failed: 0 };
    const cfg = await this.circuitCfg();
    for (const d of claimed) {
      const key = gateKey(d);
      // 03: claim-time suppression check (the enqueue trigger is the first
      // line; a recipient suppressed after queueing never sends).
      const ident = identityOf?.(d);
      if (ident && this.selfHealing
          && await this.selfHealing.isSuppressed("outbound_send", ident.channel, ident.identity)) {
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext("outbound_send"));
          await tx.$queryRaw(Prisma.sql`SELECT outbound_mark_suppressed(${d.id}::uuid) AS j`);
        }).catch(() => undefined);
        out.failed++;
        continue;
      }
      const gate = await this.circuitGate(key, cfg);
      if (!gate.allowed) { await this.circuitDefer(d.id, gate.retryAfter); continue; }
      const r = await send(d);
      // AUTO-01: a 429/503 carrying a provider Retry-After defers by
      // that bounded delay without burning the attempt. Without a
      // Retry-After the normal channel backoff and max_attempts apply,
      // so a persistently failing recipient still ends dead.
      if (!r.ok && (r.http === 429 || r.http === 503) && r.retryAfterSeconds != null) {
        const healed = await this.deferAdaptive(d.id, r.retryAfterSeconds);
        if (healed) { out.failed++; continue; }
      }
      // 03: a permanent recipient failure feeds the unified suppression list.
      if (!r.ok && ident && this.selfHealing) {
        const kind = permanentFailureKind(ident.channel, r.http ?? null);
        if (kind) {
          await this.selfHealing.recordSendFailure("outbound_send", ident.channel, ident.identity,
            kind, ident.channel, r.error ?? `HTTP ${r.http}`, d.id);
        }
      }
      await this.circuitRecord(key, cfg, r.ok, r.error ?? null);
      try {
        await mark(d, r);
      } catch (e) {
        this.log.warn(`${markFailLabel}: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
      }
      if (r.ok) out.sent++;
      else out.failed++;
    }
    return out;
  }

  processQueue(): Promise<{ claimed: number; sent: number; failed: number }> {
    if (this.busy) return this.busy as Promise<{ claimed: number; sent: number; failed: number }>;
    const p = (async () => {
      // Automated dead-letter requeue (99994), audited + alerted in the door.
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("outbound_send"));
        await tx.$queryRaw(Prisma.sql`SELECT outbound_deadletter_auto() AS n`);
      }).catch((e) => this.log.warn(`dead-letter sweep failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`));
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
    const drained = await this.drainClaimed(claimed, (d) => `channel:${d.channel}`, (d) => this.sendOne(d), async (d, r) => {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("outbound_send"));
        // The function returns void: $executeRaw, not $queryRaw (a void column cannot be read back, and the throw rolled the mark back).
        await tx.$executeRaw(Prisma.sql`SELECT outbound_mark_channel(${d.id}::uuid, ${r.ok}::boolean, ${r.retry}::boolean, ${r.id ?? null}::text, ${r.http ?? null}::int, ${r.error ?? null}::text)`);
      });
    }, "channel mark failed", (d) => ({ channel: d.channel, identity: d.target }));
    out.sent = drained.sent;
    out.failed = drained.failed;
    await this.runs.finish(run, out.failed > 0 && out.sent === 0 ? "failed" : "ok", out.claimed, out.failed > 0 ? `${out.failed} message(s) not delivered` : null, { sent: out.sent, failed: out.failed, kind: "channels" });
    return out;
  }

  /** One attempt through the adapter of the channel. Never throws; the key is read here and goes nowhere but the adapter. */
  private async sendOne(d: { id: string; channel: string; target: string; payload: Record<string, unknown>; provider?: string; sender: string; secret_enc: string | null; templates: Record<string, unknown>; definition?: Record<string, unknown> | null }): Promise<{ ok: boolean; retry: boolean; id?: string; http?: number; error?: string; retryAfterSeconds?: number }> {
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
  private async sendCustom(d: { id: string; channel: string; target: string; payload: Record<string, unknown>; sender: string; secret_enc: string | null; templates: Record<string, unknown>; definition?: Record<string, unknown> | null }): Promise<{ ok: boolean; retry: boolean; id?: string; http?: number; error?: string; retryAfterSeconds?: number }> {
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
    const meta = await requestPinnedHttpsMeta(resolved.target, { method: req.method, headers: req.headers, body: req.body });
    const c = classify(meta.status);
    return c.ok ? { ok: true, retry: false, http: meta.status }
      : { ok: false, retry: c.retry, http: meta.status, error: `HTTP ${meta.status}`, retryAfterSeconds: retryAfterOf(meta.headers) };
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
    const drained = await this.drainClaimed(claimed, (d) => `outbound:${d.destination_id}`, (d) => this.post(d), async (d, r) => {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext("outbound_send"));
        await tx.$queryRaw(Prisma.sql`SELECT outbound_mark(${d.id}::uuid, ${r.ok}::boolean, ${r.http}::int, ${r.error}::text)`);
      });
    }, "outbound mark failed", (d) => ({
      channel: d.kind === "chat" ? "chat" : "webhook", identity: d.destination_id,
    }));
    out.sent = drained.sent;
    out.failed = drained.failed;
    await this.runs.finish(run, out.failed > 0 && out.sent === 0 ? "failed" : "ok", out.claimed, out.failed > 0 ? `${out.failed} webhook(s) not delivered` : null, { sent: out.sent, failed: out.failed });
    return out;
  }

  /** One attempt. Never throws. The URL is resolved again here and the connection is pinned to the validated addresses (the DNS answer may have changed, and must not change again between check and connect); redirects are not followed. */
  private async post(d: { destination_id: string; url: string; secret_enc: string; payload: unknown; kind?: string }): Promise<{ ok: boolean; http: number | null; error: string | null; retryAfterSeconds?: number }> {
    try {
      if (d.kind === "chat") return await this.postChat(d);
      const resolved = await resolveWebhookUrl(d.url);
      if ("error" in resolved) return { ok: false, http: null, error: resolved.error };
      const secret = decryptSecret(this.key(), d.destination_id, d.secret_enc).toString("utf8");
      const body = JSON.stringify(d.payload);
      const ts = String(Math.floor(Date.now() / 1000));
      const signature = `sha256=${signPayload(secret, ts, body)}`;
      const meta = await requestPinnedHttpsMeta(resolved.target, {
        method: "POST",
        headers: { "content-type": "application/json", "x-sham-timestamp": ts, "x-sham-signature": signature },
        body,
      });
      return meta.status >= 200 && meta.status < 300 ? { ok: true, http: meta.status, error: null }
        : { ok: false, http: meta.status, error: `HTTP ${meta.status}`, retryAfterSeconds: retryAfterOf(meta.headers) };
    } catch (e) {
      const timedOut = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
      return { ok: false, http: null, error: timedOut ? "timeout" : "request failed" };
    }
  }

  /** Slack or Teams incoming webhook: the message is the in-app notice title only. The URL is the decrypted secret; it is checked again and never logged. */
  private async postChat(d: { destination_id: string; secret_enc: string; payload: unknown }): Promise<{ ok: boolean; http: number | null; error: string | null; retryAfterSeconds?: number }> {
    const url = decryptSecret(this.key(), d.destination_id, d.secret_enc).toString("utf8");
    const problem = chatUrlProblem(url);
    if (problem) return { ok: false, http: null, error: problem };
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return { ok: false, http: null, error: resolved.error };
    const title = String((d.payload as { title?: unknown } | null)?.title ?? "").slice(0, 300);
    const meta = await requestPinnedHttpsMeta(resolved.target, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: title }),
    });
    return meta.status >= 200 && meta.status < 300 ? { ok: true, http: meta.status, error: null }
      : { ok: false, http: meta.status, error: `HTTP ${meta.status}`, retryAfterSeconds: retryAfterOf(meta.headers) };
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
