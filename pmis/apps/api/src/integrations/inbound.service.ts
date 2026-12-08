import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { decryptSecret, encryptSecret, parseEncKey } from "../auth/totp";
import { RateLimiter } from "../auth/rate-limiter";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { applyContext, jobContext } from "../logs/context";
import { inboundFileAttachSchema, inboundFileDiscardSchema, inboundArchiveSchema, inboundDecideSchema, inboundModeSchema, inboundKeySchema, inboundPreviewSchema, inboundRetrySchema, inboundRevokeSchema, inboundSourceSchema } from "./inbound.schema";
import { sniff } from "../documents/sniff";
import { DocumentsService } from "../documents/documents.service";
import { bodySha256, nonceOk, timestampFresh, verifyInbound } from "./inbound.signing";

const RETRY_EVERY_MS = 60_000;
/** Per caller address, before anything else is looked at: a guard against key guessing. */
const PER_IP_PER_MINUTE = 300;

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
    private readonly docs: DocumentsService,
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
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async overview(_auth: AuthContext) {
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

  /** POST /settings/integrations/inbound/sources/:id/mode (migration 4085) */
  async setMode(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const sid = parse(uuidSchema, id);
    const b = parse(inboundModeSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_set_mode(${sid}::uuid, ${b.mode}::text, ${b.match_field}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** GET /settings/integrations/inbound/sources/:id/proposals (migration 4085): the staged changes of a source. */
  async proposals(_auth: AuthContext, id: string) {
    await this.access.requireAdmin("admin.settings", "view");
    const sid = parse(uuidSchema, id);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_inbound_proposals(${sid}::uuid, 100::int) AS j`);
    return { items: r[0]!.j };
  }

  /** POST /settings/integrations/inbound/proposals/:id/decide (migration 4085): apply or decline one staged change. */
  async decide(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const pid = parse(uuidSchema, id);
    const b = parse(inboundDecideSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_proposal_decide(${pid}::uuid, ${b.apply}::boolean, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** GET /settings/integrations/inbound/sources/:id/files (migration 4086): the files held for a source, never their bytes. */
  async files(_auth: AuthContext, id: string) {
    await this.access.requireAdmin("admin.settings", "view");
    const sid = parse(uuidSchema, id);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_inbound_files(${sid}::uuid, 100::int) AS j`);
    return { items: r[0]!.j };
  }

  /**
   * POST /settings/integrations/inbound/files/:id/attach: stores the held file in a document slot of its record through the normal record upload, under the signed-in
   * administrator's own rights (size, format and holder checks apply, so it can be refused), then closes the held file and drops its bytes.
   */
  async attachFile(auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const fid = parse(uuidSchema, id);
    const b = parse(inboundFileAttachSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ name: string; register_key: string; record_id: string; data: Buffer }[]>(Prisma.sql`SELECT * FROM admin_inbound_file_data(${fid}::uuid)`);
    const f = rows[0];
    if (!f) throw problems.notFound();
    await this.docs.uploadRecord(auth, f.register_key, f.record_id, b.slot_id, { buffer: Buffer.from(f.data), originalname: f.name }, {});
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_file_decide(${fid}::uuid, 'attached'::text, ${b.slot_id}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/inbound/files/:id/discard */
  async discardFile(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const fid = parse(uuidSchema, id);
    const b = parse(inboundFileDiscardSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_file_decide(${fid}::uuid, 'discarded'::text, NULL::uuid, ${b.reason}::text) AS j`);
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
    // The `x-sham-*` headers are read first; when one is missing, the alternate header of the same name is read.
    const keyId = h("x-sham-key") ?? h("x-gsdn-key");
    const ts = h("x-sham-timestamp") ?? h("x-gsdn-timestamp");
    const nonce = h("x-sham-nonce") ?? h("x-gsdn-nonce");
    const sig = h("x-sham-signature") ?? h("x-gsdn-signature");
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

  /**
   * POST /inbound/:code/files (migration 4086). One file as raw bytes (at most 8 MB, application/octet-stream). Headers: X-GSDN-Key, X-GSDN-Timestamp, X-GSDN-Nonce,
   * X-GSDN-Signature = sha256= + hex HMAC-SHA256 of `<timestamp>.<nonce>.<push nonce>.<sha256 hex of the bytes>`, X-Inbound-Request (the nonce of an accepted push of
   * this source, at most a day old), X-Inbound-Filename, X-Inbound-Sha256 (must equal the hash of the bytes). The file is only HELD; a person attaches or discards it.
   */
  async receiveFile(code: string, ip: string | null, headers: Record<string, string | string[] | undefined>, bytes: Buffer | undefined): Promise<InboundResult> {
    const unauthorised: InboundResult = { http: 401, body: { code: "unauthenticated", detail: "Not accepted." } };
    const wait = await this.limiter.hit(`inbound:${ip ?? "unknown"}`, PER_IP_PER_MINUTE);
    if (wait) return { http: 429, body: { code: "rate_limited", retry_after: wait } };
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(code) || !bytes || bytes.length === 0) return unauthorised;
    const h = (n: string): string | undefined => {
      const v = headers[n];
      return Array.isArray(v) ? v[0] : v;
    };
    const keyId = h("x-sham-key") ?? h("x-gsdn-key");
    const ts = h("x-sham-timestamp") ?? h("x-gsdn-timestamp");
    const nonce = h("x-sham-nonce") ?? h("x-gsdn-nonce");
    const sig = h("x-sham-signature") ?? h("x-gsdn-signature");
    const pushNonce = h("x-inbound-request");
    const claimed = (h("x-inbound-sha256") ?? "").toLowerCase();
    const name = h("x-inbound-filename") ?? "";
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
    const sha = createHash("sha256").update(bytes).digest("hex");
    if (!nonceOk(nonce) || !nonceOk(pushNonce) || !verifyInbound(secret, ts!, nonce, `${pushNonce}.${sha}`, sig)) {
      await this.reject(src.id, keyId, ip, "bad_signature");
      return unauthorised;
    }
    if (claimed !== sha) return { http: 422, body: { status: "rejected", reason: "hash_mismatch" } };
    let fileName: string;
    try {
      fileName = decodeURIComponent(name);
    } catch {
      return { http: 422, body: { status: "rejected", reason: "bad_name" } };
    }
    // the same content checks the Document Library applies to any upload (type by content, not by name), before the bytes are kept
    const sn = sniff(bytes, fileName);
    if (!sn.ok) return { http: 422, body: { status: "rejected", reason: "file_rejected" } };
    const r = await this.inJob((tx) =>
      tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT inbound_store_file(${src.id}::uuid, ${pushNonce}::text, ${fileName}::text, ${sha}::text, ${bytes}::bytea) AS j`),
    );
    const j = r[0]!.j as { http: number; status: string; reason?: string | null; file_id?: string };
    return { http: j.http, body: { status: j.status, reason: j.reason ?? null, file_id: j.file_id ?? null } };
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
    const p = this.inJob(async (tx) => {
      const due = await tx.$queryRaw<{ n: number }[]>(Prisma.sql`SELECT inbound_retry_due(10::int) AS n`);
      await tx.$queryRaw(Prisma.sql`SELECT inbound_files_purge()`);
      return due;
    })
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
