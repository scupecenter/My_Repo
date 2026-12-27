import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client";
import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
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
import { outboundArchiveSchema, outboundChannelKeySchema, outboundChannelSchema, outboundCustomChannelSchema, outboundDestinationSchema, outboundInboundSchema, outboundEnabledPutSchema, outboundReasonSchema } from "./outbound.schema";
import { checkWebhookUrl, requestPinnedHttpsMeta, resolveWebhookUrl, retryAfterOf } from "./pinned-https";
import { activationProof, activationProofValid, proofFingerprint, ACTIVATION_PROOF_TTL_MS, connectorPackage, connectorReportRows, connectorMobileStatus, mapInboundRow } from "./framework/connector-package";

const EVERY_MS = 30_000;

/** HMAC-SHA256 over `<timestamp>.<body>`, hex. The receiver recomputes it with the shared secret. */
export function signPayload(secret: string, timestamp: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
}

export const OUTBOUND_REPLAY_WINDOW_SECONDS = 300;
/** HMAC-SHA256 over `<timestamp>.<nonce>.<delivery>.<body>`, hex (ARCH46-27). */
export function signDelivery(secret: string, timestamp: string, nonce: string, deliveryId: string, body: string): string {
  return createHmac("sha256", secret).update(`${timestamp}.${nonce}.${deliveryId}.${body}`).digest("hex");
}
/** Signed headers of one attempt: fresh timestamp+nonce, stable delivery id (receiver dedup key). */
export function webhookDeliveryHeaders(secret: string, deliveryId: string, body: string, nowMs: number = Date.now(), nonce: string = randomBytes(16).toString("hex")): Record<string, string> {
  const ts = String(Math.floor(nowMs / 1000));
  return { "x-sham-timestamp": ts, "x-sham-nonce": nonce, "x-sham-delivery": deliveryId,
    "x-sham-signature": `sha256=${signDelivery(secret, ts, nonce, deliveryId, body)}` };
}
/** Receiver-side verification: window, well-formed nonce/delivery, constant-time signature. Never throws. */
export function verifyDelivery(secret: string, headers: Record<string, string | undefined>, body: string, nowMs: number = Date.now(), windowSeconds: number = OUTBOUND_REPLAY_WINDOW_SECONDS): boolean {
  const ts = headers["x-sham-timestamp"]; const nonce = headers["x-sham-nonce"];
  const deliveryId = headers["x-sham-delivery"]; const sig = headers["x-sham-signature"];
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
    if (b.active && (b.kind === "webhook" || b.kind === "chat" || CUSTOM_KEY.test(b.kind))) {
      // Test-fingerprint gate (packages 6/9): activating, or changing
      // target/events/registers/secret while on, needs a recent successful
      // Test Connection of exactly this destination. Create OFF, test, activate.
      const stored = id ? (await this.db.tx.$queryRaw<{ j: { kind: string; target: string; events: string[]; registers?: string[]; active: boolean; secret_enc: string | null } }[]>(Prisma.sql`
        SELECT admin_outbound_destination_test_target(${did}::uuid) AS j`))[0]!.j : null;
      const effectiveEnc = enc ?? stored?.secret_enc ?? "";
      const changed = !stored || !stored.active || stored.kind !== b.kind || stored.target !== target
        || JSON.stringify([...stored.events].sort()) !== JSON.stringify([...b.events].sort())
        || JSON.stringify([...(stored.registers ?? [])].sort()) !== JSON.stringify([...b.registers].sort())
        || effectiveEnc !== (stored.secret_enc ?? "");
      const gateConfig = { id: did, kind: b.kind, target, events: [...b.events].sort(), registers: [...b.registers].sort() };
      if (changed && !activationProofValid(this.key(), b.activation_proof, b.kind, gateConfig, effectiveEnc)) {
        throw problems.validation([{ path: "/active", code: "invalid",
          message: "Test this destination successfully before activating it. Save it off, run Test Connection, then activate within 10 minutes without changing target, events, registers or secret." }]);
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

  /** GET /settings/integrations/outbound/deliveries?limit=&cursor= (cursor pagination, no 100 cap). */
  async deliveries(auth: AuthContext, limitRaw?: string, cursor?: string) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const limit = Math.min(200, Math.max(1, Number(limitRaw) || 100));
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_outbound_deliveries_page(${limit}::int, ${cursor ?? null}::text) AS j`);
    return r[0]!.j;
  }

  /** POST destinations/:id/test-connection: pinned test post while OFF; proof on success. */
  async testConnection(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const did = parse(uuidSchema, id);
    const b = parse(outboundReasonSchema, raw);
    const t = (await this.db.tx.$queryRaw<{ j: { kind: string; target: string; events: string[]; registers?: string[]; secret_enc: string | null } }[]>(Prisma.sql`
      SELECT admin_outbound_destination_test_target(${did}::uuid) AS j`))[0]!.j;
    let error: string | null = null;
    if (CUSTOM_KEY.test(t.kind)) {
      const ch = (await this.db.tx.$queryRaw<{ j: { definition: CustomChannelDefinition; secret_enc: string | null } }[]>(Prisma.sql`
        SELECT admin_custom_channel_test_target(${t.kind}::text) AS j`))[0]!.j;
      const def = ch.definition;
      const errs = validateCustomChannel(def);
      if (errs.length || def.key !== t.kind) error = "definition not valid";
      else if (def.auth !== "none" && !ch.secret_enc) error = "no key";
      else {
        const secret = ch.secret_enc ? decryptSecret(this.key(), `outbound-channel:${t.kind}`, ch.secret_enc).toString("utf8") : "";
        const req = buildCustomRequest(def, { to: t.target, text: "Test connection", key: did, title: "Test connection", event: "test", link: "", at: new Date().toISOString() }, secret);
        error = await this.postGuardedForTest(req.url, req.headers, req.body, req.method);
      }
    } else if (t.kind === "webhook" || t.kind === "chat") {
      const url = t.kind === "chat" && t.secret_enc ? decryptSecret(this.key(), did, t.secret_enc).toString("utf8") : t.target;
      const secret = t.kind === "webhook" && t.secret_enc ? decryptSecret(this.key(), did, t.secret_enc).toString("utf8") : "";
      const body = JSON.stringify({ event: "test", title: "Test connection", at: new Date().toISOString() });
      const headers: Record<string, string> = { "content-type": "application/json", ...(secret ? webhookDeliveryHeaders(secret, randomUUID(), body) : {}) };
      error = await this.postGuardedForTest(url, headers, body, "POST");
    } else error = "Test Connection is available for webhook, chat and custom destinations.";
    if (error) return { ok: false, detail: error, fingerprint: null, activation_proof: null };
    const exp = Date.now() + ACTIVATION_PROOF_TTL_MS;
    const proof = activationProof(this.key(), t.kind,
      { id: did, kind: t.kind, target: t.target, events: [...t.events].sort(), registers: [...(t.registers ?? [])].sort() }, t.secret_enc ?? "", exp);
    return { ok: true, detail: "The provider accepted the test post.", fingerprint: proofFingerprint(proof),
      activation_proof: proof, activation_proof_expires_at: new Date(exp).toISOString(), reason: b.reason };
  }

  private async postGuardedForTest(url: string, headers: Record<string, string>, body: string, method: string): Promise<string | null> {
    const bad = await checkWebhookUrl(url);
    if (bad) return `provider URL refused: ${bad}`;
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) return resolved.error;
    try {
      const meta = await requestPinnedHttpsMeta(resolved.target, { method, headers, body });
      return meta.status >= 200 && meta.status < 300 ? null : `provider answered ${meta.status}`;
    } catch { return "provider request failed"; }
  }

  /** DELETE destination (full-delete lifecycle): deliveries + destination + sealed secret; audit stays. */
  async deleteDestination(_auth: AuthContext, id: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const did = parse(uuidSchema, id);
    const b = parse(outboundReasonSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_delete_outbound_destination(${did}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** DELETE custom channel (full-delete lifecycle): definition + sealed secret + its destinations. */
  async deleteCustomChannel(_auth: AuthContext, key: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const ck = parse(outboundChannelKeySchema, key);
    if (!CUSTOM_KEY.test(ck)) throw problems.validation([{ path: "/key", code: "invalid", message: "Only a custom channel can be deleted this way." }]);
    const b = parse(outboundReasonSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_delete_custom_channel(${ck}::text, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** POST channels/:key/test-connection: real pinned send through the saved custom definition while OFF. */
  async testCustomChannel(_auth: AuthContext, key: string, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const ck = parse(outboundChannelKeySchema, key);
    if (!CUSTOM_KEY.test(ck)) throw problems.validation([{ path: "/key", code: "invalid", message: "Only a custom channel can be tested this way." }]);
    parse(outboundReasonSchema, raw);
    const ch = (await this.db.tx.$queryRaw<{ j: { definition: CustomChannelDefinition; sender: string; templates: Record<string, unknown>; max_attempts?: number; backoff_minutes?: number[]; secret_enc: string | null } }[]>(Prisma.sql`
      SELECT admin_custom_channel_test_target(${ck}::text) AS j`))[0]!.j;
    const def = ch.definition;
    const errs = validateCustomChannel(def);
    if (errs.length || def.key !== ck) return { ok: false, detail: "definition not valid", fingerprint: null, activation_proof: null };
    if (def.auth !== "none" && !ch.secret_enc) return { ok: false, detail: "no key", fingerprint: null, activation_proof: null };
    const secret = ch.secret_enc ? decryptSecret(this.key(), `outbound-channel:${ck}`, ch.secret_enc).toString("utf8") : "";
    const req = buildCustomRequest(def, { to: def.sender || "test", text: "Test connection", key: ck, title: "Test connection", event: "test", link: "", at: new Date().toISOString() }, secret);
    const error = await this.postGuardedForTest(req.url, req.headers, req.body, req.method);
    if (error) return { ok: false, detail: error, fingerprint: null, activation_proof: null };
    const exp = Date.now() + ACTIVATION_PROOF_TTL_MS;
    const proof = activationProof(this.key(), ck,
      { channel: ck, definition: def as unknown as Record<string, unknown>, sender: ch.sender, templates: ch.templates,
        max_attempts: ch.max_attempts ?? def.max_attempts, backoff_minutes: ch.backoff_minutes ?? def.backoff_minutes },
      ch.secret_enc ?? "", exp);
    return { ok: true, detail: "The provider accepted the test post.", fingerprint: proofFingerprint(proof),
      activation_proof: proof, activation_proof_expires_at: new Date(exp).toISOString() };
  }

  /** GET catalogue: unified packages 6/9 entries + Report Center rows (no secret material). */
  async connectorCatalogue(auth: AuthContext) {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const ov = (await this.db.tx.$queryRaw<{ j: { destinations?: { kind: string; active: boolean; dead?: number }[] } }[]>`SELECT admin_outbound_overview() AS j`)[0]!.j;
    const chs = (await this.db.tx.$queryRaw<{ j: { channels?: { channel: string; enabled: boolean; dead_24h?: number }[] } }[]>`SELECT admin_outbound_channels() AS j`)[0]!.j;
    const custom = (chs.channels ?? []).filter((c) => CUSTOM_KEY.test(c.channel));
    const hooks = (ov.destinations ?? []).filter((d) => d.kind === "webhook");
    const states = {
      custom: { enabled: custom.some((c) => c.enabled), deadLetters: custom.reduce((n, c) => n + (c.dead_24h ?? 0), 0) },
      webhooks: { enabled: hooks.some((d) => d.active), deadLetters: hooks.reduce((n, d) => n + (d.dead ?? 0), 0) },
    };
    return { tab: 2, tab_key: "messaging_notifications",
      tab_label_en: "Messaging & notifications", tab_label_ar: "المراسلة والإشعارات",
      packages: [connectorPackage("custom"), connectorPackage("webhooks")],
      report_rows: connectorReportRows(states).filter((r) => r.key === "custom" || r.key === "webhooks"),
      mobile_status: connectorMobileStatus(states, "en").filter((r) => r.key === "custom" || r.key === "webhooks"),
      mobile_status_ar: connectorMobileStatus(states, "ar").filter((r) => r.key === "custom" || r.key === "webhooks") };
  }

  /** POST /settings/integrations/outbound/inbound: map one inbound row
   * (custom field map + FK resolution) and apply it under the conflict
   * policy through the database door; dedupe UNIQUE(destination, external). */
  async inboundApply(_auth: AuthContext, raw: unknown) {
    await this.access.requireAdmin("admin.settings", "edit");
    const b = parse(outboundInboundSchema, raw);
    const { mapped, warnings, error } = mapInboundRow(b.field_map, b.row,
      (entity, externalId) => b.fk_links[entity]?.[externalId] ?? null);
    if (error) throw problems.validation([{ path: "/field_map", code: "invalid", message: error }]);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`
      SELECT admin_outbound_inbound_apply(${b.destination_id}::uuid, ${b.external_id}::text,
        ${JSON.stringify(mapped)}::jsonb, ${b.conflict_policy}::text,
        ${b.local ? JSON.stringify(b.local) : null}::jsonb,
        ${b.provider_updated_at ?? null}::timestamptz, ${b.local_updated_at ?? null}::timestamptz,
        ${b.reason}::text) AS j`);
    return { ...(r[0]!.j as Record<string, unknown>), mapped, warnings };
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
      // Test-fingerprint gate (package 6): enabling, or changing
      // secret/sender/templates/attempts/backoff while on, needs a recent
      // successful channel Test Connection bound to the exact configuration.
      const ch = (await this.db.tx.$queryRaw<{ j: { enabled: boolean; definition: CustomChannelDefinition; sender: string; templates: Record<string, unknown>; max_attempts?: number; backoff_minutes?: number[]; secret_enc: string | null } }[]>(Prisma.sql`
        SELECT admin_custom_channel_test_target(${ck}::text) AS j`))[0]!.j;
      const effectiveEnc = b.clear_key ? "" : (enc ?? ch.secret_enc ?? "");
      const changed = !ch.enabled || effectiveEnc !== (ch.secret_enc ?? "")
        || b.sender !== ch.sender
        || JSON.stringify(b.templates) !== JSON.stringify(ch.templates ?? {})
        || b.max_attempts !== (ch.max_attempts ?? ch.definition.max_attempts)
        || JSON.stringify(b.backoff_minutes) !== JSON.stringify(ch.backoff_minutes ?? ch.definition.backoff_minutes);
      const gateConfig = { channel: ck, definition: ch.definition as unknown as Record<string, unknown>,
        sender: b.sender, templates: b.templates, max_attempts: b.max_attempts, backoff_minutes: b.backoff_minutes };
      if (changed && !activationProofValid(this.key(), b.activation_proof, ck, gateConfig, effectiveEnc)) {
        throw problems.validation([{ path: "/enabled", code: "invalid",
          message: "Test this custom channel successfully before enabling it. Run Test Connection, then enable within 10 minutes without changing sender, templates, attempts, backoff or secret." }]);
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
  private async post(d: { id?: string; destination_id: string; url: string; secret_enc: string; payload: unknown; kind?: string }): Promise<{ ok: boolean; http: number | null; error: string | null; retryAfterSeconds?: number }> {
    try {
      if (d.kind === "chat") return await this.postChat(d);
      const resolved = await resolveWebhookUrl(d.url);
      if ("error" in resolved) return { ok: false, http: null, error: resolved.error };
      const secret = decryptSecret(this.key(), d.destination_id, d.secret_enc).toString("utf8");
      const body = JSON.stringify(d.payload);
      // Replay expiry (ARCH46-27): fresh timestamp+nonce per attempt, stable
      // delivery id for receiver dedup, signature over all three plus body.
      const headers = webhookDeliveryHeaders(secret, d.id ?? randomUUID(), body);
      const meta = await requestPinnedHttpsMeta(resolved.target, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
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
/** "slack", "teams" or "signed" (an HMAC webhook or an email): worked out from the kind and the host, so no column is needed (N-094 format, 0.15.2785+). */
export function destinationFormat(kind: string, target: string): "signed" | "slack" | "teams" {
  if (kind !== "chat") return "signed";
  try {
    return new URL(target).hostname.toLowerCase() === "hooks.slack.com" ? "slack" : "teams";
  } catch {
    return "teams";
  }
}

/** Adds `format` to each destination of an overview result. */
export function withFormat<T extends { [k: string]: unknown }>(j: T): T {
  const ds = (j as { destinations?: unknown }).destinations;
  if (!Array.isArray(ds)) return j;
  return { ...j, destinations: ds.map((d) => (d && typeof d === "object" ? { ...(d as Record<string, unknown>), format: destinationFormat(String((d as { kind?: unknown }).kind ?? ""), String((d as { target?: unknown }).target ?? "")) } : d)) };
}
