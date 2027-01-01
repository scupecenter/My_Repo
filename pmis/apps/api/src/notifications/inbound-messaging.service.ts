import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { vaultForConfig, type Vault } from "../integrations/framework/secret-vault";
import { problems } from "../common/problem";
import { APP_CONFIG, type AppConfig } from "../config/config";
import { DbCallService } from "../db/db-call.service";
import { Prisma } from "../generated/prisma/client";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/pinned-https";
import { applyContext } from "../common/context";
import { createHash } from "node:crypto";
import {
  inboundConfig, inboundConfigError, inboundFingerprint, inboundTestFresh, parseSmsInbound, parseTelegramUpdate,
  parseWhatsappWebhook, secretEqual, telegramSecretOk, whatsappSignatureOk, INBOUND_SECRET_NAMES,
  type InboundConfig, type InboundMessage, type InboundSecretName,
} from "./inbound-messaging.rules";
import { SmppClient } from "./smpp-client";

/**
 * Package 45 inside carrier #3887 (outbound stays package 16).
 * Activation-only: notifications.inbound OFF by default; channel secrets
 * sealed in the one integration vault (intfw_connections row
 * inbound_messaging, one vault envelope holding the secret map, write-only,
 * never in settings, never returned, zero env); enabling requires a
 * successful real Test Connection whose fingerprint matches the current
 * config + sealed-secret set. Inbound is signature-verified before any
 * write, deduplicated by provider message id into inbound_messages (FK to
 * the local ticket/permit register record); ACK/DONE/STATUS apply for a
 * sender mapped in Settings, APPROVE/REJECT run the register's own
 * reg_transition_record door as the mapped user. SMPP is a real
 * bind_transceiver client session, reconciled while enabled.
 */
@Injectable()
export class InboundMessagingService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger("inbound-messaging");
  private timer: NodeJS.Timeout | undefined;
  private smpp: SmppClient | null = null;
  private smppFingerprint = "";
  private smppFailures = 0;
  private smppNextAt = 0;

  constructor(
    private readonly calls: DbCallService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    const tick = () => void this.reconcileSmpp().catch((err) => { console.warn('inbound-messaging.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    tick();
    this.timer = setInterval(tick, 60_000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.smpp?.unbind().catch((err) => { console.warn('inbound-messaging.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    this.smpp = null;
  }

  /** The one integration secret vault (9991), same key ring as every connector. */
  private vault(): Vault {
    try {
      return vaultForConfig(this.config);
    } catch {
      throw problems.badRequest("The encryption key is not configured.");
    }
  }

  private async settings(): Promise<InboundConfig> {
    const r = await this.calls.rows<{ j: Record<string, unknown> }>(Prisma.sql`
      SELECT inbound_config_get() AS j`);
    return inboundConfig(r[0]?.j);
  }

  /**
   * The vault envelope unsealed in memory only; plaintext never leaves this
   * service. Also returns a SHA-256 digest per secret name (bound to the
   * envelope): the Test fingerprint binds to those digests, so rotating a
   * secret value (not only adding/removing one) invalidates a previous test.
   */
  private async secretState(): Promise<{
    values: Partial<Record<InboundSecretName, string>>;
    digests: Record<string, string>;
  }> {
    const rows = await this.calls.rows<{ name: string; secret_enc: string }>(Prisma.sql`
      SELECT name, secret_enc FROM inbound_secrets_runtime()`);
    const values: Partial<Record<InboundSecretName, string>> = {};
    const digests: Record<string, string> = {};
    const envelope = rows[0]?.secret_enc;
    if (envelope) {
      try {
        const parsed = JSON.parse(
          this.vault().decrypt("inbound_messaging", envelope)) as Record<string, unknown>;
        for (const name of INBOUND_SECRET_NAMES) {
          const value = parsed[name];
          if (typeof value !== "string" || !value) continue;
          values[name] = value;
          digests[name] = createHash("sha256").update(`${envelope}:${name}`).digest("hex");
        }
      } catch {
        this.log.warn("inbound vault envelope does not unseal; treated as absent");
      }
    }
    return { values, digests };
  }

  private async secrets(): Promise<Partial<Record<InboundSecretName, string>>> {
    return (await this.secretState()).values;
  }

  /**
   * Use-door gate: while enabled, the stored successful Test Connection
   * fingerprint must still match the live config + sealed-secret set.
   * Any edit (including a secret rotated through another door) invalidates
   * the test and inbound refuses until a fresh test passes.
   */
  private testMatches(cfg: InboundConfig, digests: Record<string, string>): boolean {
    return cfg.last_test?.ok === true
      && cfg.last_test.fingerprint === inboundFingerprint(cfg, digests);
  }

  private hasSecret(secrets: Partial<Record<InboundSecretName, string>>): Record<string, boolean> {
    return Object.fromEntries(INBOUND_SECRET_NAMES.map((n) => [n, Boolean(secrets[n])]));
  }

  private async record(msg: InboundMessage): Promise<Record<string, unknown>> {
    const j = JSON.stringify(msg);
    // Signed job context: the record door emits to the one
    // automation_event_outbox, whose intake requires an actor or a named job.
    const out = await this.calls.clientTransaction(async (tx) => {
      await applyContext(tx, {
        ip: null, userAgent: null, requestId: null, via: "job", userId: null,
        jobName: "inbound_messaging",
      });
      const r = await this.calls.rowsIn<{ j: Record<string, unknown> }>(tx, Prisma.sql`
        SELECT inbound_message_record(${j}::jsonb) AS j`);
      return r[0]?.j ?? { ok: false };
    });
    if (out.needs_decision === true) return { ...out, decision: await this.applyDecision(msg, out) };
    return out;
  }

  /** APPROVE/REJECT through the register's own door as the mapped user: matrix, levels, step-up and projection stay the register's. */
  private async applyDecision(msg: InboundMessage, rec: Record<string, unknown>): Promise<unknown> {
    const recordId = String(rec.register_record_id ?? "");
    const userId = String(rec.mapped_user_id ?? "");
    const version = Number(rec.record_version ?? 0);
    const action = msg.command === "reject" ? "reject"
      : rec.record_state === "in_review" ? "review" : "approve";
    const note = `Inbound ${msg.command.toUpperCase()} ${msg.ref ?? ""} via ${msg.channel}`;
    let ok = false;
    let detail: string;
    try {
      await this.calls.clientTransaction(async (tx) => {
        await applyContext(tx, {
          ip: null, userAgent: null, requestId: null, via: "api", userId,
          jobName: "inbound_messaging",
        });
        await this.calls.rowsIn(tx, Prisma.sql`SELECT reg_transition_record(${recordId}::uuid, ${version}::int,
          ${action}::text, ${note}::text, false) AS j`);
      });
      ok = true;
      detail = `${action} applied on ${String(rec.register_key ?? "register")} record ${msg.ref ?? ""}`;
    } catch (e) {
      detail = e instanceof Error ? e.message.split("\n")[0]!.slice(0, 300) : "decision refused";
    }
    const r = await this.calls.rows<{ j: unknown }>(Prisma.sql`
      SELECT inbound_apply_result(${String(rec.id)}::uuid, ${ok}::boolean, ${detail}::text) AS j`);
    return r[0]?.j;
  }

  async whatsappVerify(mode: string, token: string): Promise<boolean> {
    const cfg = await this.settings();
    if (!cfg.enabled) return false;
    const state = await this.secretState();
    if (!this.testMatches(cfg, state.digests)) return false;
    const secrets = state.values;
    const expected = secrets.whatsapp_verify_token ?? "";
    return mode === "subscribe" && secretEqual(expected, token);
  }

  async whatsapp(rawBody: string, signature: string): Promise<unknown> {
    const cfg = await this.settings();
    if (!cfg.enabled) throw problems.badRequest("notifications.inbound is off in Settings.");
    const state = await this.secretState();
    if (!this.testMatches(cfg, state.digests)) {
      throw problems.badRequest("Run Test Connection first: the configuration changed since the last successful test.");
    }
    const secrets = state.values;
    if (!whatsappSignatureOk(secrets.whatsapp_app_secret ?? "", rawBody, signature)) {
      throw problems.forbidden("action_forbidden", "WhatsApp signature refused.");
    }
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(rawBody || "{}") as Record<string, unknown>;
    } catch {
      throw problems.badRequest("WhatsApp webhook body is not JSON.");
    }
    const parsed = parseWhatsappWebhook(payload);
    // A payload for a different phone number on the same app is not ours.
    if (cfg.whatsapp_phone_number_id
      && parsed.messages.some((m) => m.to && m.to !== cfg.whatsapp_phone_number_id)) {
      throw problems.forbidden("action_forbidden", "WhatsApp phone number id refused.");
    }
    const messages: unknown[] = [];
    for (const msg of parsed.messages) messages.push(await this.record(msg));
    const statuses: unknown[] = [];
    for (const st of parsed.statuses) {
      // A delivery status is a recorded reply, never a STATUS command.
      statuses.push(await this.record({
        channel: "whatsapp", provider_message_id: `${st.provider_message_id}:${st.status}`,
        from: st.recipient, text: st.status, command: "reply", ref: null,
      }));
    }
    return { received: true, messages, statuses };
  }

  async telegram(secretHeader: string, update: Record<string, unknown>): Promise<unknown> {
    const cfg = await this.settings();
    if (!cfg.enabled) throw problems.badRequest("notifications.inbound is off in Settings.");
    const state = await this.secretState();
    if (!this.testMatches(cfg, state.digests)) {
      throw problems.badRequest("Run Test Connection first: the configuration changed since the last successful test.");
    }
    const secrets = state.values;
    if (!telegramSecretOk(secrets.telegram_secret_token ?? "", secretHeader)) {
      throw problems.forbidden("action_forbidden", "Telegram secret token refused.");
    }
    const msg = parseTelegramUpdate(update);
    return { received: true, message: msg ? await this.record(msg) : null };
  }

  async sms(auth: AuthContext, secret: string, raw: { from?: string; text?: string; message_id?: string }): Promise<unknown> {
    if (!(await this.access.hasGrant(auth, "notifications", "create"))) throw problems.forbidden();
    const cfg = await this.settings();
    if (!cfg.enabled) throw problems.badRequest("notifications.inbound is off in Settings.");
    const state = await this.secretState();
    if (!this.testMatches(cfg, state.digests)) {
      throw problems.badRequest("Run Test Connection first: the configuration changed since the last successful test.");
    }
    const secrets = state.values;
    const expected = secrets.sms_secret ?? "";
    if (!secretEqual(expected, secret)) {
      throw problems.forbidden("action_forbidden", "SMS gateway secret refused.");
    }
    const msg = parseSmsInbound(raw ?? {});
    if (!msg.provider_message_id || msg.provider_message_id.length > 255 || !msg.from || msg.from.length > 64) {
      throw problems.badRequest("message_id (at most 255) and from (at most 64) are required");
    }
    return this.record(msg);
  }

  /** Settings screen read: config + secret presence + fingerprint. No secret value, ever. */
  async getSettings(auth: AuthContext): Promise<unknown> {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.settings();
    const state = await this.secretState();
    const has = this.hasSecret(state.values);
    const fingerprint = inboundFingerprint(cfg, state.digests);
    return {
      ...cfg, has_secret: has, fingerprint,
      test_matches: cfg.last_test?.ok === true && cfg.last_test.fingerprint === fingerprint,
    };
  }

  /**
   * Settings save: secrets arrive write-only and are sealed before storage;
   * the config value never carries a secret. Enabling is refused unless a
   * successful Test Connection fingerprint matches this exact config.
   */
  async saveSettings(auth: AuthContext, raw: Record<string, unknown>): Promise<unknown> {
    void auth;
    await this.access.requireAdmin("admin.settings", "edit");
    const reason = String(raw.reason ?? "").trim();
    if (!reason) throw problems.badRequest("A reason is required.");
    const current = await this.settings();
    const rawConfig = (raw.config as Record<string, unknown> | undefined) ?? raw;
    const next = inboundConfig({ ...current, ...rawConfig });
    next.last_test = current.last_test;
    const configError = inboundConfigError({ ...current, ...rawConfig }, next);
    if (configError) throw problems.badRequest(configError);
    // Seal prospective secrets and check the enabling fingerprint BEFORE
    // writing anything: a refused enable must not leave rotated secrets
    // behind under the old (possibly enabled) configuration.
    const state = await this.secretState();
    const secretInput = (raw.secrets ?? {}) as Record<string, unknown>;
    const nextSecrets: Partial<Record<InboundSecretName, string>> = { ...state.values };
    let secretsTouched = false;
    for (const name of INBOUND_SECRET_NAMES) {
      const value = secretInput[name];
      if (value === undefined) continue;
      secretsTouched = true;
      if (value !== null && typeof value !== "string") {
        throw problems.badRequest(`Secret ${name} must be a string or null.`);
      }
      if (typeof value === "string" && value.length > 512) {
        throw problems.badRequest(`Secret ${name} is too long.`);
      }
      if (typeof value === "string" && value.length > 0) nextSecrets[name] = value;
      else delete nextSecrets[name];
    }
    // One vault envelope for the whole secret map, or a clear when the map
    // is empty; untouched secrets keep the stored envelope byte for byte.
    const vault = secretsTouched ? this.vault() : null;
    const envelope = vault && Object.keys(nextSecrets).length > 0
      ? vault.encrypt("inbound_messaging", JSON.stringify(nextSecrets)) : null;
    const clearSecrets = secretsTouched && envelope === null;
    const digests: Record<string, string> = {};
    for (const name of INBOUND_SECRET_NAMES) {
      if (!nextSecrets[name]) continue;
      digests[name] = envelope
        ? createHash("sha256").update(`${envelope}:${name}`).digest("hex")
        : state.digests[name]!;
    }
    const fingerprint = inboundFingerprint(next, digests);
    if (next.enabled && !(next.last_test?.ok === true && next.last_test.fingerprint === fingerprint
      && inboundTestFresh(next.last_test))) {
      throw problems.badRequest(
        "Run Test Connection first: enabling requires a fresh (24h) successful test whose fingerprint matches the current configuration.");
    }
    // One atomic door: config + the vault envelope change, or nothing.
    const r = await this.calls.rows<{ j: Record<string, unknown> }>(Prisma.sql`
      SELECT inbound_config_save_with_secrets(
        ${JSON.stringify(next)}::jsonb, ${envelope}::text,
        ${vault?.activeKeyId ?? null}::text, ${clearSecrets}::boolean,
        ${reason}::text) AS j`);
    void this.reconcileSmpp().catch((err) => { console.warn('inbound-messaging.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    const saved = inboundConfig(r[0]?.j);
    const after = await this.secretState();
    const hasAfter = this.hasSecret(after.values);
    const fingerprintAfter = inboundFingerprint(saved, after.digests);
    return {
      ...saved, has_secret: hasAfter, fingerprint: fingerprintAfter,
      test_matches: saved.last_test?.ok === true && saved.last_test.fingerprint === fingerprintAfter,
    };
  }

  /** Full delete: config + every sealed secret wiped, inbound back to OFF, SMPP unbound. */
  async wipe(auth: AuthContext, raw: Record<string, unknown>): Promise<unknown> {
    void auth;
    await this.access.requireAdmin("admin.settings", "edit");
    const reason = String(raw?.reason ?? "inbound messaging full delete").trim()
      || "inbound messaging full delete";
    // Subscription cleanup: drop the Telegram webhook registration while
    // the sealed bot token still exists (best-effort, pinned-https).
    const before = await this.secrets().catch(() => ({} as Partial<Record<InboundSecretName, string>>));
    if (before.telegram_bot_token) {
      await this.pinnedGet(
        `https://api.telegram.org/bot${before.telegram_bot_token}/deleteWebhook`, {},
      ).catch((err) => { console.warn('inbound-messaging.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    }
    const r = await this.calls.rows<{ j: unknown }>(Prisma.sql`
      SELECT inbound_wipe(${reason}::text) AS j`);
    await this.smpp?.unbind().catch((err) => { console.warn('inbound-messaging.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    this.smpp = null;
    this.smppFingerprint = "";
    return r[0]?.j;
  }

  private async pinnedGet(url: string, headers: Record<string, string>): Promise<{ status: number; body: string }> {
    const resolved = await resolveWebhookUrl(url);
    if ("error" in resolved) throw new Error(resolved.error);
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: "GET", headers, timeoutMs: 10_000, maxResponseBytes: 64 * 1024,
    });
    return { status: res.status, body: res.body.toString("utf8") };
  }

  /**
   * Real Test Connection: Telegram getMe with the sealed bot token,
   * WhatsApp Graph phone-number read with the sealed access token, and a
   * real SMPP bind_transceiver + enquire_link + unbind. A channel with no
   * credentials is reported not_configured, never ok. The result is stored
   * with its fingerprint; enabling checks that fingerprint.
   */
  async testConnection(auth: AuthContext): Promise<unknown> {
    void auth;
    await this.access.requireAdmin("admin.settings", "edit");
    const cfg = await this.settings();
    const state = await this.secretState();
    const secrets = state.values;
    const checks: Record<string, { state: string; detail: string }> = {};
    // A partially configured channel is a failed test, never a silent
    // not_configured beside another channel's ok: enabling must not switch
    // on a half-built channel that was never proved.
    const partial = (channel: string, present: boolean[], detail: string): boolean => {
      if (present.some(Boolean) && !present.every(Boolean)) {
        checks[channel] = { state: "failed", detail };
        return true;
      }
      return false;
    };
    if (partial("telegram", [Boolean(secrets.telegram_bot_token), Boolean(secrets.telegram_secret_token)],
      "Telegram needs both the sealed bot token and the sealed secret token")) {
      // recorded as failed above
    } else if (secrets.telegram_bot_token) {
      try {
        const res = await this.pinnedGet(
          `https://api.telegram.org/bot${secrets.telegram_bot_token}/getMe`, {});
        const body = JSON.parse(res.body || "{}") as { ok?: boolean; result?: { username?: string } };
        checks.telegram = res.status === 200 && body.ok === true
          ? { state: "ok", detail: `bot @${body.result?.username ?? ""}` }
          : { state: "failed", detail: `Telegram getMe answered ${res.status}` };
      } catch {
        checks.telegram = { state: "failed", detail: "Telegram getMe could not be reached" };
      }
    } else {
      checks.telegram = { state: "not_configured", detail: "no sealed Telegram bot token" };
    }
    if (partial("whatsapp", [
      Boolean(secrets.whatsapp_access_token), Boolean(cfg.whatsapp_phone_number_id),
      Boolean(secrets.whatsapp_app_secret), Boolean(secrets.whatsapp_verify_token),
    ], "WhatsApp needs the phone number id and all three sealed secrets (app secret, verify token, access token)")) {
      // recorded as failed above
    } else if (secrets.whatsapp_access_token && cfg.whatsapp_phone_number_id) {
      try {
        const res = await this.pinnedGet(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.whatsapp_phone_number_id)}?fields=verified_name,display_phone_number`,
          { authorization: `Bearer ${secrets.whatsapp_access_token}` });
        checks.whatsapp = res.status === 200
          ? { state: "ok", detail: "Graph phone number read succeeded" }
          : { state: "failed", detail: `WhatsApp Graph answered ${res.status}` };
      } catch {
        checks.whatsapp = { state: "failed", detail: "WhatsApp Graph could not be reached" };
      }
    } else {
      checks.whatsapp = { state: "not_configured", detail: "no sealed WhatsApp access token or phone number id" };
    }
    if (partial("smpp", [Boolean(cfg.smpp_host), Boolean(cfg.smpp_system_id), Boolean(secrets.smpp_password)],
      "SMPP needs host, system id and the sealed password together")) {
      // recorded as failed above
    } else if (cfg.smpp_host && cfg.smpp_system_id && secrets.smpp_password) {
      const client = new SmppClient({
        host: cfg.smpp_host, port: cfg.smpp_port, tls: cfg.smpp_tls,
        systemId: cfg.smpp_system_id, password: secrets.smpp_password,
      });
      try {
        await client.bind();
        await client.enquireLink();
        checks.smpp = { state: "ok", detail: `bind_transceiver and enquire_link succeeded${cfg.smpp_tls ? " over TLS" : ""}` };
      } catch (e) {
        checks.smpp = { state: "failed", detail: e instanceof Error ? e.message : "SMPP bind failed" };
      } finally {
        await client.unbind().catch((err) => { console.warn('inbound-messaging.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
      }
    } else {
      checks.smpp = { state: "not_configured", detail: "SMPP host, system id or sealed password missing" };
    }
    checks.sms = secrets.sms_secret
      ? { state: "ok", detail: "sealed SMS gateway secret present (inbound-only channel)" }
      : { state: "not_configured", detail: "no sealed SMS gateway secret" };
    const states = Object.values(checks).map((c) => c.state);
    const ok = states.includes("ok") && !states.includes("failed");
    const fingerprint = inboundFingerprint(cfg, state.digests);
    await this.calls.rows(Prisma.sql`
      SELECT inbound_test_result_save(${fingerprint}::text, ${ok}::boolean) AS j`);
    return { ok, checks, enabled: cfg.enabled, fingerprint };
  }

  async listMessages(auth: AuthContext, limit: number, before?: string, beforeId?: string): Promise<unknown> {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    if (Boolean(before) !== Boolean(beforeId)) {
      throw problems.badRequest("Cursor pagination needs before and before_id together.");
    }
    if (before && Number.isNaN(Date.parse(before))) {
      throw problems.badRequest("before must be an ISO timestamp.");
    }
    if (beforeId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(beforeId)) {
      throw problems.badRequest("before_id must be a uuid.");
    }
    const r = await this.calls.rows<{ j: unknown }>(Prisma.sql`
      SELECT inbound_messages_list(${limit}::int, ${before ?? null}::timestamptz, ${beforeId ?? null}::uuid) AS j`);
    const items = (Array.isArray(r[0]?.j) ? r[0].j : []) as Record<string, unknown>[];
    const last = items[items.length - 1];
    return {
      items,
      next_cursor: items.length === limit && last
        ? { before: last.created_at, before_id: last.id } : null,
    };
  }

  /** Keep one live SMPP bind while enabled and configured; retry on the reconcile tick with the config fingerprint as the change key. */
  private async reconcileSmpp(): Promise<void> {
    const cfg = await this.settings();
    const state = await this.secretState();
    const secrets = state.values;
    const fingerprint = inboundFingerprint(cfg, state.digests);
    const wanted = cfg.enabled && this.testMatches(cfg, state.digests)
      && Boolean(cfg.smpp_host && cfg.smpp_system_id && secrets.smpp_password);
    if (!wanted) {
      if (this.smpp) await this.smpp.unbind().catch((err) => { console.warn('inbound-messaging.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
      this.smpp = null;
      this.smppFingerprint = "";
      return;
    }
    if (this.smpp?.bound && this.smppFingerprint === fingerprint) {
      // Keepalive: a half-open socket still reads bound; enquire_link on
      // the reconcile tick proves the session or forces a rebind next tick.
      try {
        await this.smpp.enquireLink();
        return;
      } catch {
        await this.smpp.unbind().catch((err) => { console.warn('inbound-messaging.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
        this.smpp = null;
        this.smppFingerprint = "";
        this.log.warn("SMPP enquire_link failed; will rebind on the next tick");
        return;
      }
    }
    if (Date.now() < this.smppNextAt && this.smppFingerprint === fingerprint) return;
    if (this.smpp) await this.smpp.unbind().catch((err) => { console.warn('inbound-messaging.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
    const client = new SmppClient({
      host: cfg.smpp_host!, port: cfg.smpp_port, tls: cfg.smpp_tls,
      systemId: cfg.smpp_system_id!, password: secrets.smpp_password!,
      onDeliver: async (msg) => { await this.record(msg); },
    });
    this.smpp = client;
    this.smppFingerprint = fingerprint;
    try {
      await client.bind();
      this.smppFailures = 0;
      this.smppNextAt = 0;
      this.log.log("SMPP bind_transceiver established");
    } catch (e) {
      this.log.warn(`SMPP bind failed: ${e instanceof Error ? e.message : "unknown"}`);
      // Exponential backoff: 60s, 120s, 240s ... capped at 15 minutes.
      this.smppFailures += 1;
      this.smppNextAt = Date.now() + Math.min(60_000 * 2 ** (this.smppFailures - 1), 900_000);
    }
  }
}
