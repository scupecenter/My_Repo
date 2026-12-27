import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from "@nestjs/common";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { decryptSecret, encryptSecret, parseEncKey } from "../auth/totp";
import { problems } from "../common/problem";
import { APP_CONFIG, type AppConfig } from "../config/config";
import { DbService } from "../db/db.service";
import { requestPinnedHttpsBody, resolveWebhookUrl } from "../integrations/outbound.service";
import { applyContext } from "../logs/context";
import {
  inboundConfig, inboundFingerprint, parseSmsInbound, parseTelegramUpdate, parseWhatsappWebhook,
  telegramSecretOk, whatsappSignatureOk, INBOUND_SECRET_NAMES,
  type InboundConfig, type InboundMessage, type InboundSecretName,
} from "./inbound-messaging.rules";
import { SmppClient } from "./smpp-client";

/**
 * Package 45 inside carrier #3887 (outbound stays package 16).
 * Activation-only: notifications.inbound OFF by default; channel secrets
 * sealed AES-256-GCM in inbound_secrets (AAD inbound:<name>, write-only,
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

  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    const tick = () => void this.reconcileSmpp().catch(() => undefined);
    tick();
    this.timer = setInterval(tick, 60_000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.timer) clearInterval(this.timer);
    await this.smpp?.unbind().catch(() => undefined);
    this.smpp = null;
  }

  private key(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw problems.badRequest("The encryption key is not configured.");
    return k;
  }

  private async settings(): Promise<InboundConfig> {
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT inbound_config_get() AS j`;
    return inboundConfig(r[0]?.j);
  }

  /** Sealed envelopes unsealed in memory only; plaintext never leaves this service. */
  private async secrets(): Promise<Partial<Record<InboundSecretName, string>>> {
    const rows = await this.db.tx.$queryRaw<{ name: string; secret_enc: string }[]>`
      SELECT name, secret_enc FROM inbound_secrets_runtime()`;
    const out: Partial<Record<InboundSecretName, string>> = {};
    for (const row of rows) {
      if (!(INBOUND_SECRET_NAMES as readonly string[]).includes(row.name)) continue;
      try {
        out[row.name as InboundSecretName] =
          decryptSecret(this.key(), `inbound:${row.name}`, row.secret_enc).toString("utf8");
      } catch {
        this.log.warn(`inbound secret ${row.name} does not unseal; treated as absent`);
      }
    }
    return out;
  }

  private hasSecret(secrets: Partial<Record<InboundSecretName, string>>): Record<string, boolean> {
    return Object.fromEntries(INBOUND_SECRET_NAMES.map((n) => [n, Boolean(secrets[n])]));
  }

  private async record(msg: InboundMessage): Promise<Record<string, unknown>> {
    const j = JSON.stringify(msg);
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT inbound_message_record(${j}::jsonb) AS j`;
    const out = r[0]?.j ?? { ok: false };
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
    const note = `Inbound ${msg.command.toUpperCase()} ${msg.ref ?? ""} via ${msg.channel} from ${msg.from}`;
    let ok = false;
    let detail = "";
    try {
      await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, {
          ip: null, userAgent: null, requestId: null, via: "api", userId,
          jobName: "inbound_messaging",
        });
        await tx.$queryRaw`SELECT reg_transition_record(${recordId}::uuid, ${version}::int,
          ${action}::text, ${note}::text, false) AS j`;
      });
      ok = true;
      detail = `${action} applied on ${String(rec.register_key ?? "register")} record ${msg.ref ?? ""}`;
    } catch (e) {
      detail = e instanceof Error ? e.message.split("\n")[0]!.slice(0, 300) : "decision refused";
    }
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`
      SELECT inbound_apply_result(${String(rec.id)}::uuid, ${ok}::boolean, ${detail}::text) AS j`;
    return r[0]?.j;
  }

  async whatsappVerify(mode: string, token: string): Promise<boolean> {
    const cfg = await this.settings();
    if (!cfg.enabled) return false;
    const secrets = await this.secrets();
    const expected = secrets.whatsapp_verify_token ?? "";
    return mode === "subscribe" && expected.length > 0 && token === expected;
  }

  async whatsapp(rawBody: string, signature: string): Promise<unknown> {
    const cfg = await this.settings();
    if (!cfg.enabled) throw problems.badRequest("notifications.inbound is off in Settings.");
    const secrets = await this.secrets();
    if (!whatsappSignatureOk(secrets.whatsapp_app_secret ?? "", rawBody, signature)) {
      throw problems.forbidden("action_forbidden", "WhatsApp signature refused.");
    }
    const parsed = parseWhatsappWebhook(JSON.parse(rawBody || "{}") as Record<string, unknown>);
    const messages: unknown[] = [];
    for (const msg of parsed.messages) messages.push(await this.record(msg));
    const statuses: unknown[] = [];
    for (const st of parsed.statuses) {
      statuses.push(await this.record({
        channel: "whatsapp", provider_message_id: `${st.provider_message_id}:${st.status}`,
        from: st.recipient, text: st.status, command: "status", ref: null,
      }));
    }
    return { received: true, messages, statuses };
  }

  async telegram(secretHeader: string, update: Record<string, unknown>): Promise<unknown> {
    const cfg = await this.settings();
    if (!cfg.enabled) throw problems.badRequest("notifications.inbound is off in Settings.");
    const secrets = await this.secrets();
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
    const secrets = await this.secrets();
    const expected = secrets.sms_secret ?? "";
    if (!expected || secret !== expected) {
      throw problems.forbidden("action_forbidden", "SMS gateway secret refused.");
    }
    const msg = parseSmsInbound(raw);
    if (!msg.provider_message_id || !msg.from) throw problems.badRequest("message_id and from are required");
    return this.record(msg);
  }

  /** Settings screen read: config + secret presence + fingerprint. No secret value, ever. */
  async getSettings(auth: AuthContext): Promise<unknown> {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const cfg = await this.settings();
    const has = this.hasSecret(await this.secrets());
    const fingerprint = inboundFingerprint(cfg, has);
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
    const next = inboundConfig({ ...current, ...(raw.config as Record<string, unknown> ?? raw) });
    next.last_test = current.last_test;
    const secretInput = (raw.secrets ?? {}) as Record<string, unknown>;
    for (const name of INBOUND_SECRET_NAMES) {
      const value = secretInput[name];
      if (value === undefined) continue;
      const envelope = typeof value === "string" && value.length > 0
        ? encryptSecret(this.key(), `inbound:${name}`, Buffer.from(value, "utf8"))
        : null;
      await this.db.tx.$queryRaw`SELECT inbound_secret_set(${name}::text, ${envelope}::text, ${reason}::text) AS j`;
    }
    const has = this.hasSecret(await this.secrets());
    const fingerprint = inboundFingerprint(next, has);
    if (next.enabled && !(next.last_test?.ok === true && next.last_test.fingerprint === fingerprint)) {
      throw problems.badRequest(
        "Run Test Connection first: enabling requires a successful test whose fingerprint matches the current configuration.");
    }
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`
      SELECT inbound_config_save(${JSON.stringify(next)}::jsonb, ${reason}::text) AS j`;
    void this.reconcileSmpp().catch(() => undefined);
    return { ...inboundConfig(r[0]?.j), has_secret: has, fingerprint };
  }

  /** Full delete: config + every sealed secret wiped, inbound back to OFF, SMPP unbound. */
  async wipe(auth: AuthContext, raw: Record<string, unknown>): Promise<unknown> {
    void auth;
    await this.access.requireAdmin("admin.settings", "edit");
    const reason = String(raw?.reason ?? "inbound messaging full delete").trim()
      || "inbound messaging full delete";
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`
      SELECT inbound_wipe(${reason}::text) AS j`;
    await this.smpp?.unbind().catch(() => undefined);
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
    const secrets = await this.secrets();
    const checks: Record<string, { state: string; detail: string }> = {};
    if (secrets.telegram_bot_token) {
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
    if (secrets.whatsapp_access_token && cfg.whatsapp_phone_number_id) {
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
    if (cfg.smpp_host && cfg.smpp_system_id && secrets.smpp_password) {
      const client = new SmppClient({
        host: cfg.smpp_host, port: cfg.smpp_port,
        systemId: cfg.smpp_system_id, password: secrets.smpp_password,
      });
      try {
        await client.bind();
        await client.enquireLink();
        checks.smpp = { state: "ok", detail: "bind_transceiver and enquire_link succeeded" };
      } catch (e) {
        checks.smpp = { state: "failed", detail: e instanceof Error ? e.message : "SMPP bind failed" };
      } finally {
        await client.unbind().catch(() => undefined);
      }
    } else {
      checks.smpp = { state: "not_configured", detail: "SMPP host, system id or sealed password missing" };
    }
    checks.sms = secrets.sms_secret
      ? { state: "ok", detail: "sealed SMS gateway secret present (inbound-only channel)" }
      : { state: "not_configured", detail: "no sealed SMS gateway secret" };
    const states = Object.values(checks).map((c) => c.state);
    const ok = states.includes("ok") && !states.includes("failed");
    const fingerprint = inboundFingerprint(cfg, this.hasSecret(secrets));
    const stored: InboundConfig = {
      ...cfg, last_test: { fingerprint, ok, at: new Date().toISOString() },
    };
    await this.db.tx.$queryRaw`
      SELECT inbound_config_save(${JSON.stringify(stored)}::jsonb, ${"inbound test connection"}::text) AS j`;
    return { ok, checks, enabled: cfg.enabled, fingerprint };
  }

  async listMessages(auth: AuthContext, limit: number, before?: string, beforeId?: string): Promise<unknown> {
    void auth;
    await this.access.requireAdmin("admin.settings", "view");
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`
      SELECT inbound_messages_list(${limit}::int, ${before ?? null}::timestamptz, ${beforeId ?? null}::uuid) AS j`;
    return { items: r[0]?.j ?? [] };
  }

  /** Keep one live SMPP bind while enabled and configured; retry on the reconcile tick with the config fingerprint as the change key. */
  private async reconcileSmpp(): Promise<void> {
    const cfg = await this.settings();
    const secrets = await this.secrets();
    const fingerprint = inboundFingerprint(cfg, this.hasSecret(secrets));
    const wanted = cfg.enabled && Boolean(cfg.smpp_host && cfg.smpp_system_id && secrets.smpp_password);
    if (!wanted) {
      if (this.smpp) await this.smpp.unbind().catch(() => undefined);
      this.smpp = null;
      this.smppFingerprint = "";
      return;
    }
    if (this.smpp?.bound && this.smppFingerprint === fingerprint) return;
    if (this.smpp) await this.smpp.unbind().catch(() => undefined);
    const client = new SmppClient({
      host: cfg.smpp_host!, port: cfg.smpp_port,
      systemId: cfg.smpp_system_id!, password: secrets.smpp_password!,
      onDeliver: async (msg) => { await this.record(msg); },
    });
    this.smpp = client;
    this.smppFingerprint = fingerprint;
    try {
      await client.bind();
      this.log.log("SMPP bind_transceiver established");
    } catch (e) {
      this.log.warn(`SMPP bind failed: ${e instanceof Error ? e.message : "unknown"}`);
      this.smppFingerprint = ""; // next tick retries (bounded backoff by tick)
    }
  }
}
