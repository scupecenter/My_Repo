import { Injectable } from "@nestjs/common";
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

  async whatsapp(rawBody: string, signature: string): Promise<unknown> {
    const s = await this.settings();
    if (s.enabled !== true) throw problems.badRequest("notifications.inbound is off in Settings.");
    if (!whatsappSignatureOk(String(s.whatsapp_app_secret ?? ""), rawBody, signature)) {
      throw problems.forbidden("action_forbidden", "WhatsApp signature refused.");
    }
    const parsed = parseWhatsappWebhook(JSON.parse(rawBody || "{}") as Record<string, unknown>);
    const recorded: unknown[] = [];
    for (const msg of parsed.messages) recorded.push(await this.record(msg));
    return { received: true, messages: recorded, statuses: parsed.statuses };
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

  async sms(auth: AuthContext, raw: { from?: string; text?: string; message_id?: string }): Promise<unknown> {
    if (!(await this.access.hasGrant(auth, "notifications", "create"))) throw problems.forbidden();
    const s = await this.settings();
    if (s.enabled !== true) throw problems.badRequest("notifications.inbound is off in Settings.");
    return this.record(parseSmsInbound(raw));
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
    return { ok: Object.values(checks).some(Boolean), checks, enabled: s.enabled === true };
  }
}
