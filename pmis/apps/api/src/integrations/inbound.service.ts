import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { Prisma } from "../generated/prisma/client";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { decryptSecret, encryptSecret, parseEncKey } from "../common/totp";
import { RateLimiter } from "../auth/rate-limiter";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { gated } from "../jobs/job-gate";
import { applyContext, jobContext } from "../common/context";
import { inboundArchiveSchema, inboundDecideSchema, inboundFileAttachSchema, inboundFileDiscardSchema, inboundKeySchema, inboundModeSchema, inboundPreviewSchema, inboundPullSchema, inboundRetryPolicySchema, inboundRetrySchema, inboundRevokeSchema, inboundSourceSchema } from "./inbound.schema";
import { sniff } from "../documents/sniff";
import { DocumentsService } from "../documents/documents.service";
import { bodySha256, nonceOk, signInbound, timestampFresh, verifyInbound } from "./inbound.signing";
import { checkWebhookUrl, requestPinnedHttpsBody, resolveWebhookUrl } from "./pinned-https";
import { inboundArchiveSchema, inboundDecideSchema, inboundFileAttachSchema, inboundFileDiscardSchema, inboundKeySchema, inboundModeSchema, inboundPreviewSchema, inboundPullSchema, inboundRetrySchema, inboundRevokeSchema, inboundSourceSchema } from "./inbound.schema";
import { QuarantineError, openBytes, quarantineKey, quarantineSettings, scanBytes, scannerFromConfig, sealBytes } from "../documents/quarantine";
import { bodySha256, nonceOk, timestampFresh, verifyInbound } from "./inbound.signing";
import { checkWebhookUrl, requestPinnedHttpsBody, resolveWebhookUrl } from "./outbound.service";

const RETRY_EVERY_MS = 60_000;
const PULL_EVERY_MS = 60_000;
const PULL_TIMEOUT_MS = 10_000;
/** The pull body cap: the same 100kb the signed push is limited to by the JSON body parser (app.factory). */
export const PULL_MAX_BODY_BYTES = 100 * 1024;
/** Per caller address, before anything else is looked at: a guard against key guessing. */
const PER_IP_PER_MINUTE = 300;

interface SourceRow {
  id: string;
  enabled: boolean;
  ip_allowlist: string[];
  connection_key: string | null;
  connection_enabled: boolean;
  allowed_events: string[];
  max_body_bytes: number;
  replay_window_seconds: number;
  keys: { id: string; key_id: string; secret_enc: string; scopes: string[]; expires_at: string | null }[];
}
type J = Record<string, unknown>;

export interface InboundResult {
  http: number;
  body: J;
}

/**
 * One pull GET (9433). The URL is resolved again here, at pull time, and the connection is pinned to
 * the validated public addresses: the save-time check alone cannot stop a DNS answer that changed
 * since (rebinding), and the bearer token must never be sent to a private address. Redirects are not
 * followed (a 3xx is a failure, as with the signed push path), and the body is capped at
 * PULL_MAX_BODY_BYTES while it streams in. Throws on a refused address, a non-2xx status, an
 * oversized body or non-JSON; the caller logs the failure as a rejected request.
 */
export async function pullJsonBody(url: string, token: string | null): Promise<unknown> {
  const resolved = await resolveWebhookUrl(url);
  if ("error" in resolved) throw new Error(`pull url not allowed: ${resolved.error}`);
  const headers: Record<string, string> = { accept: "application/json", "accept-encoding": "identity" };
  if (token) headers["authorization"] = `Bearer ${token}`;
  const res = await requestPinnedHttpsBody(resolved.target, {
    method: "GET",
    headers,
    timeoutMs: PULL_TIMEOUT_MS,
    maxResponseBytes: PULL_MAX_BODY_BYTES,
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`http ${res.status}`);
  return JSON.parse(res.body.toString("utf8")) as unknown;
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
  private pullTimer: NodeJS.Timeout | undefined;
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
    unifiedScheduler.register('inbound_retry', RETRY_EVERY_MS, () => gated(this.db, "inbound_retry", () => this.retryDue()));
    unifiedScheduler.register('inbound_pull', PULL_EVERY_MS, () => gated(this.db, 'inbound_pull', () => this.pullDue()));
    this.timer = setInterval(() => void this.retryDue(), RETRY_EVERY_MS);
    this.timer.unref();
    this.pullTimer = setInterval(() => void this.pullDue(), PULL_EVERY_MS);
    this.pullTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    unifiedScheduler.unregister('inbound_retry');
    unifiedScheduler.unregister('inbound_pull');
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.pullTimer) clearInterval(this.pullTimer);
    this.pullTimer = undefined;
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

  /** PUT /settings/integrations/inbound/sources/:id/retry-policy (migration 9901, A9): the complete retry/backoff/jitter/dead-letter/alert policy, off by default. */
  async saveRetryPolicy(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const sid = parse(uuidSchema, id);
    const b = parse(inboundRetryPolicySchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`
      SELECT admin_save_inbound_retry(${sid}::uuid, ${b.retry_policy_enabled}::boolean, ${b.retry_max_attempts}::int,
        ${b.retry_backoff_base_seconds}::int, ${b.retry_backoff_multiplier}::numeric, ${b.retry_backoff_max_seconds}::int,
        ${b.retry_jitter_percent}::int, ${b.retry_dead_letter_enabled}::boolean, ${b.retry_alert_enabled}::boolean,
        ${b.retry_alert_on}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST /settings/integrations/inbound/sources/:id/mode (migration 4085) */
  async setMode(_auth: AuthContext, id: string, raw: unknown) {
    const b = parse(inboundModeSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_set_mode(${sid}::uuid, ${b.mode}::text, ${b.match_field}::text, ${b.reason}::text) AS j`);

  /** GET /settings/integrations/inbound/sources/:id/proposals (migration 4085): the staged changes of a source. */
  async proposals(_auth: AuthContext, id: string) {
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_inbound_proposals(${sid}::uuid, 100::int) AS j`);
    return { items: r[0]!.j };

  /** POST /settings/integrations/inbound/proposals/:id/decide (migration 4085): apply or decline one staged change. */
  async decide(_auth: AuthContext, id: string, raw: unknown) {
    const pid = parse(uuidSchema, id);
    const b = parse(inboundDecideSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_proposal_decide(${pid}::uuid, ${b.apply}::boolean, ${b.reason}::text) AS j`);

  /** GET /settings/integrations/inbound/sources/:id/files (migration 4086): the files held for a source, never their bytes. */
  async files(_auth: AuthContext, id: string) {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT admin_inbound_files(${sid}::uuid, 100::int) AS j`);

  /**
   * POST /settings/integrations/inbound/files/:id/attach: stores the held file in a document slot of its record through the normal record upload, under the signed-in
   * administrator's own rights (size, format and holder checks apply, so it can be refused), then closes the held file and drops its bytes.
   */
  async attachFile(auth: AuthContext, id: string, raw: unknown) {
    const fid = parse(uuidSchema, id);
    const b = parse(inboundFileAttachSchema, raw);
    const rows = await this.db.tx.$queryRaw<{ name: string; register_key: string; record_id: string; data: Buffer }[]>(Prisma.sql`SELECT * FROM admin_inbound_file_data(${fid}::uuid)`);
    const f = rows[0];
    if (!f) throw problems.notFound();
    await this.docs.uploadRecord(auth, f.register_key, f.record_id, b.slot_id, { buffer: Buffer.from(f.data), originalname: f.name }, {});
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_file_decide(${fid}::uuid, 'attached'::text, ${b.slot_id}::uuid, ${b.reason}::text) AS j`);

  /** POST /settings/integrations/inbound/files/:id/discard */
  async discardFile(_auth: AuthContext, id: string, raw: unknown) {
    const b = parse(inboundFileDiscardSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_file_decide(${fid}::uuid, 'discarded'::text, NULL::uuid, ${b.reason}::text) AS j`);


  /** PUT /settings/integrations/inbound/sources/:id/framework (9996): link + allowed events + body/replay limits. */
  async saveFramework(_auth: AuthContext, id: string, raw: unknown) {
    const b = (raw ?? {}) as Record<string, unknown>;
    const reason = typeof b.reason === "string" ? b.reason : "";
    const events = Array.isArray(b.allowed_events) ? b.allowed_events.filter((x): x is string => typeof x === "string") : [];
    const maxBody = Number(b.max_body_bytes ?? 262144);
    const replay = Number(b.replay_window_seconds ?? 300);
    const conn = typeof b.connection_key === "string" && b.connection_key ? b.connection_key : null;
    if (reason.trim().length < 3 || !Number.isInteger(maxBody) || !Number.isInteger(replay)) {
      throw problems.validation([{ path: "/reason", code: "invalid", message: "A reason and integer limits are required." }]);
    }
      SELECT intfw_inbound_settings_save(${sid}::uuid, ${conn}::text, ${events}::text[], ${maxBody}::int, ${replay}::int, ${reason}::text) AS j`);

  /** PUT /settings/integrations/inbound/keys/:keyId (9996): scopes/expiry only, secret never read back. */
  async updateKey(_auth: AuthContext, keyId: string, raw: unknown) {
    if (!/^ik_[0-9a-f]{16}$/.test(keyId)) throw problems.notFound();
    const scopes = Array.isArray(b.scopes) ? b.scopes.filter((x): x is string => typeof x === "string") : [];
    const expires = typeof b.expires_at === "string" && b.expires_at ? b.expires_at : null;
    if (reason.trim().length < 3) throw problems.validation([{ path: "/reason", code: "invalid", message: "A reason is required." }]);
      SELECT intfw_inbound_key_update(${keyId}::text, ${scopes}::text[], ${expires}::timestamptz, ${reason}::text) AS j`);

  /** DELETE /settings/integrations/inbound/keys/:keyId (9996): revoked/expired keys only. */
  async deleteKey(_auth: AuthContext, keyId: string, raw: unknown) {
      SELECT intfw_inbound_key_delete(${keyId}::text, ${reason}::text) AS j`);

  /** POST /settings/integrations/inbound/sources/:id/test-send (9996): signed test through receive() itself, dry-run. */
  async testSend(_auth: AuthContext, id: string, raw: unknown) {
    if (typeof b.reason !== "string" || b.reason.trim().length < 3) {
      throw problems.validation([{ path: "/reason", code: "invalid", message: "A reason is required." }]);
    const rows = await this.db.tx.$queryRaw<{ j: { code: string; key_id: string; secret_enc: string } }[]>(
      Prisma.sql`SELECT intfw_inbound_test_material(${sid}::uuid) AS j`);
    const m = rows[0]!.j;
    const kidRow = await this.lookup(m.code);
    const k = kidRow?.keys.find((x) => x.key_id === m.key_id);
    if (!k) throw problems.notFound();
    const secret = decryptSecret(this.key(), k.id, m.secret_enc).toString("utf8");
    const body = JSON.stringify({ event: "test", test: true });
    const ts = String(Math.floor(Date.now() / 1000));
    const nonce = randomBytes(12).toString("hex");
    const r = await this.receive(m.code, null, {
      "x-workspace-key": m.key_id, "x-workspace-timestamp": ts, "x-workspace-nonce": nonce,
      "x-workspace-event": "test", "x-workspace-test": "1",
      "x-workspace-signature": `sha256=${signInbound(secret, ts, nonce, body)}`,
    }, Buffer.from(body, "utf8"));
    return { status: r.http === 200 ? "ok" : "failed", http: r.http, detail: r.body };





    const rows = await this.db.tx.$queryRaw<{ name: string; register_key: string; record_id: string; data: Buffer; enc_version: number; scan_status: string; sha256: string; source_id: string }[]>(Prisma.sql`SELECT * FROM admin_inbound_file_data(${fid}::uuid)`);
    // Item 7: open the sealed quarantine envelope, verify the content hash, and refuse infected bytes before
    // the normal upload (which sanitises and scans again through ProtectedStorage). Legacy plaintext rows
    // (enc_version 0) open as they are and are scanned here, since they were never scanned on receipt.
    let plain: Buffer;
    try {
      plain = openBytes(quarantineKey(this.config.totpEncKey), `inbound:${f.source_id}:${f.sha256}`, Buffer.from(f.data));
    } catch (e) {
      if (e instanceof QuarantineError) throw problems.validation([{ path: "/file", code: e.code, message: e.message }]);
      throw e;
    if (createHash("sha256").update(plain).digest("hex") !== f.sha256) {
      throw problems.validation([{ path: "/file", code: "quarantine_hash_mismatch", message: "The held file does not match its recorded hash: it was not attached." }]);
    if (f.scan_status === "infected") {
      throw problems.validation([{ path: "/file", code: "malware", message: "The virus scan found malware in this held file: discard it instead of attaching it." }]);
    if (f.scan_status !== "clean") {
      const verdict = await scanBytes(scannerFromConfig(this.config.scan), plain);
      if (verdict.status === "infected") {
        throw problems.validation([{ path: "/file", code: "malware", message: `The virus scan found malware (${verdict.signature}): the file was not attached.` }]);
      }
    await this.docs.uploadRecord(auth, f.register_key, f.record_id, b.slot_id, { buffer: plain, originalname: f.name }, {});


  /** POST /settings/integrations/inbound/sources/:id/preview: the test button. Maps a sample body, writes nothing. */
  async preview(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "view");
    const sid = parse(uuidSchema, id);
    const b = parse(inboundPreviewSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT admin_inbound_preview(${sid}::uuid, ${JSON.stringify(b.body)}::jsonb) AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/integrations/inbound/sources/:id/pull: the scheduled pull of a source (9433). The URL passes the webhook guard (https, public addresses). */
  async savePull(_auth: AuthContext, id: string, raw: unknown) {
    void _auth;
    await this.access.requireAdmin("admin.settings", "edit");
    const sid = parse(uuidSchema, id);
    const b = parse(inboundPullSchema, raw);
    if (b.pull_url !== null) {
      const bad = await checkWebhookUrl(b.pull_url);
      if (bad) throw problems.validation([{ path: "/pull_url", code: "invalid", message: `The pull URL is not allowed: ${bad}.` }]);
    }
    const enc = b.clear_token ? "" : b.pull_token !== null ? encryptSecret(this.key(), sid, Buffer.from(b.pull_token, "utf8")) : null;
    const r = await this.db.tx.$queryRaw<{ j: J }[]>(Prisma.sql`
      SELECT admin_save_inbound_pull(${sid}::uuid, ${b.pull_url}::text, ${b.pull_interval_min}::int, ${enc}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  // ------------------------------------------------------------------ the receiver
  /**
   * Shared receiver authentication (jscpd TOOLS4-FIND-20261215-02 wave 1):
   * rate limit, code shape, source lookup, IP allowlist, timestamp, key and
   * secret read, in the original order with the original reject reasons.
   * Never reveals which check failed: every failure answers the same 401
   * (429 only for the rate limit). The JSON receiver also reads the legacy
   * alternate headers; the file receiver does not.
   */
  private async authenticate(
    code: string, ip: string | null,
    headers: Record<string, string | string[] | undefined>,
    legacyHeaders: boolean, hasBody: boolean,
    scope: string = "inbound:push", bodyBytes: number = 0,
  ): Promise<
    | { ok: true; src: SourceRow; keyId: string; ts: string | undefined; nonce: string | undefined; sig: string | undefined; secret: string; h: (n: string) => string | undefined }
    | { ok: false; result: InboundResult }
  > {
    const unauthorised: InboundResult = { http: 401, body: { code: "unauthenticated", detail: "Not accepted." } };
    const wait = await this.limiter.hit(`inbound:${ip ?? "unknown"}`, PER_IP_PER_MINUTE);
    if (wait) return { ok: false, result: { http: 429, body: { code: "rate_limited", retry_after: wait } } };
    if (!/^[a-z][a-z0-9_-]{2,39}$/.test(code) || !hasBody) return { ok: false, result: unauthorised };
    const h = (n: string): string | undefined => {
      const v = headers[n];
      return Array.isArray(v) ? v[0] : v;
    };
    // The `x-workspace-*` headers are read first; when one is missing, the alternate header of the same name is read.
    const keyId = legacyHeaders ? h("x-workspace-key") ?? h("x-gsdn-key") : h("x-workspace-key");
    const ts = legacyHeaders ? h("x-workspace-timestamp") ?? h("x-gsdn-timestamp") : h("x-workspace-timestamp");
    const nonce = legacyHeaders ? h("x-workspace-nonce") ?? h("x-gsdn-nonce") : h("x-workspace-nonce");
    const sig = legacyHeaders ? h("x-workspace-signature") ?? h("x-gsdn-signature") : h("x-workspace-signature");
    // The `x-sham-*` headers are read first; when one is missing, the alternate header of the same name is read.
    const keyId = legacyHeaders ? h("x-sham-key") ?? h("x-gsdn-key") : h("x-sham-key");
    const ts = legacyHeaders ? h("x-sham-timestamp") ?? h("x-gsdn-timestamp") : h("x-sham-timestamp");
    const nonce = legacyHeaders ? h("x-sham-nonce") ?? h("x-gsdn-nonce") : h("x-sham-nonce");
    const sig = legacyHeaders ? h("x-sham-signature") ?? h("x-gsdn-signature") : h("x-sham-signature");
    const src = await this.lookup(code);
    if (!src || !src.enabled || src.connection_enabled === false) return { ok: false, result: unauthorised };
    if (bodyBytes > (src.max_body_bytes ?? 262144)) {
      await this.reject(src.id, keyId, ip, "body_too_large");
      return { ok: false, result: { http: 413, body: { code: "payload_too_large", detail: "Body over the source limit." } } };
    }
    const event = h("x-workspace-event");
    if (scope !== "inbound:test" && src.allowed_events?.length && (!event || !src.allowed_events.includes(event))) {
      await this.reject(src.id, keyId, ip, "event_not_allowed");
      return { ok: false, result: unauthorised };
    if (!src || !src.enabled) return { ok: false, result: unauthorised };
    if (!(await this.ipAllowed(src.ip_allowlist, ip))) {
      await this.reject(src.id, keyId, ip, "ip_not_allowed");
      return { ok: false, result: unauthorised };
    }
    if (!keyId || !timestampFresh(ts, Date.now(), src.replay_window_seconds ?? 300)) {
      await this.reject(src.id, keyId, ip, "stale_or_missing_timestamp");
      return { ok: false, result: unauthorised };
    }
    const k = src.keys.find((x) => x.key_id === keyId);
    if (k && !(k.scopes ?? ["inbound:push"]).includes(scope)) {
      await this.reject(src.id, keyId, ip, "key_scope_missing");
      return { ok: false, result: unauthorised };
    }
    if (!k) {
      await this.reject(src.id, keyId, ip, "unknown_or_revoked_key");
      return { ok: false, result: unauthorised };
    }
    let secret: string;
    try {
      secret = decryptSecret(this.key(), k.id, k.secret_enc).toString("utf8");
    } catch {
      await this.reject(src.id, keyId, ip, "key_unreadable");
      return { ok: false, result: unauthorised };
    }
    return { ok: true, src, keyId, ts, nonce, sig, secret, h };
  }

  /**
   * POST /inbound/:code. Never reveals which check failed to a caller that is not signed in: an unknown code, a source that is off, a wrong key, a wrong signature, an
   * old timestamp and an address outside the allowlist all answer 401. Checks run cheapest first; only a request that is signed correctly reaches the draft step.
   */
  async receive(code: string, ip: string | null, headers: Record<string, string | string[] | undefined>, rawBody: Buffer | undefined): Promise<InboundResult> {
    const isTest = (Array.isArray(headers["x-workspace-test"]) ? headers["x-workspace-test"][0] : headers["x-workspace-test"]) === "1";
    const auth = await this.authenticate(code, ip, headers, true, Boolean(rawBody && rawBody.length > 0), isTest ? "inbound:test" : "inbound:push", rawBody?.length ?? 0);
    if (!auth.ok) return auth.result;
    const { src, keyId, ts, nonce, sig, secret } = auth;
    const unauthorised: InboundResult = { http: 401, body: { code: "unauthenticated", detail: "Not accepted." } };
    const text = rawBody!.toString("utf8");

    const auth = await this.authenticate(code, ip, headers, true, Boolean(rawBody && rawBody.length > 0));
    if (!nonceOk(nonce) || !verifyInbound(secret, ts!, nonce, text, sig)) {
      await this.reject(src.id, keyId, ip, "bad_signature");
      return unauthorised;
    }
    if (isTest) {
      await this.inJob((tx) => tx.$queryRaw(Prisma.sql`SELECT intfw_inbound_key_used(${keyId}::text)`)).catch(() => undefined);
      return { http: 200, body: { status: "test_ok", reason: null, request_id: null } };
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
    if (j.http < 300) await this.inJob((tx) => tx.$queryRaw(Prisma.sql`SELECT intfw_inbound_key_used(${keyId}::text)`)).catch(() => undefined);
    return { http: j.http, body: { status: j.status, reason: j.reason ?? null, request_id: j.request_id ?? null } };
  }

  /**
   * POST /inbound/:code/files (migration 4086). One file as raw bytes (at most 8 MB, application/octet-stream). Headers: X-Workspace-Key, X-Workspace-Timestamp, X-Workspace-Nonce,
   * X-Workspace-Signature = sha256= + hex HMAC-SHA256 of `<timestamp>.<nonce>.<push nonce>.<sha256 hex of the bytes>`, X-Inbound-Request (the nonce of an accepted push of
   * this source, at most a day old), X-Inbound-Filename, X-Inbound-Sha256 (must equal the hash of the bytes). The file is only HELD; a person attaches or discards it.
   */
  async receiveFile(code: string, ip: string | null, headers: Record<string, string | string[] | undefined>, bytes: Buffer | undefined): Promise<InboundResult> {
    const auth = await this.authenticate(code, ip, headers, false, Boolean(bytes && bytes.length > 0), "inbound:files", 0);
    if (!auth.ok) return auth.result;
    if (!bytes) return { http: 401, body: { code: "unauthenticated", detail: "Not accepted." } };
    const { src, keyId, ts, nonce, sig, secret, h } = auth;
    const unauthorised: InboundResult = { http: 401, body: { code: "unauthenticated", detail: "Not accepted." } };
    const pushNonce = h("x-inbound-request");
    const claimed = (h("x-inbound-sha256") ?? "").toLowerCase();
    const name = h("x-inbound-filename") ?? "";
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
    // the same content checks the Document Library applies to any upload (type by content, not by name), before the bytes are kept
    const sn = sniff(bytes, fileName);
    if (!sn.ok) return { http: 422, body: { status: "rejected", reason: "file_rejected" } };
    const r = await this.inJob((tx) =>
      tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT inbound_store_file(${src.id}::uuid, ${pushNonce}::text, ${fileName}::text, ${sha}::text, ${bytes}::bytea) AS j`),
    );
    const j = r[0]!.j as { http: number; status: string; reason?: string | null; file_id?: string };
    return { http: j.http, body: { status: j.status, reason: j.reason ?? null, file_id: j.file_id ?? null } };
  }

   * POST /inbound/:code/files (migration 4086). One file as raw bytes (at most 8 MB, application/octet-stream). Headers: X-Sham-Key, X-Sham-Timestamp, X-Sham-Nonce,
   * X-Sham-Signature = sha256= + hex HMAC-SHA256 of `<timestamp>.<nonce>.<push nonce>.<sha256 hex of the bytes>`, X-Inbound-Request (the nonce of an accepted push of
    const auth = await this.authenticate(code, ip, headers, false, Boolean(bytes && bytes.length > 0));
    // Item 7: really scan the bytes on receipt, then seal them AES-256-GCM before they sit in the database.
    // Infected bytes are refused outright; an unavailable scanner holds them sealed and marked unscanned
    // (attach scans again), or refuses when the admin chose inbound_scan_failure=reject.
    const qcfg = await this.inJob(async (tx) => {
      const rows = await tx.$queryRaw<{ j: { quarantine?: unknown } }[]>(Prisma.sql`SELECT public.file_protection_settings_json() AS j`).catch((err: unknown) => { console.warn('[p1] inbound.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
      return quarantineSettings(rows[0]?.j?.quarantine ?? null);
    });
    let scanStatus: "clean" | "infected" | "unscanned" = "unscanned";
    let signature: string | null = null;
    if (qcfg.inbound_scan_on_receive) {
      const verdict = await scanBytes(scannerFromConfig(this.config.scan), bytes);
      if (verdict.status === "infected") return { http: 422, body: { status: "rejected", reason: "malware", signature: verdict.signature } };
      if (verdict.status === "unscanned" && qcfg.inbound_scan_failure === "reject") {
        return { http: 503, body: { status: "rejected", reason: "malware_scan_unavailable" } };
      }
      scanStatus = verdict.status;
      signature = verdict.signature;
    let sealed: Buffer;
      sealed = qcfg.inbound_encrypt_at_rest
        ? sealBytes(quarantineKey(this.config.totpEncKey), `inbound:${src.id}:${sha}`, bytes)
        : bytes;
    } catch (e) {
      if (e instanceof QuarantineError) return { http: 503, body: { status: "rejected", reason: e.code } };
      throw e;
      tx.$queryRaw<{ j: J }[]>(Prisma.sql`SELECT inbound_store_file_v2(${src.id}::uuid, ${pushNonce}::text, ${fileName}::text, ${sha}::text, ${bytes.length}::int, ${sealed}::bytea, ${scanStatus}::text, ${signature}::text) AS j`),

  private async lookup(code: string): Promise<SourceRow | null> {
    const r = await this.inJob((tx) => tx.$queryRaw<{ j: SourceRow | null }[]>(Prisma.sql`SELECT intfw_inbound_source_for(${code}::text) AS j`));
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

  // ------------------------------------------------------------------ the pull job
  /**
   * Pulls the due sources once each (9433): GET the configured https URL (resolved again and pinned at pull time, body capped
   * at the signed-push limit; see pullJsonBody) and feed the JSON body through inbound_receive, the same
   * map, type checks, daily cap, dry run and request log as a signed push. A refused address, redirect, non-2xx, oversized or JSON failure is logged as a
   * rejected request (reason pull_failed). pull_last_at is marked on every attempt, so the interval is the only throttle. Never throws.
   */
  pullDue(): Promise<number> {
    if (this.busy) return this.busy as Promise<number>;
    const p = (async () => {
      const due = await this.inJob((tx) => tx.$queryRaw<{ source_id: string; url: string; token_enc: string | null }[]>(Prisma.sql`SELECT * FROM inbound_pull_due(10::int)`));
      let done = 0;
      for (const d of due) {
        try {
          const token = d.token_enc ? decryptSecret(this.key(), d.source_id, d.token_enc).toString("utf8") : null;
          const body: unknown = await pullJsonBody(d.url, token);
          const text = JSON.stringify(body);
          await this.inJob((tx) =>
            tx.$queryRaw(Prisma.sql`SELECT inbound_receive(${d.source_id}::uuid, ${"pull"}::text, ${"pull"}::text, ${bodySha256(text)}::text, ${bodySha256(text)}::text, ${text}::jsonb) AS j`),
          );
        } catch (e: unknown) {
          this.log.warn(`inbound pull of ${d.source_id} failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
          await this.inJob((tx) => tx.$queryRaw(Prisma.sql`SELECT inbound_reject(${d.source_id}::uuid, ${"pull"}::text, ${"pull"}::text, ${"pull_failed"}::text)`)).catch(() => undefined);
        } finally {
          await this.inJob((tx) => tx.$queryRaw(Prisma.sql`SELECT inbound_pull_mark(${d.source_id}::uuid)`)).catch(() => undefined);
        }
        done += 1;
      }
      return done;
    })()
      .catch((e: unknown) => {
        this.log.warn(`inbound pull failed: ${e instanceof Error ? e.message.split("\n")[0] : "unknown"}`);
        return 0;
      })
      .finally(() => {
        this.busy = null;
      });
    this.busy = p;
    return p;
  }

          await this.inJob((tx) => tx.$queryRaw(Prisma.sql`SELECT inbound_reject(${d.source_id}::uuid, ${"pull"}::text, ${"pull"}::text, ${"pull_failed"}::text)`)).catch((err: unknown) => { console.warn('[p1] inbound.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
          await this.inJob((tx) => tx.$queryRaw(Prisma.sql`SELECT inbound_pull_mark(${d.source_id}::uuid)`)).catch((err: unknown) => { console.warn('[p1] inbound.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
}
