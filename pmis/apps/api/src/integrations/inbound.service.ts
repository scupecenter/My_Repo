import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { randomBytes, randomUUID } from "node:crypto";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { decryptSecret, encryptSecret, parseEncKey } from "../auth/totp";
import { RateLimiter } from "../auth/rate-limiter";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { applyContext, jobContext } from "../logs/context";
import { inboundArchiveSchema, inboundKeySchema, inboundPreviewSchema, inboundRetrySchema, inboundRevokeSchema, inboundSourceSchema } from "./inbound.schema";
import { bodySha256, nonceOk, timestampFresh, verifyInbound } from "./inbound.signing";

const RETRY_EVERY_MS = 60_000;
/** Per caller address, before anything else is looked at: a guard against key guessing. */
const PER_IP_PER_MINUTE = 300;
/** Sender keys already warned about the retired `x-gsdn-*` headers (REN-S4 dual-read window; one log line per key). */
const LEGACY_HEADER_WARNED = new Set<string>();

interface SourceRow {
  id: string;
  enabled: boolean;
  ip_allowlist: string[];
  keys: { id: string; key_id: string; secret_enc: string }[];
}
type J = Record<string, unknown>;

export interface InboundResult {
  http: number;
  body: J;
}

/**
 * Gap 12 (migration 4084): signed inbound pushes that open entry drafts. Off by default. The admin doors need admin.settings. The receiver is public on purpose
 * (a machine has no session) and so does everything the database cannot: the per-key HMAC check over `<timestamp>.<nonce>.<body>`, the 5 minute window and the
 * constant-time compare. The database does the rest in one function (source on, replay, rate, daily cap, log, draft). Secrets are encrypted with the existing key
 * (AES-256-GCM, the key row id is the authenticated data), shown once at creation and never returned again.
 */
@Injectable()
export class InboundService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("inbound");
  private timer: NodeJS.Timeout | undefined;
  private busy: Promise<unknown> | null = null;

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    this.timer = setInterval(() => void this.retryDue(), RETRY_EVERY_MS);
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

  // ------------------------------------------------------------------ admin doors
  /** GET /settings/integrations/inbound */
  async overview(_auth: AuthContext) {
    void _auth; // the request context already carries the caller; kept for a uniform service signature
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: J }[]>`SELECT admin_inbound_overview() AS j`;
    return r[0]!.j;
  }

  /** POST (id undefined) and PUT /settings/integrations/inbound/sources[/:id] */
  async saveSource(_auth: AuthContext, id: string | undefined, rev: number | null, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(inboundSourceSchema, raw);
    const sid = id ? parse(uuidSchema, id) : randomUUID();
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`
      SELECT admin_save_inbound_source(${sid}::uuid, ${b.code}::text, ${b.label}::text, ${b.register_key}::text, ${b.record_type}::text, ${b.site_id}::uuid,
        ${JSON.stringify(b.field_map)}::jsonb, ${b.enabled}::boolean, ${b.dry_run}::boolean, ${b.daily_cap}::int, ${b.rate_per_min}::int, ${b.ip_allowlist}::text[],
        ${b.reason}::text, ${rev}::int) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/inbound/sources/:id/archive */
  async archive(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const sid = parse(uuidSchema, id);
    const b = parse(inboundArchiveSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_archive(${sid}::uuid, ${b.archived}::boolean, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/inbound/sources/:id/keys. Returns the new key id and its secret ONCE, with the overview. */
  async addKey(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const sid = parse(uuidSchema, id);
    const b = parse(inboundKeySchema, raw);
    const kid = randomUUID();
    const keyId = `ik_${randomBytes(8).toString("hex")}`;
    const secret = randomBytes(32).toString("base64url");
    const enc = encryptSecret(this.key(), kid, Buffer.from(secret, "utf8"));
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`
      SELECT admin_inbound_add_key(${sid}::uuid, ${kid}::uuid, ${keyId}::text, ${enc}::text, ${b.expires_at}::timestamptz, ${b.reason}::text) AS j`);
    return { key_id: keyId, secret, overview: r[0]!.j };
  }

  /** POST /settings/integrations/inbound/keys/:keyId/revoke */
  async revokeKey(_auth: AuthContext, keyId: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    if (!/^ik_[0-9a-f]{16}$/.test(keyId)) throw problems.notFound();
    const b = parse(inboundRevokeSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_revoke_key(${keyId}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** GET /settings/integrations/inbound/sources/:id/requests */
  async requests(_auth: AuthContext, id: string) {
    await this.access.requireAdmin("admin.settings", "view");
    const sid = parse(uuidSchema, id);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_inbound_requests(${sid}::uuid, 100::int) AS j`);
    return { items: r[0]!.j };
  }

  /** POST /settings/integrations/inbound/requests/:id/retry */
  async retry(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const rid = parse(uuidSchema, id);
    const b = parse(inboundRetrySchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_retry(${rid}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/inbound/sources/:id/preview: the test button. Maps a sample body, writes nothing. */
  async preview(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "view");
    const sid = parse(uuidSchema, id);
    const b = parse(inboundPreviewSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_preview(${sid}::uuid, ${JSON.stringify(b.body)}::jsonb) AS j`);
    return r[0]!.j;
  }

  // ------------------------------------------------------------------ the receiver
  /**
   * POST /inbound/:code. Never reveals which check failed to a caller that is not signed in: an unknown code, a source that is off, a wrong key, a wrong signature, an
   * old timestamp and an address outside the allowlist all answer 401. Checks run cheapest first; only a request that is signed correctly reaches the draft step.
   */
  async receive(code: string, ip: string | null, headers: Record<string, string | string[] | undefined>, rawBody: Buffer | undefined): Promise<InboundResult> {
    const unauthorised: InboundResult = { http: 401, body: { code: "unauthenticated", detail: "Not accepted." } };
    const wait = await this.limiter.hit(`inbound:${ip ?? "unknown"}`, PER_IP_PER_MINUTE);
    if (wait) return { http: 429, body: { code: "rate_limited", retry_after: wait } };
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(code) || !rawBody || rawBody.length === 0) return unauthorised;
    const h = (n: string): string | undefined => {
      const v = headers[n];
      return Array.isArray(v) ? v[0] : v;
    };
    // REN-S4 (plan §5.2): the new `x-sham-*` headers are read first; the retired `x-gsdn-*` set is still accepted for one
    // full release (dual-read) so senders that have not switched yet keep working. A request that arrives on the old set is
    // logged once per sender key. The old set is removed in a follow-up PR after the window.
    const keyId = h("x-sham-key") ?? h("x-gsdn-key");
    const ts = h("x-sham-timestamp") ?? h("x-gsdn-timestamp");
    const nonce = h("x-sham-nonce") ?? h("x-gsdn-nonce");
    const sig = h("x-sham-signature") ?? h("x-gsdn-signature");
    const usedLegacyHeaders = h("x-sham-key") === undefined && h("x-gsdn-key") !== undefined;
    const src = await this.lookup(code);
    if (!src || !src.enabled) return unauthorised;
    if (!(await this.ipAllowed(src.ip_allowlist, ip))) {
      await this.reject(src.id, keyId, ip, "ip_not_allowed");
      return unauthorised;
    }
    if (!keyId || !timestampFresh(ts, Date.now())) {
      await this.reject(src.id, keyId, ip, "stale_or_missing_timestamp");
      return unauthorised;
    }
    const k = src.keys.find((x) => x.key_id === keyId);
    if (!k) {
      await this.reject(src.id, keyId, ip, "unknown_or_revoked_key");
      return unauthorised;
    }
    let secret: string;
    try {
      secret = decryptSecret(this.key(), k.id, k.secret_enc).toString("utf8");
    } catch {
      await this.reject(src.id, keyId, ip, "key_unreadable");
      return unauthorised;
    }
    const text = rawBody.toString("utf8");
    if (!nonceOk(nonce) || !verifyInbound(secret, ts!, nonce, text, sig)) {
      await this.reject(src.id, keyId, ip, "bad_signature");
      return unauthorised;
    }
    if (usedLegacyHeaders && !LEGACY_HEADER_WARNED.has(keyId)) {
      LEGACY_HEADER_WARNED.add(keyId);
      this.log.warn(`inbound source ${code}: sender key ${keyId} still signs with the retired x-gsdn-* headers; switch to x-sham-*`);
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      await this.reject(src.id, keyId, ip, "body_not_json");
      return { http: 400, body: { code: "validation_failed", detail: "The body is not JSON." } };
    }
    const r = await this.inJob((tx) =>
      tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT inbound_receive(${src.id}::uuid, ${keyId}::text, ${ip}::text, ${nonce}::text, ${bodySha256(text)}::text, ${JSON.stringify(body)}::jsonb) AS j`),
    );
    const j = r[0]!.j as { http: number; status: string; reason?: string | null; request_id?: string };
    return { http: j.http, body: { status: j.status, reason: j.reason ?? null, request_id: j.request_id ?? null } };
  }

  private async lookup(code: string): Promise<SourceRow | null> {
    const r = await this.inJob((tx) => tx.$queryRaw<{ j: SourceRow | null }[]>(Prisma.sql`SELECT inbound_source_for(${code}::text) AS j`));
    return r[0]?.j ?? null;
  }

  private async ipAllowed(allow: string[], ip: string | null): Promise<boolean> {
    const r = await this.inJob((tx) => tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT inbound_ip_ok(${allow}::text[], ${ip}::text) AS ok`));
    return r[0]?.ok === true;
  }

  private async reject(source: string, key: string | undefined, ip: string | null, why: string): Promise<void> {
    try {
      await this.inJob((tx) => tx.$queryRaw(Prisma.sql`SELECT inbound_reject(${source}::uuid, ${key ?? null}::text, ${ip}::text, ${why}::text)`));
    } catch (e) {
      this.log.warn(`inbound reject log failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
    }
  }

  private inJob<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext("inbound_receive"));
      return fn(tx);
    });
  }

  // ------------------------------------------------------------------ the retry job
  /** Tries the due retries once each. Never throws. */
  retryDue(): Promise<number> {
    if (this.busy) return this.busy as Promise<number>;
    const p = this.inJob((tx) => tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT inbound_retry_due(10::int) AS n`))
      .then((r) => r[0]?.n ?? 0)
      .catch((e: unknown) => {
        this.log.warn(`inbound retry failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
        return 0;
      })
      .finally(() => {
        this.busy = null;
      });
    this.busy = p;
    return p;
  }
}
