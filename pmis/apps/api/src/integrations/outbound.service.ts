import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { createHmac, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { decryptSecret, encryptSecret, parseEncKey } from "../auth/totp";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { applyContext, jobContext } from "../logs/context";
import { JobRunsService } from "../logs/job-runs.service";
import { outboundArchiveSchema, outboundReasonSchema, outboundDestinationSchema, outboundEnabledPutSchema } from "./outbound.schema";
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
      out.push(parseInt(g, 16));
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
  const { url: u, host, addresses } = target;
  const body = opts.body ?? "";
  const hostHeader = `${isIP(host) === 6 ? `[${host}]` : host}${u.port ? `:${u.port}` : ""}`;
  return new Promise<number>((resolve, reject) => {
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
          "content-length": String(Buffer.byteLength(body)),
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.destroy();
        done(() => resolve(status));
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

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly runs: JobRunsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.processQueue(), EVERY_MS);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.busy) await this.busy.catch(() => undefined);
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
    if (b.active && (b.kind === "chat" || b.kind === "webhook")) {
      // Test-fingerprint gate (packages 2 Teams chat / 51 extra messaging): activating, or changing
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

  /** GET /settings/integrations/outbound/deliveries */
  async deliveries(auth: AuthContext, limitRaw?: string, cursor?: string) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const limit = Math.min(200, Math.max(1, Number(limitRaw) || 100));
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_outbound_deliveries_page(${limit}::int, ${cursor ?? null}::text) AS j`);
    return r[0]!.j;
  }

  /** Test Connection before activation (Teams chat / extra messaging): synchronous
   *  pinned-SSRF post through the saved destination while OFF; returns fingerprint proof. */
  async testConnection(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const did = parse(uuidSchema, id);
    parse(outboundReasonSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ j: { kind: string; target: string; events: string[]; secret_enc: string | null } }[]>(Prisma.sql`
      SELECT admin_outbound_destination_test_target(${did}::uuid) AS j`);
    const t = rows[0]!.j;
    if (t.kind !== "chat" && t.kind !== "webhook") {
      return { ok: false, detail: "Test Connection is available for chat and webhook destinations.", fingerprint: null, activation_proof: null };
    }
    const url = t.kind === "chat" && t.secret_enc
      ? decryptSecret(this.key(), did, t.secret_enc).toString("utf8") : t.target;
    const bad = (t.kind === "chat" ? chatUrlProblem(url) : null) ?? (await checkWebhookUrl(url));
    if (bad) return { ok: false, detail: `provider URL refused: ${bad}`, fingerprint: null, activation_proof: null };
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return { ok: false, detail: resolved.error, fingerprint: null, activation_proof: null };
    let status = 0;
    try {
      const body = JSON.stringify(t.kind === "chat" ? { text: "Test connection" } : { event: "test", title: "Test connection" });
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (t.kind === "webhook" && t.secret_enc) {
        // Signed exactly like a real delivery, so a verifying receiver accepts it.
        const ts = String(Math.floor(Date.now() / 1000));
        const secret = decryptSecret(this.key(), did, t.secret_enc).toString("utf8");
        headers["x-timestamp"] = ts;
        headers["x-signature"] = `sha256=${signPayload(secret, ts, body)}`;
      }
      status = await requestPinnedHttps(resolved.target, { method: "POST", headers, body });
    } catch { return { ok: false, detail: "provider request failed", fingerprint: null, activation_proof: null }; }
    if (status < 200 || status >= 300) return { ok: false, detail: `provider answered ${status}`, fingerprint: null, activation_proof: null };
    const exp = Date.now() + ACTIVATION_PROOF_TTL_MS;
    const proof = activationProof(this.key(), t.kind,
      { id: did, kind: t.kind, target: t.target, events: [...t.events].sort() }, t.secret_enc ?? "", exp);
    return { ok: true, detail: "The provider accepted the test post.", fingerprint: proofFingerprint(proof),
      activation_proof: proof, activation_proof_expires_at: new Date(exp).toISOString() };
  }

  /** Full-delete lifecycle: deliveries + destination + sealed secret, audited. */
  async deleteDestination(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const did = parse(uuidSchema, id);
    const b = parse(outboundReasonSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_delete_outbound_destination(${did}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** Unified catalogue entries for packages 2/3/4/51 (ar/en, OFF, sealed fields,
   *  native pagination style per provider: Graph nextLink, Zoom next_page_token,
   *  Meet nextPageToken). */
  connectorCatalogue() {
    return [connectorPackage("teams"), connectorPackage("zoom"),
      connectorPackage("google_meet"), connectorPackage("extra_messaging")];
  }

  // ------------------------------------------------------------------ the worker
  /** Posts what is due. One job_runs row (`outbound_send`) per run that had something to send. Never throws. */
  processQueue(): Promise<{ claimed: number; sent: number; failed: number }> {
    if (this.busy) return this.busy as Promise<{ claimed: number; sent: number; failed: number }>;
    const p = this.drain().finally(() => {
      this.busy = null;
    });
    this.busy = p;
    return p;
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
  private async post(d: { destination_id: string; url: string; secret_enc: string; payload: unknown; kind?: string }): Promise<{ ok: boolean; http: number | null; error: string | null }> {
    try {
      if (d.kind === "chat") return await this.postChat(d);
      const resolved = await resolveWebhookUrl(d.url);
      if ("error" in resolved) return { ok: false, http: null, error: resolved.error };
      const secret = decryptSecret(this.key(), d.destination_id, d.secret_enc).toString("utf8");
      const body = JSON.stringify(d.payload);
      const ts = String(Math.floor(Date.now() / 1000));
      const signature = `sha256=${signPayload(secret, ts, body)}`;
      const status = await requestPinnedHttps(resolved.target, {
        method: "POST",
        headers: { "content-type": "application/json", "x-sham-timestamp": ts, "x-sham-signature": signature, "x-gsdn-timestamp": ts, "x-gsdn-signature": signature },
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
    const title = String((d.payload as { title?: unknown } | null)?.title || (d.payload as { kind?: unknown } | null)?.kind || "").slice(0, 300);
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
