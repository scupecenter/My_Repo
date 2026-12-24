import { Inject, Injectable } from '@nestjs/common';
import { createHash, createHmac } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import type { AuthContext } from '../auth/auth.types';
import { StepUpService } from '../auth/step-up.service';
import { APP_CONFIG, type AppConfig } from '../config/config';
import { problems, ProblemException } from '../common/problem';
import { parse, uuidSchema } from '../common/zod';
import { DbCallService } from '../db/db-call.service';
import { ClamdScanner, ScannerUnavailable } from '../documents/clamav';
import { makeVault } from '../integrations/framework/secret-vault';
import { MailService } from '../mail/mail.service';
import { SupportAccessService } from '../security/support-access.service';
import { SettingsEngineService } from '../settings/settings-engine.service';
import { buildDiagnosticsBundle, containsEicar, sniffAttachment } from './diagnostics';

const reason = z.string().trim().min(3).max(1000);
const contextSchema = z.record(z.string(), z.unknown()).optional();
const createBody = z.object({
  title: z.string().trim().min(3).max(300),
  body: z.string().trim().min(3).max(20000),
  category: z.string().trim().min(1).max(60),
  priority: z.enum(['P1', 'P2', 'P3', 'P4']).optional(),
  context: contextSchema,
  diagnostics: z.record(z.string(), z.unknown()).optional(),
}).strict();
const transitionBody = z.object({
  to: z.enum(['sent', 'acknowledged', 'in_progress', 'resolved', 'closed']),
  note: z.string().trim().max(2000).optional(),
  version: z.number().int().min(1).optional(),
}).strict();
const attachmentBody = z.object({
  file_name: z.string().trim().min(1).max(255),
  content_base64: z.string().min(1).max(12_000_000),
}).strict();
const diagnosticsBody = z.object({
  context: contextSchema,
  client_error: z.string().max(4000).optional(),
  logs: z.array(z.string().max(2000)).max(500).optional(),
}).strict();
const settingsBody = z.object({ reason, settings: z.record(z.string(), z.unknown()) }).strict();
const secretBody = z.object({ reason, secret: z.string().min(16).max(500) }).strict();
const breakGlassBody = z.object({
  reason,
  to_user_id: z.guid(),
  rights: z.array(z.string()).min(1).max(8),
  ttl_hours: z.number().int().min(1).max(168),
  ticket_id: z.guid().optional(),
}).strict();

interface Ticket {
  id: string; ref: string; title: string; body: string; category: string; priority: string;
  status: string; version: number; context: Record<string, unknown>;
  [k: string]: unknown;
}
interface CenterState {
  email: string; ticketing: { enabled: boolean };
  delivery: { enabled: boolean; mode: string; modes?: string[] };
  diagnostics: { enabled: boolean; include_logs?: boolean; include_config?: boolean; log_lines?: number; max_bundle_kb?: number };
  attachment: { scan_required?: boolean; max_mb?: number; allowed_types?: string[] };
  admin: null | {
    webhook: { enabled: boolean; url: string; timeout_seconds?: number };
    redact: { enabled?: boolean; redact_emails?: boolean; redact_phones?: boolean; patterns?: string[] };
    break_glass: { enabled: boolean; max_ttl_hours?: number; allowed_rights?: string[] };
  };
  [k: string]: unknown;
}

const MIME: Record<string, string> = {
  png: 'image/png', jpeg: 'image/jpeg', pdf: 'application/pdf',
  txt: 'text/plain', log: 'text/plain', json: 'application/json',
};

/**
 * Support Center (999684): tickets with the full state machine, scanned
 * attachments, redacted diagnostics previewed before sending, delivery by
 * email (default, mail outbox) / webhook (TLS + HMAC, vault secret) /
 * air-gapped file / multi, and break-glass over the existing support-access
 * delegation. Settings are support.* registry keys through the one engine
 * door; events go to the automation intake; no private cron.
 */
@Injectable()
export class SupportCenterService {
  constructor(
    private readonly call: DbCallService,
    private readonly stepUp: StepUpService,
    private readonly engine: SettingsEngineService,
    private readonly mail: MailService,
    private readonly supportAccess: SupportAccessService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async state(): Promise<CenterState> {
    return this.call.json<CenterState>(Prisma.sql`SELECT public.support_center_state_json() AS j`);
  }

  async saveSettings(auth: AuthContext, raw: unknown) {
    const b = parse(settingsBody, raw);
    await this.stepUp.require(auth);
    const allowed = new Set(['company_name', 'email', 'phone', 'whatsapp', 'working_hours', 'portal_url',
      'emergency_note', 'ticketing', 'delivery', 'webhook', 'roles', 'diagnostics', 'attachment', 'redact', 'break_glass']);
    for (const [key, value] of Object.entries(b.settings)) {
      if (!allowed.has(key)) {
        throw problems.validation([{ path: `/settings/${key}`, code: 'unknown_field', message: `Unknown support setting ${key}.` }]);
      }
      await this.engine.save(auth, { key: `support.${key}`, scope: 'global', value, reason: b.reason }, undefined);
    }
    return this.state();
  }

  /** Webhook secret: sealed in the vault envelope, write-only, never returned. */
  async setWebhookSecret(auth: AuthContext, raw: unknown) {
    const b = parse(secretBody, raw);
    await this.stepUp.require(auth);
    const envelope = makeVault(this.config.fileEnc).encrypt('support-webhook', b.secret);
    return this.call.json(Prisma.sql`SELECT public.support_webhook_secret_set(${envelope}::text, ${b.reason}::text) AS j`);
  }

  async diagnosticsPreview(auth: AuthContext, raw: unknown) {
    const b = parse(diagnosticsBody, raw ?? {});
    const st = await this.state();
    if (!st.diagnostics.enabled) {
      throw new ProblemException(409, 'invalid_transition', { detail: 'Diagnostics bundles are switched off (support.diagnostics).' });
    }
    const redact = st.admin?.redact ?? { enabled: true, redact_emails: true, redact_phones: true, patterns: [] };
    const bundle = buildDiagnosticsBundle(
      { context: b.context, clientError: b.client_error, logs: b.logs, config: { ticketing: st.ticketing, delivery_mode: st.delivery.mode } },
      {
        enabled: redact.enabled !== false, redactEmails: redact.redact_emails !== false,
        redactPhones: redact.redact_phones !== false, patterns: redact.patterns ?? [],
        includeLogs: st.diagnostics.include_logs !== false, includeConfig: st.diagnostics.include_config !== false,
        logLines: st.diagnostics.log_lines ?? 200, maxBundleKb: st.diagnostics.max_bundle_kb ?? 512,
      },
      { generatedAt: new Date().toISOString(), reporter: auth.user.id, version: '999684' },
    );
    return { bundle, preview: true, note: 'Preview only: nothing was sent. Attach it to a ticket to send.' };
  }

  async create(raw: unknown): Promise<Ticket> {
    const b = parse(createBody, raw);
    return this.call.json<Ticket>(Prisma.sql`SELECT public.support_ticket_create(${b.title}::text, ${b.body}::text,
      ${b.category}::text, ${b.priority ?? null}::text, ${JSON.stringify(b.context ?? {})}::jsonb,
      ${b.diagnostics ? JSON.stringify(b.diagnostics) : null}::jsonb) AS j`);
  }

  async list(query: Record<string, unknown>) {
    const scope = query.scope === 'all' ? 'all' : 'mine';
    const status = typeof query.status === 'string' ? query.status : null;
    return this.call.json(Prisma.sql`SELECT public.support_ticket_list(${scope}::text, ${status}::text) AS j`);
  }

  async get(id: string): Promise<Ticket> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.call.json<Ticket>(Prisma.sql`SELECT public.support_ticket_get(${id}::uuid) AS j`);
  }

  async transition(auth: AuthContext, id: string, raw: unknown): Promise<Ticket> {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(transitionBody, raw);
    const ticket = await this.call.json<Ticket>(Prisma.sql`SELECT public.support_ticket_transition(
      ${id}::uuid, ${b.to}::text, ${b.note ?? null}::text, ${b.version ?? null}::int) AS j`);
    if (b.to === 'sent') await this.deliver(auth, ticket).catch(() => undefined);
    return this.get(id);
  }

  async addAttachment(id: string, raw: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    const b = parse(attachmentBody, raw);
    const st = await this.state();
    const maxBytes = (st.attachment.max_mb ?? 5) * 1024 * 1024;
    const buf = Buffer.from(b.content_base64, 'base64');
    if (buf.length === 0 || buf.length > maxBytes) {
      throw problems.validation([{ path: '/file', code: 'too_large', message: `Attachment must be 1 byte to ${st.attachment.max_mb ?? 5} MB.` }]);
    }
    const kind = sniffAttachment(buf);
    const allowed = st.attachment.allowed_types ?? ['png', 'jpeg', 'pdf', 'txt', 'log', 'json'];
    const effective = kind === 'txt' && /\.log$/i.test(b.file_name) ? 'log' : kind;
    if (!effective || !allowed.includes(effective)) {
      throw problems.validation([{ path: '/file', code: 'invalid', message: 'Attachment type is not allowed (magic-byte check).' }]);
    }
    if (containsEicar(buf)) {
      throw problems.validation([{ path: '/file', code: 'infected', message: 'The attachment failed the virus scan (EICAR signature) and was not stored.' }]);
    }
    let scanDetail = 'eicar-clean';
    if (st.attachment.scan_required !== false) {
      const socket = process.env.CLAMD_SOCKET;
      const host = process.env.CLAMD_HOST;
      if (!socket && !host) {
        throw new ProblemException(503, 'malware_scan_unavailable', {
          detail: 'Virus scanning is required but no scanner is configured (CLAMD_SOCKET/CLAMD_HOST); the attachment was not stored.',
        });
      }
      try {
        const scanner = new ClamdScanner({ socket, host, port: Number(process.env.CLAMD_PORT ?? 3310), timeoutMs: 15000 });
        const verdict = await scanner.scan(buf);
        if (verdict.infected) {
          throw problems.validation([{ path: '/file', code: 'infected', message: `The attachment failed the virus scan (${verdict.signature ?? 'infected'}) and was not stored.` }]);
        }
        scanDetail = 'clamav-clean';
      } catch (e) {
        if (e instanceof ScannerUnavailable) {
          throw new ProblemException(503, 'malware_scan_unavailable', { detail: 'The virus scanner is unavailable; the attachment was not stored.' });
        }
        throw e;
      }
    }
    const sha = createHash('sha256').update(buf).digest('hex');
    return this.call.json(Prisma.sql`SELECT public.support_ticket_attachment_add(${id}::uuid, ${b.file_name}::text,
      ${MIME[effective]}::text, ${sha}::text, 'clean'::text, ${scanDetail}::text, ${buf}::bytea) AS j`);
  }

  /** Delivery per support.delivery: email default, webhook, airgapped_file, multi. */
  async deliver(auth: AuthContext, ticket: Ticket) {
    const st = await this.state();
    if (!st.delivery.enabled) return { deliveries: [], note: 'Delivery is switched off (support.delivery).' };
    const modes = st.delivery.mode === 'multi'
      ? (st.delivery.modes?.length ? st.delivery.modes : ['email'])
      : [st.delivery.mode || 'email'];
    const out: unknown[] = [];
    for (const mode of modes) {
      try {
        if (mode === 'email') {
          if (!st.email) throw new Error('support.email is not configured');
          await this.mail.sendToAddress(st.email, {
            kind: 'support.ticket',
            subject: `[${ticket.ref}] [${ticket.priority}] ${ticket.title}`.slice(0, 200),
            text: `${ticket.ref} (${ticket.category}, ${ticket.priority})\n\n${ticket.body}\n\nContext: ${JSON.stringify(ticket.context)}`.slice(0, 20000),
            dedupKey: `support-ticket:${ticket.id}:sent`,
          });
          out.push(await this.record(ticket.id, 'email', 'sent', st.email, {}));
        } else if (mode === 'webhook') {
          out.push(await this.deliverWebhook(st, ticket));
        } else if (mode === 'airgapped_file') {
          const payload = Buffer.from(JSON.stringify({ ticket }, null, 2)).toString('base64');
          out.push(await this.record(ticket.id, 'airgapped_file', 'preview', `${ticket.ref}.json`,
            { file_name: `${ticket.ref}.json`, content_base64: payload }));
        }
      } catch (e) {
        const channel = mode === 'webhook' ? 'webhook' : mode === 'airgapped_file' ? 'airgapped_file' : 'email';
        out.push(await this.record(ticket.id, channel, 'failed', null, { error: String((e as Error).message).slice(0, 300) }));
      }
    }
    void auth;
    return { deliveries: out };
  }

  private async record(ticketId: string, channel: string, status: string, target: string | null, detail: Record<string, unknown>) {
    return this.call.json(Prisma.sql`SELECT public.support_delivery_record(${ticketId}::uuid, ${channel}::text,
      ${status}::text, ${target}::text, ${JSON.stringify(detail)}::jsonb) AS j`);
  }

  private async deliverWebhook(st: CenterState, ticket: Ticket) {
    const hook = st.admin?.webhook;
    if (!hook?.enabled || !hook.url) throw new Error('support webhook is off or has no URL');
    const url = new URL(hook.url);
    if (url.protocol !== 'https:') throw new Error('support webhook must be HTTPS');
    const envelope = await this.call.result<string | null>(
      Prisma.sql`SELECT public.support_webhook_secret_envelope() AS r`);
    if (!envelope) throw new Error('support webhook secret is not set in the vault');
    const secret = makeVault(this.config.fileEnc).decrypt('support-webhook', envelope);
    const body = JSON.stringify({ event: 'support_ticket_sent', ticket });
    const signature = createHmac('sha256', secret).update(body).digest('hex');
    const res = await fetch(url, {
      method: 'POST', redirect: 'error',
      headers: { 'content-type': 'application/json', 'x-sham-signature': `sha256=${signature}`, 'x-sham-event': 'support_ticket_sent' },
      body, signal: AbortSignal.timeout((hook.timeout_seconds ?? 10) * 1000),
    });
    if (!res.ok) throw new Error(`webhook answered ${res.status}`);
    return this.record(ticket.id, 'webhook', 'sent', url.origin, { status: res.status });
  }

  async deliverById(auth: AuthContext, id: string) {
    const ticket = await this.get(id);
    return this.deliver(auth, ticket);
  }

  // ---- Break-glass over the existing support-access delegation (0291) ----
  async breakGlassState() {
    return this.call.json(Prisma.sql`SELECT public.break_glass_state_json() AS j`);
  }

  async breakGlassActivate(auth: AuthContext, raw: unknown) {
    const b = parse(breakGlassBody, raw);
    await this.stepUp.require(auth);
    const st = await this.state();
    const cfg = st.admin?.break_glass;
    if (!cfg?.enabled) throw new ProblemException(409, 'invalid_transition', { detail: 'Break-glass access is switched off (support.break_glass).' });
    const allowed = new Set(cfg.allowed_rights ?? []);
    for (const r of b.rights) {
      if (!allowed.has(r)) {
        throw problems.validation([{ path: '/rights', code: 'not_allowed', message: `Right ${r} is not in the break-glass allowlist.` }]);
      }
    }
    // The grant itself is the existing support-access delegation door
    // (step-up, TTL cap, audit, instant revoke) — never a second engine.
    const grant = await this.supportAccess.grant(auth, {
      to_user_id: b.to_user_id, rights: b.rights, hours: b.ttl_hours, reason: `[break-glass] ${b.reason}`,
    });
    const session = await this.call.json(Prisma.sql`SELECT public.break_glass_activate(${grant.id}::uuid,
      ${b.to_user_id}::uuid, ${b.ttl_hours}::int, ${b.reason}::text, ${b.ticket_id ?? null}::uuid) AS j`);
    return { session, grant };
  }

  async breakGlassRevoke(auth: AuthContext, sessionId: string, raw: unknown) {
    if (!uuidSchema.safeParse(sessionId).success) throw problems.notFound();
    const b = parse(z.object({ reason }).strict(), raw);
    await this.stepUp.require(auth);
    const session = await this.call.json<{ delegation_id: string }>(
      Prisma.sql`SELECT public.break_glass_revoke(${sessionId}::uuid, ${b.reason}::text) AS j`);
    // Instant revoke of the underlying delegation too (existing door).
    await this.supportAccess.revoke(auth, session.delegation_id, { reason: `[break-glass] ${b.reason}` });
    return session;
  }
}
