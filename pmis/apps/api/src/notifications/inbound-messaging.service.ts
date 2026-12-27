import { Injectable } from "@nestjs/common";
import { createHash } from "node:crypto";
import { AccessService } from "../access/access.service";
import type { AuthContext } from "../auth/auth.types";
import { problems } from "../common/problem";
import { DbService } from "../db/db.service";
import {
  parseSmsInbound, parseTelegramUpdate, parseWhatsappWebhook,
  telegramSecretOk, whatsappSignatureOk, type InboundMessage,
} from "./inbound-messaging.rules";

/**
 * Package 45 inside carrier #3887. Activation-only: settings key
 * notifications.inbound OFF by default, sealed app secret / bot secret
 * token / SMPP credentials in Settings (never returned), zero env,
 * signature verification before any write, idempotency by provider
 * message id through inbound_message_record (999764), replies/commands/
 * statuses linked to the local ticket/permit/register reference.
 */
@Injectable()
export class InboundMessagingService {
  constructor(private readonly db: DbService, private readonly access: AccessService) {}

  private async settings(): Promise<Record<string, unknown>> {
    const r = await this.db.tx.$queryRaw<{ value: Record<string, unknown> }[]>`
      SELECT value FROM public.settings WHERE key = 'notifications.inbound'`;
    return r[0]?.value ?? { enabled: false };
  }

  private async record(msg: InboundMessage): Promise<unknown> {
    const j = JSON.stringify(msg);
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>`SELECT inbound_message_record(${j}::jsonb) AS j`;
    return r[0]?.j;
  }

  async whatsappVerify(mode: string, token: string): Promise<boolean> {
    const s = await this.settings();
    const expected = String(s.whatsapp_verify_token ?? "");
    return mode === "subscribe" && expected.length > 0 && token === expected;
  }

  async whatsapp(rawBody: string, signature: string): Promise<unknown> {
    const s = await this.settings();
    if (s.enabled !== true) throw problems.badRequest("notifications.inbound is off in Settings.");
    if (!whatsappSignatureOk(String(s.whatsapp_app_secret ?? ""), rawBody, signature)) {
      throw problems.forbidden("action_forbidden", "WhatsApp signature refused.");
    }
    const parsed = parseWhatsappWebhook(JSON.parse(rawBody || "{}") as Record<string, unknown>);
    const recorded: unknown[] = [];
    for (const msg of parsed.messages) recorded.push(await this.record(msg));
    // Delivery statuses are recorded too, idempotent per message+status.
    const statuses: unknown[] = [];
    for (const st of parsed.statuses) {
      statuses.push(await this.record({
        channel: "whatsapp", provider_message_id: `${st.provider_message_id}:${st.status}`,
        from: st.recipient, text: st.status, command: "status", ref: null,
      }));
    }
    return { received: true, messages: recorded, statuses };
  }

  async telegram(secretHeader: string, update: Record<string, unknown>): Promise<unknown> {
    const s = await this.settings();
    if (s.enabled !== true) throw problems.badRequest("notifications.inbound is off in Settings.");
    if (!telegramSecretOk(String(s.telegram_secret_token ?? ""), secretHeader)) {
      throw problems.forbidden("action_forbidden", "Telegram secret token refused.");
    }
    const msg = parseTelegramUpdate(update);
    return { received: true, message: msg ? await this.record(msg) : null };
  }

  async sms(auth: AuthContext, secret: string, raw: { from?: string; text?: string; message_id?: string }): Promise<unknown> {
    if (!(await this.access.hasGrant(auth, "notifications", "create"))) throw problems.forbidden();
    const s = await this.settings();
    if (s.enabled !== true) throw problems.badRequest("notifications.inbound is off in Settings.");
    // An authenticated user alone must not forge inbound SMS: the gateway
    // secret from Settings is required, fail-closed when unconfigured.
    const expected = String(s.sms_secret ?? "");
    if (!expected || secret !== expected) {
      throw problems.forbidden("action_forbidden", "SMS gateway secret refused.");
    }
    const msg = parseSmsInbound(raw);
    if (!msg.provider_message_id || !msg.from) throw problems.badRequest("message_id and from are required");
    return this.record(msg);
  }

  /** Full delete: config + secrets wiped, inbound back to OFF. */
  async wipe(auth: AuthContext): Promise<unknown> {
    if (!(await this.access.hasGrant(auth, "notifications", "create"))) throw problems.forbidden();
    await this.db.tx.$queryRaw`SELECT admin_save_setting('notifications.inbound'::text, 'global'::text, NULL::text, NULL::uuid, NULL::text,
      ${JSON.stringify({ enabled: false, smpp_host: null, smpp_port: 2775, smpp_system_id: null })}::jsonb,
      'inbound messaging full delete'::text, NULL::text)`;
    return { key: "notifications.inbound", wiped: true, enabled: false };
  }

  /** Test Connection: config completeness + fingerprint, no secret shown. */
  async testConnection(auth: AuthContext): Promise<unknown> {
    if (!(await this.access.hasGrant(auth, "notifications", "create"))) throw problems.forbidden();
    const s = await this.settings();
    const checks = {
      whatsapp: Boolean(s.whatsapp_app_secret),
      telegram: Boolean(s.telegram_secret_token),
      smpp: Boolean(s.smpp_host && s.smpp_system_id),
    };
    const { whatsapp_app_secret: _a, whatsapp_verify_token: _v, telegram_secret_token: _t,
      sms_secret: _sms, smpp_password: _p, ...visible } = s;
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ ...visible, secrets: checks })).digest("hex");
    return { ok: Object.values(checks).some(Boolean), checks, enabled: s.enabled === true, fingerprint };
  }
}
