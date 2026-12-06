import { Injectable, Logger } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { Inject } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { RateLimiter } from "../auth/rate-limiter";
import { decryptSecret, encryptSecret, parseEncKey } from "../auth/totp";
import { parseIfMatch } from "../common/etag";
import { problems } from "../common/problem";
import { parse, uuidSchema } from "../common/zod";
import { APP_CONFIG, AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { applyContext, jobContext } from "../logs/context";
import { INBOUND_PER_MINUTE, INBOUND_WINDOW_S, inboundArchiveSchema, inboundCallSchema, inboundEnabledPutSchema, inboundSourceSchema } from "./inbound.schema";

interface OverviewJson { enabled: boolean; version: number; [k: string]: unknown }

/** HMAC-SHA256 over `<timestamp>.<body>`, hex: the same scheme the outbound webhooks sign with. */
export function inboundSignature(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

/** True when `given` (`sha256=<hex>`) is the signature of the call. Constant time. */
export function signatureMatches(secret: string, timestamp: string, body: string, given: string | undefined): boolean {
  const m = /^sha256=([0-9a-f]{64})$/i.exec(given ?? "");
  if (!m) return false;
  const want = Buffer.from(inboundSignature(secret, timestamp, body), "hex");
  const got = Buffer.from(m[1]!.toLowerCase(), "hex");
  return want.length === got.length && timingSafeEqual(want, got);
}

/**
 * FT-06: inbound webhooks, off by default. The admin doors need admin.settings. The secret of a source is made here, encrypted with the existing key
 * (AES-256-GCM, the source id is the authenticated data), shown once and never returned again. A call is checked (switch, source, timestamp window,
 * signature, replay) and then creates one in-app notice for the recipients of the source; it can change nothing else.
 */
@Injectable()
export class InboundService {
  private readonly log = new Logger("inbound");
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly limiter: RateLimiter,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private key(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest("The encryption key is not configured.");
    return k;
  }

  async overview(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: OverviewJson }[]>`SELECT admin_inbound_overview() AS j`;
    return r[0]!.j;
  }

  async setEnabled(_auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const version = parseIfMatch(ifMatch);
    const b = parse(inboundEnabledPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: OverviewJson }[]>(Prisma.sql`SELECT admin_save_inbound_enabled(${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  /** POST (id undefined) and PUT /settings/integrations/inbound/sources[/:id]. A new or rotated secret comes back once, as `secret`. */
  async saveSource(_auth: AuthContext, id: string | undefined, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(inboundSourceSchema, raw);
    const sid = id ? parse(uuidSchema, id) : randomUUID();
    const secret = !id || b.rotate_secret ? randomBytes(32).toString("hex") : null;
    const enc = secret ? encryptSecret(this.key(), sid, Buffer.from(secret, "utf8")) : null;
    const r = await this.db.tx.$queryRaw<{ j: OverviewJson }[]>(Prisma.sql`
      SELECT admin_save_inbound_source(${sid}::uuid, ${b.label}::text, ${enc}::text, ${b.recipients}::uuid[], ${b.link_path ?? null}::text, ${b.active}::boolean, ${b.reason}::text) AS j`);
    return { ...r[0]!.j, source_id: sid, url_path: `/integrations/inbound/${sid}`, ...(secret ? { secret } : {}) };
  }

  async archive(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const sid = parse(uuidSchema, id);
    const b = parse(inboundArchiveSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: OverviewJson }[]>(Prisma.sql`SELECT admin_archive_inbound_source(${sid}::uuid, ${b.archived}::boolean, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  async events(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT admin_inbound_events(100::int) AS j`;
    return { items: r[0]!.j };
  }

  // ------------------------------------------------------------------ the public receive
  private async door<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    return this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext("inbound_receive"));
      return fn(tx);
    });
  }

  /**
   * POST /integrations/inbound/:key. Every refusal that could tell a stranger something answers the same 404 (switch off, unknown, archived or
   * inactive source) or 401 (bad signature, stale timestamp, no delivery id). Returns 'accepted' or 'duplicate'.
   */
  async receive(keyParam: string, ip: string, headers: Record<string, string | string[] | undefined>, rawBody: Buffer | undefined, parsed: unknown): Promise<"accepted" | "duplicate"> {
    const id = uuidSchema.safeParse(keyParam);
    if (!id.success) throw problems.notFound();
    const wait = await this.limiter.hit(`inbound:${id.data}:${ip}`, INBOUND_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    const enc = await this.door((tx) => tx.$queryRaw<{ s: string | null }[]>(Prisma.sql`SELECT inbound_source_for_receive(${id.data}::uuid) AS s`)).then((r) => r[0]?.s ?? null);
    if (!enc) throw problems.notFound();
    const h = (n: string) => { const v = headers[n]; return Array.isArray(v) ? v[0] : v; };
    const ts = h("x-gsdn-timestamp") ?? "";
    const delivery = h("x-gsdn-delivery") ?? "";
    const note = (status: string, reason: string | null, title: string | null, message: string | null) =>
      this.door((tx) => tx.$queryRaw<{ s: string }[]>(Prisma.sql`SELECT inbound_note(${id.data}::uuid, ${status}::text, ${reason}::text, ${delivery.slice(0, 100) || null}::text, ${title}::text, ${message}::text) AS s`)).then((r) => r[0]?.s);
    const reject = async (reason: string): Promise<never> => {
      await note("rejected", reason, null, null).catch(() => undefined);
      throw problems.unauthenticated();
    };
    if (!/^\d{9,12}$/.test(ts) || Math.abs(Date.now() / 1000 - Number(ts)) > INBOUND_WINDOW_S) return reject("stale_timestamp");
    if (!/^[A-Za-z0-9_-]{8,100}$/.test(delivery)) return reject("no_delivery_id");
    if (!rawBody) return reject("no_body");
    let secret: string;
    try {
      secret = decryptSecret(this.key(), id.data, enc).toString("utf8");
    } catch {
      this.log.warn("inbound source key could not be opened");
      throw problems.notFound();
    }
    if (!signatureMatches(secret, ts, rawBody.toString("utf8"), h("x-gsdn-signature"))) return reject("bad_signature");
    const call = inboundCallSchema.safeParse(parsed);
    if (!call.success) {
      await note("rejected", "bad_payload", null, null).catch(() => undefined);
      throw problems.validation([{ path: "/title", code: "invalid", message: "A title of 1 to 200 characters." }]);
    }
    const st = await note("accepted", null, call.data.title, call.data.message ?? null);
    if (st === "off") throw problems.notFound();
    return st === "duplicate" ? "duplicate" : "accepted";
  }
}
