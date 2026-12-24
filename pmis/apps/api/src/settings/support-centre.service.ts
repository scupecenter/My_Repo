import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { ProblemException, problems } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbService } from '../db/db.service';
import { ClamdScanner } from '../documents/clamav';
import { makeVault } from '../integrations/framework/secret-vault';
import { parseEncKey } from '../common/totp';
import { MailService } from '../mail/mail.service';
import { SupportAccessService } from '../security/support-access.service';
import {
  assertAttachmentContent, assertWebhookUrl, containsEicar, redactDiagnostics, redactText, sha256Hex, validateAttachment, webhookSignature,
  DELIVERY_MODES, TICKET_CATEGORIES, TICKET_PRIORITIES,
} from './support-centre-core';

const reason = z.string().trim().min(3).max(1000);
const settingsBody = z.object({
  company_name: z.string().trim().max(200), company_email: z.string().trim().max(320),
  company_phone: z.string().trim().max(64), company_whatsapp: z.string().trim().max(64),
  working_hours: z.string().trim().max(200), portal_url: z.string().trim().max(500),
  emergency_note: z.string().trim().max(1000),
  ticketing_enabled: z.boolean(), delivery_mode: z.enum(DELIVERY_MODES),
  webhook_url: z.string().trim().max(500), webhook_secret: z.string().max(500).optional(),
  allowed_roles_to_open_ticket: z.array(z.string().trim().min(1).max(64)).max(50),
  include_diagnostics_default: z.boolean(), max_attachment_mb: z.number().int().min(1).max(100),
  redact_extra_patterns: z.array(z.string().max(500)).max(50),
  break_glass_enabled: z.boolean(), break_glass_max_ttl_hours: z.number().int().min(1).max(168),
  break_glass_require_ticket_ref: z.boolean(), reason,
}).strict();
const ticketBody = z.object({
  title: z.string().trim().min(3).max(300), body: z.string().trim().min(3).max(20000),
  category: z.enum(TICKET_CATEGORIES), priority: z.enum(TICKET_PRIORITIES),
  delivery_mode: z.enum(DELIVERY_MODES).optional(), include_diagnostics: z.boolean().optional(),
  diagnostics: z.unknown().optional(), reason: reason.optional(),
}).strict();
const attachBody = z.object({
  name: z.string().trim().min(1).max(255), content_type: z.string().trim().min(1).max(128),
  content_base64: z.string().min(1).max(150_000_000),
}).strict();
const transitionBody = z.object({ to: z.enum(['sent', 'acknowledged', 'in_progress', 'resolved', 'closed']), reason }).strict();
const breakGlassBody = z.object({
  to_user_id: z.guid(), rights: z.array(z.string()).min(1).max(10), hours: z.number().int().min(1).max(168),
  ticket_ref: z.string().trim().max(32).optional(), reason,
}).strict();

type Json = Record<string, unknown>;

/**
 * Support Centre + tickets + break-glass (items 124-129, migration 9704),
 * over the existing SupportAccess delegation (0291) — no parallel system.
 * Contact details come from support.* settings only. Tickets are delivered by
 * email (default, the mail outbox), HMAC webhook (secret sealed in the Secret
 * Vault), air-gapped file download, or multi; failures are recorded, retried
 * on demand and dead-lettered after 3 attempts with a file fallback.
 */
@Injectable()
export class SupportCentreService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly mail: MailService,
    private readonly supportAccess: SupportAccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async setting(key: string): Promise<unknown> {
    const rows = await this.db.tx.$queryRaw<{ value: unknown }[]>(Prisma.sql`SELECT value FROM settings WHERE key = ${key}`);
    return rows[0]?.value ?? null;
  }
  private async str(key: string): Promise<string> { const v = await this.setting(key); return typeof v === 'string' ? v : ''; }
  private async requireAdmin(): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw problems.forbidden('action_forbidden', 'Only a System Admin manages support settings.');
  }
  private vault() { return makeVault(this.config.fileEnc, parseEncKey(this.config.totpEncKey)); }

  async config_(): Promise<Json> {
    await this.db.tx.$queryRaw(Prisma.sql`SELECT support_break_glass_sweep()`);
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT support_centre_config() AS r`);
    return rows[0]!.r;
  }

  async saveSettings(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.requireAdmin();
    const b = parse(settingsBody, raw);
    if (b.portal_url && !b.portal_url.startsWith('https://')) throw problems.validation([{ path: '/portal_url', code: 'invalid', message: 'support.portal_url must be https.' }]);
    if (b.webhook_url) { try { assertWebhookUrl(b.webhook_url); } catch (e) { throw problems.validation([{ path: '/webhook_url', code: 'invalid', message: e instanceof Error ? e.message : 'Invalid webhook URL.' }]); } }
    await this.stepUp.require(auth);
    const entries: [string, unknown][] = [
      ['support.company_name', b.company_name], ['support.company_email', b.company_email],
      ['support.company_phone', b.company_phone], ['support.company_whatsapp', b.company_whatsapp],
      ['support.working_hours', b.working_hours], ['support.portal_url', b.portal_url],
      ['support.emergency_note', b.emergency_note], ['support.ticketing_enabled', b.ticketing_enabled],
      ['support.delivery_mode', b.delivery_mode], ['support.webhook_url', b.webhook_url],
      ['support.allowed_roles_to_open_ticket', b.allowed_roles_to_open_ticket],
      ['support.include_diagnostics_default', b.include_diagnostics_default],
      ['support.max_attachment_mb', b.max_attachment_mb], ['support.redact_extra_patterns', b.redact_extra_patterns],
      ['support.break_glass_enabled', b.break_glass_enabled],
      ['support.break_glass_max_ttl_hours', b.break_glass_max_ttl_hours],
      ['support.break_glass_require_ticket_ref', b.break_glass_require_ticket_ref],
    ];
    for (const [key, value] of entries) {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT admin_save_setting(${key}::text, 'global'::text, NULL::text, NULL::uuid, NULL::text, ${JSON.stringify(value)}::jsonb, ${b.reason}::text, NULL::int) AS j`);
    }
    if (b.webhook_secret) {
      const envelope = this.vault().encrypt('support.webhook_secret', b.webhook_secret);
      await this.db.tx.$queryRaw(Prisma.sql`SELECT support_secret_set('support.webhook_secret'::text, ${envelope}::text)`);
    }
    return this.adminSettings();
  }

  async adminSettings(): Promise<Json> {
    await this.requireAdmin();
    const rows = await this.db.tx.$queryRaw<{ key: string; value: unknown }[]>(
      Prisma.sql`SELECT key, value FROM settings WHERE key LIKE 'support.%'`);
    const settings = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    const secret = await this.db.tx.$queryRaw<{ v: string | null }[]>(Prisma.sql`SELECT support_secret_get('support.webhook_secret'::text) AS v`);
    return { settings, webhook_secret_set: Boolean(secret[0]?.v) };
  }

  /** Redacted diagnostics preview: exactly what would be attached, shown before the ticket is sent. */
  async diagnosticsPreview(raw: unknown): Promise<Json> {
    const b = parse(z.object({ diagnostics: z.unknown() }).strict(), raw);
    const extra = (await this.setting('support.redact_extra_patterns')) as string[] | null;
    return { diagnostics: redactDiagnostics(b.diagnostics ?? {}, Array.isArray(extra) ? extra : []) as Json };
  }

  async createTicket(auth: AuthContext, raw: unknown): Promise<Json> {
    void auth;
    const b = parse(ticketBody, raw);
    const extra = (await this.setting('support.redact_extra_patterns')) as string[] | null;
    const patterns = Array.isArray(extra) ? extra : [];
    const include = b.include_diagnostics ?? ((await this.setting('support.include_diagnostics_default')) !== false);
    const diagnostics = include ? redactDiagnostics(b.diagnostics ?? {}, patterns) : null;
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`
      SELECT support_ticket_create(${b.title}::text, ${redactText(b.body, patterns)}::text, ${b.category}::text, ${b.priority}::text,
        ${b.delivery_mode ?? null}::text, ${include}::boolean, ${diagnostics === null ? null : JSON.stringify(diagnostics)}::jsonb,
        ${b.reason ?? 'Support ticket opened'}::text) AS r`);
    return rows[0]!.r;
  }

  async listTickets(): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT support_ticket_list(100) AS r`);
    return { items: rows[0]!.r };
  }

  async getTicket(id: string): Promise<Json> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT support_ticket_json(${id}::uuid) AS r`);
    return rows[0]!.r;
  }

  async attach(id: string, raw: unknown): Promise<Json> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(attachBody, raw);
    const content = Buffer.from(b.content_base64, 'base64');
    const maxMb = Number((await this.setting('support.max_attachment_mb')) ?? 10) || 10;
    try { validateAttachment(b.name, b.content_type, content.length, maxMb); assertAttachmentContent(b.content_type, content); } catch (e) {
      throw problems.validation([{ path: '/attachment', code: 'invalid', message: e instanceof Error ? e.message : 'Invalid attachment.' }]);
    }
    if (containsEicar(content)) {
      throw problems.validation([{ path: '/attachment', code: 'infected', message: 'The attachment failed the virus scan (EICAR signature) and was not stored.' }]);
    }
    let scanState = 'unscanned';
    if (this.config.scan.mode === 'clamd') {
      const scanner = new ClamdScanner({ socket: this.config.scan.socket, host: this.config.scan.host, port: this.config.scan.port, timeoutMs: this.config.scan.timeoutMs });
      try {
        const verdict = await scanner.scan(content);
        if (verdict.infected) {
          throw problems.validation([{ path: '/attachment', code: 'infected', message: 'The attachment failed the virus scan and was not stored.' }]);
        }
        scanState = 'clean';
      } catch {
        if (this.config.scan.onFailure === 'fail_closed') throw new ProblemException(503, 'service_unavailable', { detail: 'The virus scanner is unavailable; the attachment was refused (fail closed).' });
        scanState = 'unscanned';
      }
    }
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`
      SELECT support_ticket_attach(${id}::uuid, ${b.name}::text, ${b.content_type}::text, ${sha256Hex(content)}::text,
        ${scanState}::text, ${content}::bytea) AS r`);
    return rows[0]!.r;
  }

  private ticketText(t: Json): string {
    const lines = [
      `Reference: ${String(t.ref)}`, `Priority: ${String(t.priority)}`, `Category: ${String(t.category)}`,
      `Title: ${String(t.title)}`, '', String(t.body), '',
    ];
    if (t.include_diagnostics && t.diagnostics) lines.push('Diagnostics (redacted):', JSON.stringify(t.diagnostics, null, 2));
    const atts = (t.attachments as Json[] | undefined) ?? [];
    if (atts.length) lines.push('', `Attachments: ${atts.map((a) => `${String(a.name)} (${String(a.size_bytes)} bytes, sha256 ${String(a.sha256)}, scan ${String(a.scan_state)})`).join('; ')}`);
    return lines.join('\n').slice(0, 19000);
  }

  private async recordDelivery(ticketId: string, channel: string, ok: boolean, error: string | null): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`
      SELECT support_delivery_record(${ticketId}::uuid, ${channel}::text, ${ok}::boolean, ${error}::text) AS r`);
    return rows[0]!.r;
  }

  /** Deliver per mode; each channel outcome is recorded (DLQ after 3 attempts). Returns deliveries + file fallback. */
  async deliver(id: string): Promise<Json> {
    const t = await this.getTicket(id);
    const mode = String(t.delivery_mode ?? 'email');
    const channels = mode === 'multi' ? ['email', 'webhook'] : [mode];
    const deliveries: Json[] = [];
    for (const channel of channels) {
      try {
        if (channel === 'email') {
          const to = await this.str('support.company_email');
          if (!to) throw new Error('support.company_email is not configured');
          await this.mail.sendToAddress(to, {
            kind: 'support_ticket', subject: `[${String(t.ref)}] [${String(t.priority)}] ${String(t.title)}`.slice(0, 200),
            text: this.ticketText(t), dedupKey: `support-ticket:${String(t.ref)}:${Date.now()}`,
          });
        } else if (channel === 'webhook') {
          const url = assertWebhookUrl(await this.str('support.webhook_url'));
          const envelopeRows = await this.db.tx.$queryRaw<{ v: string | null }[]>(Prisma.sql`SELECT support_secret_get('support.webhook_secret'::text) AS v`);
          const envelope = envelopeRows[0]?.v;
          if (!envelope) throw new Error('support webhook secret is not set in the Secret Vault');
          const secret = this.vault().decrypt('support.webhook_secret', envelope);
          const body = JSON.stringify({ event: 'support.ticket', ticket: t });
          const r = await fetch(url, {
            method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
            headers: { 'content-type': 'application/json', 'x-support-signature': webhookSignature(secret, body), 'x-support-ticket': String(t.ref) },
            body,
          });
          if (!r.ok) throw new Error(`webhook answered ${r.status}`);
        }
        // airgapped_file: the file itself is the delivery (download endpoint); recording it here closes the loop.
        deliveries.push(await this.recordDelivery(id, channel, true, null));
      } catch (e) {
        deliveries.push(await this.recordDelivery(id, channel, false, e instanceof Error ? e.message : 'delivery failed'));
      }
    }
    const anySent = deliveries.some((d) => d.state === 'sent');
    return { ticket: await this.getTicket(id), deliveries, file_fallback: !anySent || mode === 'airgapped_file' || mode === 'multi' };
  }

  /** Send = draft->sent transition + delivery. A failed delivery keeps the ticket sent with DLQ + file fallback. */
  async send(id: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({ reason }).strict(), raw);
    const t = await this.getTicket(id);
    if (t.state === 'draft') {
      await this.db.tx.$queryRaw(Prisma.sql`SELECT support_ticket_transition(${id}::uuid, 'sent'::text, ${b.reason}::text) AS r`);
    }
    return this.deliver(id);
  }

  async transition(id: string, raw: unknown): Promise<Json> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(transitionBody, raw);
    if (b.to === 'sent') return this.send(id, { reason: b.reason });
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`
      SELECT support_ticket_transition(${id}::uuid, ${b.to}::text, ${b.reason}::text) AS r`);
    return rows[0]!.r;
  }

  /** One air-gapped ticket file (JSON) — the fallback when email/webhook fail, and the airgapped_file delivery itself. */
  async ticketFile(id: string): Promise<{ filename: string; content: string }> {
    const t = await this.getTicket(id);
    return { filename: `${String(t.ref)}.json`, content: JSON.stringify({ ticket: t, exported_at: new Date().toISOString() }, null, 2) };
  }

  /** Break-glass over the existing 0291 delegation: gate (switch/TTL/ticket ref) -> grant -> record + event. */
  async breakGlass(auth: AuthContext, raw: unknown): Promise<Json> {
    const b = parse(breakGlassBody, raw);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT support_break_glass_sweep()`);
    await this.db.tx.$queryRaw(Prisma.sql`SELECT support_break_glass_check(${b.hours}::int, ${b.ticket_ref ?? null}::text) AS r`);
    const grant = await this.supportAccess.grant(auth, {
      to_user_id: b.to_user_id, rights: b.rights, hours: b.hours,
      reason: `[break-glass ${b.ticket_ref ?? 'no-ref'}] ${b.reason}`,
    }) as unknown as Json;
    const expires = String(grant.valid_to ?? new Date(Date.now() + b.hours * 3_600_000).toISOString());
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`
      SELECT support_break_glass_open(${String(grant.id)}::uuid, ${b.ticket_ref ?? null}::text, ${expires}::timestamptz, ${b.reason}::text) AS r`);
    return { ...rows[0]!.r, grant };
  }
}
