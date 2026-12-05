import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { createHmac, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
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
import { postGuarded } from "./net-guard";
import { outboundArchiveSchema, outboundDestinationSchema, outboundEnabledPutSchema } from "./outbound.schema";

const EVERY_MS = 30_000;
const TIMEOUT_MS = 10_000;

/**
 * True for an address a webhook must never reach: loopback, private, link-local, unspecified, multicast, carrier-grade NAT, unique-local,
 * documentation, benchmarking and the other non-global ranges. An IPv6 form that embeds an IPv4 address (mapped `::ffff:7f00:1`,
 * translated, NAT64, 6to4) is judged by the embedded address: a URL parser writes `[::ffff:127.0.0.1]` in the hex form, so the dotted
 * spelling alone is not enough. Anything that is not an address at all fails closed.
 */
export function isBlockedAddress(addr: string): boolean {
  const a = addr.toLowerCase().replace(/^\[|\]$/g, "").split("%")[0]!;
  if (isIP(a) === 4) {
    const [x, y, z] = a.split(".").map(Number) as [number, number, number];
    return (
      x === 0 || x === 10 || x === 127 || x >= 224 ||
      (x === 100 && y >= 64 && y <= 127) ||
      (x === 169 && y === 254) ||
      (x === 172 && y >= 16 && y <= 31) ||
      (x === 192 && (y === 168 || y === 0)) ||
      (x === 198 && (y === 18 || y === 19 || (y === 51 && z === 100))) ||
      (x === 203 && y === 0 && z === 113)
    );
  }
  if (isIP(a) !== 6) return true;
  const g = ipv6Groups(a);
  const embedded = (hi: number, lo: number): boolean => isBlockedAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  const head = (...want: number[]): boolean => want.every((w, i) => g[i] === w);
  if (head(0, 0, 0, 0, 0, 0xffff)) return embedded(g[6]!, g[7]!); // IPv4-mapped
  if (head(0, 0, 0, 0, 0xffff, 0)) return embedded(g[6]!, g[7]!); // IPv4-translated
  if (head(0x64, 0xff9b, 0, 0, 0, 0)) return embedded(g[6]!, g[7]!); // NAT64 well-known prefix
  if (g[0] === 0x2002) return embedded(g[1]!, g[2]!); // 6to4
  return (
    g.every((v) => v === 0) || // unspecified
    (g.slice(0, 7).every((v) => v === 0) && g[7] === 1) || // loopback
    head(0x100, 0, 0, 0) || // discard-only
    (g[0] === 0x64 && g[1] === 0xff9b && g[2] === 1) || // local-use NAT64
    (g[0] === 0x2001 && g[1]! < 0x200) || // IETF special-purpose (Teredo, benchmarking, ORCHID, ...)
    (g[0] === 0x2001 && g[1] === 0xdb8) || // documentation
    g[0] === 0x5f00 || // SRv6 segment IDs
    (g[0]! & 0xfe00) === 0xfc00 || // unique-local
    (g[0]! & 0xffc0) === 0xfe80 || // link-local
    (g[0]! & 0xff00) === 0xff00 // multicast
  );
}

/** The eight 16-bit groups of an IPv6 address, with a dotted IPv4 tail expanded. The caller has checked `isIP(addr) === 6`. */
function ipv6Groups(addr: string): number[] {
  let s = addr;
  const dot = s.lastIndexOf(":");
  if (s.includes(".")) {
    const [x, y, z, w] = s.slice(dot + 1).split(".").map(Number) as [number, number, number, number];
    s = `${s.slice(0, dot)}:${((x << 8) | y).toString(16)}:${((z << 8) | w).toString(16)}`;
  }
  const [left, right] = s.split("::") as [string, string | undefined];
  const l = left === "" ? [] : left.split(":").map((v) => parseInt(v, 16));
  const r = right === undefined || right === "" ? [] : right.split(":").map((v) => parseInt(v, 16));
  return [...l, ...Array.from({ length: 8 - l.length - r.length }, () => 0), ...r];
}

/** The URL is https and every address its host resolves to is public. Returns an error text, or null when it may be called. */
export async function checkWebhookUrl(raw: string): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return "not a URL";
  }
  if (u.protocol !== "https:") return "https only";
  if (u.username || u.password) return "no credentials in the URL";
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase().replace(/\.$/, "");
  if (isIP(host)) return isBlockedAddress(host) ? "address not allowed" : null;
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal")) return "address not allowed";
  try {
    const all = await lookup(host, { all: true });
    if (all.length === 0 || all.some((a) => isBlockedAddress(a.address))) return "address not allowed";
  } catch {
    return "host not found";
  }
  return null;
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

  /** One attempt. Never throws. The URL is checked again here (the DNS answer may have changed); redirects are not followed. */
  private async post(d: { destination_id: string; url: string; secret_enc: string; payload: unknown; kind?: string }): Promise<{ ok: boolean; http: number | null; error: string | null }> {
    try {
      if (d.kind === "chat") return await this.postChat(d);
      const bad = await checkWebhookUrl(d.url);
      if (bad) return { ok: false, http: null, error: bad };
      const secret = decryptSecret(this.key(), d.destination_id, d.secret_enc).toString("utf8");
      const body = JSON.stringify(d.payload);
      const ts = String(Math.floor(Date.now() / 1000));
      // the connection resolves the name itself and checks every answer (see net-guard.ts), so the check above and the connection cannot disagree; a redirect is not followed
      const res = await postGuarded(d.url, { "content-type": "application/json", "x-gsdn-timestamp": ts, "x-gsdn-signature": `sha256=${signPayload(secret, ts, body)}` }, body, TIMEOUT_MS, (a) => !isBlockedAddress(a));
      return res.status >= 200 && res.status < 300 ? { ok: true, http: res.status, error: null } : { ok: false, http: res.status, error: `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, http: null, error: e instanceof Error ? e.name === "TimeoutError" ? "timeout" : "request failed" : "request failed" };
    }
  }

  /** Slack or Teams incoming webhook: the message is the in-app notice title only. The URL is the decrypted secret; it is checked again and never logged. */
  private async postChat(d: { destination_id: string; secret_enc: string; payload: unknown }): Promise<{ ok: boolean; http: number | null; error: string | null }> {
    const url = decryptSecret(this.key(), d.destination_id, d.secret_enc).toString("utf8");
    const bad = chatUrlProblem(url) ?? (await checkWebhookUrl(url));
    if (bad) return { ok: false, http: null, error: bad };
    const title = String((d.payload as { title?: unknown } | null)?.title ?? "").slice(0, 300);
    // same guarded connection as the webhook sender: the name is resolved and checked at connect time, no redirect is followed
    const res = await postGuarded(url, { "content-type": "application/json" }, JSON.stringify({ text: title }), TIMEOUT_MS, (a) => !isBlockedAddress(a));
    return res.status >= 200 && res.status < 300 ? { ok: true, http: res.status, error: null } : { ok: false, http: res.status, error: `HTTP ${res.status}` };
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
