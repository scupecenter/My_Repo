import { Inject, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy, Optional } from '@nestjs/common';
import { unifiedScheduler } from '../jobs/unified-scheduler';
import { Prisma } from '../generated/prisma/client';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { AuthContext } from '../common/auth.types';
import { decodeCursor, encodeCursor, parseLimit } from '../common/cursor';
import { ProblemException, problems } from '../common/problem';
import { Query, oneParam } from '../common/query';
import { parse, uuidSchema } from '../common/zod';
import { APP_CONFIG, AppConfig, MailConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext, jobContext } from '../common/context';
import { JobRunsService } from '../jobs/job-runs.service';
import { gated } from '../jobs/job-gate';
import { SmtpError, smtpSend } from './smtp';
import type { UserMailPort } from '../common/user-mail.port';
import { renderTemplate } from '../template-engine/template-engine';
import { getTransport, mailApiFromTransport, runtimeTransport, saveTransport, smtpFromTransport } from '../db/transport-settings';
import { MailApiError, mailApiList, mailApiSend, mailApiTest, type MailApiConfig } from './mail-api';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import {
  applyMailFieldMapping, mailActivationVerdict, mailProviderFingerprint,
  mailProviderDeletePlan, mailSecretHash, parseMailDeliveryEvents, verifyMailDeliverySignature,
  type MailDeliveryProvider,
} from './mail-delivery-events';
import { SelfHealingService } from '../integrations/self-healing/self-healing.service';
import { redactString } from '../common/redact';

/** One mail. `kind` is a lower-case code (for example `identity.email_verify`); `security_alert` is reserved for the database. */
export interface MailMessage {
  kind: string;
  /** One line, at most 200 characters. */
  subject: string;
  /** Plain text, at most 20 000 characters. `{{app_url}}` is replaced by APP_BASE_URL when the mail is sent. */
  text: string;
  /** The body holds a secret (a verification link): the outbox list hides the subject and nothing of it reaches a log. */
  sensitive?: boolean;
  /** A mail with a key already queued is not queued again (the call answers null). */
  dedupKey?: string;
  /** Real attachments, stored with the queued mail (mail_outbox_attachments, 9704) and sent as MIME/provider attachments by the worker. */
  attachments?: { name: string; contentType: string; contentBase64: string }[];
}

const MAIL_EVERY_MS = 60_000;
const BATCH = 20;
const OUTCOMES = ['queued', 'retrying', 'sending', 'sent', 'dead', 'logged', 'suppressed'] as const;

const retryBody = z.object({ reason: z.string().trim().min(3).max(1000) }).strict();
const providerBody = z.object({
  provider: z.enum(['resend', 'sendgrid', 'mailgun']),
  reason: z.string().trim().min(3).max(500),
}).strict();
const fieldMappingBody = providerBody.extend({
  mapping: z.record(z.string().regex(/^[a-z_]{1,40}$/), z.string().regex(/^[a-z][a-z0-9_]{1,40}$/)),
}).strict();
const webhookSecretBody = providerBody.extend({
  webhook_secret: z.string().min(8).max(4000),
}).strict();
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?Z$/;

/**
 * The outbound mail service (owner answer Q167, migration 0055).
 *
 * Interface for the other modules (P8 identity uses it for the email-change verification and notices):
 *   - `sendToUser(userId, msg)`: queues a mail to an active user's registered address; null when the user has no valid address or the dedup key exists.
 *   - `sendToAddress(address, msg)`: queues a mail to any address (needs a signed-in actor; at most 20 such mails per actor and hour).
 * Both write into the caller's request transaction, so a change that rolls back sends nothing. Mails leave the server from the worker (every minute
 * when JOBS_ENABLED is on, `processQueue()` in tests), with retry and back-off (setting `mail.retry_minutes`), then `dead` and an in-app notice to the
 * System Admins. Security alerts are queued by the database itself (sec_alert_raise) to every active System Admin.
 * With no mail channel enabled in Settings the worker marks each mail `logged`: the System Log records the kind, the masked address and the subject (never the body).
 */
@Injectable()
export class MailService implements OnApplicationBootstrap, OnModuleDestroy, UserMailPort {
  private readonly log = new Logger('Mail');
  private busy: Promise<unknown> | null = null;
  private readonly cfg: MailConfig;

  constructor(private readonly db: DbService, @Inject(APP_CONFIG) private readonly config: AppConfig, private readonly runs: JobRunsService, @Optional() private readonly selfHealing?: SelfHealingService) {
    this.cfg = config.mail ?? { enabled: false, host: '', port: 587, tls: 'starttls', fromAddress: '', fromHeader: '', rejectUnauthorized: true, timeoutMs: 15_000, heloName: 'workspace.localdomain' };
    // Package 7: Resend/SendGrid/Mailgun live only in the sealed Settings
    // store (zero env); the stored transport wins over the SMTP config the
    // process was started with, which stays the fallback channel.
    this.cfg = config.mail ?? { enabled: false, host: '', port: 587, tls: 'starttls', fromAddress: '', fromHeader: '', rejectUnauthorized: true, timeoutMs: 15_000, heloName: 'sham.localdomain' };
  }

  get enabled(): boolean {
    return this.cfg.enabled;
  }

  /** The mail channel in force: a stored API provider (Resend/SendGrid/
   * Mailgun) wins over SMTP; else stored SMTP; else off (zero env). */
  async effectiveMail(): Promise<{ smtp: MailConfig; api: MailApiConfig | null }> {
    const rt = await runtimeTransport(this.db, this.config, 'smtp');
    const api = mailApiFromTransport(rt);
    return { smtp: smtpFromTransport(rt) ?? this.cfg, api };
  }

  async effectiveApi(): Promise<MailApiConfig | null> { return (await this.effectiveMail()).api; }

  /** Short identity for mail_stats/test mail (never the API key). */
  apiFingerprint(api: MailApiConfig): string {
    return createHash('sha256').update([api.provider, api.fromAddress, api.fromName, api.domain, api.apiBase].join('|')).digest('hex').slice(0, 32);
  }

  /** Identifies the settings a test mail was sent with (host, port, TLS mode, sender, whether it authenticates); never a secret. */
  fingerprint(cfg: MailConfig = this.cfg): string {
    if (!cfg.enabled) return 'disabled';
    return createHash('sha256').update([cfg.host, cfg.port, cfg.tls, cfg.fromAddress, cfg.user ?? '', cfg.rejectUnauthorized].join('|')).digest('hex').slice(0, 32);
  }

  onApplicationBootstrap(): void {
    if (!this.config.jobsEnabled) return;
    unifiedScheduler.register('mail_send', MAIL_EVERY_MS, () => gated(this.db, 'mail_send', () => this.processQueue()));
  }

  async onModuleDestroy(): Promise<void> {
    unifiedScheduler.unregister('mail_send');
    if (this.busy) await this.busy.catch(() => undefined);
  }

  // ------------------------------------------------------------------ the interface of the other modules
  async sendToUser(userId: string, msg: MailMessage): Promise<string | null> {
    const q = (tx: typeof this.db.tx) => tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`
      SELECT mail_send_to_user(${msg.kind}::text, ${userId}::uuid, ${msg.subject}::text, ${msg.text}::text, ${msg.dedupKey ?? null}::text, ${msg.sensitive === true}::boolean)::text AS id`);
    // 9998: mail_send_to_user is a producer door (signed context). Inside a request it rides the caller's
    // transaction; outside one (a job or a direct service call) it signs the mail_queue job context.
    const r = this.db.inRequestTx ? await q(this.db.tx) : await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('mail_queue'));
      return q(tx);
    });
    return r[0]?.id ?? null;
  }

  async sendToAddress(address: string, msg: MailMessage): Promise<string | null> {
    if (msg.attachments && msg.attachments.length > 0) {
      const r = await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`
        SELECT mail_send_to_address_attachments(${msg.kind}::text, ${address}::text, ${msg.subject}::text, ${msg.text}::text, ${msg.dedupKey ?? null}::text, ${msg.sensitive === true}::boolean, ${JSON.stringify(msg.attachments.map((a) => ({ name: a.name, content_type: a.contentType, content_base64: a.contentBase64 })))}::jsonb)::text AS id`);
      return r[0]?.id ?? null;
    }
    const r = await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`
      SELECT mail_send_to_address(${msg.kind}::text, ${address}::text, ${msg.subject}::text, ${msg.text}::text, ${msg.dedupKey ?? null}::text, ${msg.sensitive === true}::boolean)::text AS id`);
    return r[0]?.id ?? null;
  }

  /** Attachments queued with one mail; a read failure fails the attempt (retry), never a silent send without them. */
  private async attachmentsOf(mailId: string): Promise<{ name: string; contentType: string; contentBase64: string }[]> {
    const rows = await this.db.client.$queryRaw<{ a: { name: string; content_type: string; content_base64: string }[] }[]>(
      Prisma.sql`SELECT mail_outbox_attachments(${mailId}::uuid) AS a`);
    return (rows[0]?.a ?? []).map((a) => ({ name: a.name, contentType: a.content_type, contentBase64: a.content_base64 }));
  }

  // ------------------------------------------------------------------ the worker
  /** Sends what is due. One job_runs row (`mail_send`) per run that had mail to send. Never throws. */
  processQueue(limit = BATCH): Promise<{ claimed: number; sent: number; failed: number; logged: number }> {
    if (this.busy) return this.busy as Promise<{ claimed: number; sent: number; failed: number; logged: number }>;
    const p = this.drain(limit).finally(() => {
      this.busy = null;
    });
    this.busy = p;
    return p;
  }

  private async drain(limit: number): Promise<{ claimed: number; sent: number; failed: number; logged: number }> {
    const out = { claimed: 0, sent: 0, failed: 0, logged: 0 };
    let claimed: { id: string; kind: string; to_address: string; subject: string; body_text: string; attempts: number }[];
    try {
      claimed = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('mail_send'));
        return tx.$queryRaw<typeof claimed>(Prisma.sql`SELECT id::text AS id, kind, to_address, subject, body_text, attempts FROM mail_claim(${limit}::int, 300::int)`);
      });
    } catch (e) {
      this.log.warn(`mail claim failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      return out;
    }
    if (claimed.length === 0) return out;
    out.claimed = claimed.length;
    const { smtp: cfg, api } = await this.effectiveMail();
    const run = await this.runs.start('mail_send');
    for (const m of claimed) {
      const r = await this.deliver(m, cfg, api);
      try {
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext('mail_send'));
          // 99985: a suppressed address is marked suppressed, never sent or retried.
          if (r.outcome === 'suppressed') {
            await tx.$queryRaw(Prisma.sql`SELECT mail_mark_suppressed(${m.id}::uuid)`);
          } else {
            await tx.$queryRaw(Prisma.sql`SELECT mail_mark(${m.id}::uuid, ${r.outcome}::text, ${r.error}::text, ${r.messageId}::text)`);
          }
        });
      } catch (e) {
        this.log.warn(`mail mark failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      }
      if (r.outcome === 'sent') out.sent++;
      else if (r.outcome === 'logged' || r.outcome === 'suppressed') out.logged++;
      else out.failed++;
    }
    await this.runs.finish(run, out.failed > 0 && out.sent === 0 && out.logged === 0 ? 'failed' : 'ok', out.claimed, out.failed > 0 ? `${out.failed} mail(s) not delivered` : null,
      { sent: out.sent, failed: out.failed, logged: out.logged, smtp: cfg.enabled || Boolean(api) });
    return out;
  }

  /** One attempt. Never throws; the outcome goes to mail_mark. */
  private async deliver(m: { id: string; kind: string; to_address: string; subject: string; body_text: string }, cfg: MailConfig = this.cfg, api: MailApiConfig | null = null): Promise<{ outcome: 'sent' | 'logged' | 'failed' | 'rejected' | 'suppressed'; error: string | null; messageId: string | null }> {
    // 03: claim-time unified suppression (enqueue trigger is the first line).
    if (this.selfHealing && !m.kind.startsWith('security_alert')
        && await this.selfHealing.isSuppressed('mail_send', 'email', m.to_address)) {
      return { outcome: 'suppressed', error: 'suppressed', messageId: null };
    }
    // 99985 suppression before sending: checked at claim time as well as at
    // enqueue (trigger), so an address suppressed while queued never sends.
    // A missing door (migration not yet applied) fails open to today's
    // behaviour only until 99985 lands; the enqueue trigger then covers it.
    const suppressed = await this.db.client.$queryRaw<{ ok: boolean }[]>(
      Prisma.sql`SELECT mail_is_suppressed(${m.to_address}::text) AS ok`).then((r) => r[0]?.ok === true).catch(() => false);
    if (suppressed) {
      this.log.warn(`mail suppressed (suppression list): ${m.kind} to ${maskAddress(m.to_address)}`);
      return { outcome: 'suppressed', error: 'suppressed: address on the suppression list', messageId: null };
    }
    if (!cfg.enabled && !api) {
      this.log.log(`mail not sent (mail not configured): ${m.kind} to ${maskAddress(m.to_address)}`);
      return { outcome: 'logged', error: null, messageId: null };
    }
    try {
      // One template/form engine (10900): {{app_url}} and the shared placeholder grammar; unknown placeholders stay as written.
      const rendered = renderTemplate(m.body_text, { app_url: this.config.appBaseUrl ?? '' }, { mode: 'text', missing: 'keep' });
      // 10860: the client fingerprint (name, short name, footer text, support email, website) closes every
      // outbound email while branding is on and may show in emails; '' otherwise, so nothing changes.
      const foot = await this.db.client.$queryRaw<{ f: string }[]>(Prisma.sql`SELECT client_branding_email_footer() AS f`);
      const footer = foot[0]?.f?.trim() ?? '';
      const text = footer && !rendered.trimEnd().endsWith(footer) ? `${rendered.trimEnd()}\n\n--\n${footer}\n` : rendered;
      const attachments = await this.attachmentsOf(m.id);
      if (api) {
        // Provider-feedback suppression (999988), fail closed: a check that
        // cannot run throws into the retry/back-off path, never a send.
        const providerSuppressed = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext('mail_send'));
          const rows = await tx.$queryRaw<{ s: boolean }[]>(Prisma.sql`SELECT mail_suppressed(${api.provider}::text, ${m.to_address}::text) AS s`);
          return rows[0]?.s === true;
        });
        if (providerSuppressed) return { outcome: 'suppressed', error: 'suppressed: recipient suppressed by provider feedback', messageId: null };
        const r = await mailApiSend(api, { to: m.to_address, subject: m.subject, text, kind: m.kind,
          attachments, idempotencyKey: m.id, tags: [m.kind] });
        return { outcome: 'sent', error: null, messageId: r.messageId };
      }
      const r = await smtpSend(cfg, { to: m.to_address, subject: m.subject, text, kind: m.kind, attachments, messageId: `${m.id}@${cfg.fromAddress.split('@')[1] ?? 'workspace'}` });
      return { outcome: 'sent', error: null, messageId: r.messageId };
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'failed';
      const smtpPermanent = e instanceof SmtpError && e.permanent;
      const permanent = smtpPermanent || (e instanceof MailApiError && e.permanent);
      // 03: a permanent SMTP rejection feeds the unified suppression list
      // (the #4375 mail-bounce webhook remains the provider-feedback door).
      if (smtpPermanent && this.selfHealing) {
        await this.selfHealing.recordSendFailure('mail_send', 'email', m.to_address,
          'hard_bounce', 'smtp', this.scrub(msg, cfg), m.id);
      }
      const retryAfter = e instanceof MailApiError && e.retryAfterMs ? ` retry_after_ms=${e.retryAfterMs}` : '';
      return { outcome: permanent ? 'rejected' : 'failed', error: this.scrub(msg + retryAfter, cfg, api), messageId: null };
    }
  }

  /** No secret in a stored error: the password and user name are blanked if a server ever echoed them. */
  private scrub(s: string, cfg: MailConfig = this.cfg, api: MailApiConfig | null = null): string {
    let out = redactString(s).slice(0, 300);
    for (const secret of [cfg.pass, cfg.user, this.cfg.pass, this.cfg.user, api?.apiKey]) if (secret && secret.length >= 3) out = out.split(secret).join('***');
    return out;
  }

  // ------------------------------------------------------------------ the admin endpoints
  private async requireOps(): Promise<void> {
    const r = await this.db.tx.$queryRaw<{ ok: boolean }[]>`SELECT mail_can_read() AS ok`;
    if (!r[0]?.ok) throw new ProblemException(403, 'action_forbidden', { detail: 'A System Admin (or view on admin.system_log) is needed.' });
  }

  async status() {
    await this.requireOps();
    const { smtp: cfg, api } = await this.effectiveMail();
    const s = (await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT mail_stats(${api ? this.apiFingerprint(api) : this.fingerprint(cfg)}::text) AS j`))[0]!.j;
    const n = (k: string): number => Number(s[k] ?? 0);
    const verifiedAt = (s.verified_at as string | null) ?? null;
    return {
      enabled: cfg.enabled || Boolean(api),
      provider: api ? api.provider : cfg.enabled ? 'smtp' : null,
      // the channel is described as working only after a test mail went out with these settings (owner answer Q167)
      state: !cfg.enabled && !api ? 'disabled' : n('dead_24h') > 0 ? 'failing' : verifiedAt ? 'verified' : 'unverified',
      settings: api
        ? { host: api.apiBase || api.provider, port: 443, tls: 'tls', from: api.fromAddress, auth: true, verify_certificate: true }
        : cfg.enabled
          ? { host: cfg.host, port: cfg.port, tls: cfg.tls, from: cfg.fromHeader, auth: !!cfg.user, verify_certificate: cfg.rejectUnauthorized }
          : null,
      verified_at: verifiedAt,
      counts: { queued: n('queued'), retrying: n('retrying'), sending: n('sending'), dead: n('dead'), dead_24h: n('dead_24h'), sent_24h: n('sent_24h'),
        logged_24h: n('logged_24h'), suppressed_24h: n('suppressed_24h') },
      last_sent_at: (s.last_sent_at as string | null) ?? null,
      last_error: (s.last_error as string | null) ?? null,
    };
  }

  /** The sealed SMTP store (migration 12225, gate lifted 9982): entered and switched on in Settings, read at send time. */
  transport() { return getTransport(this.db, 'smtp'); }
  /** Webhook-secret hash + field mapping in the activation fingerprint:
   * changing either re-locks activation until a fresh Test Connection. */
  private async ancillaryFingerprint(provider: MailDeliveryProvider):
    Promise<{ webhookSecretHash: string; fieldMapping: Record<string, string> }> {
    const rows = await this.db.tx.$queryRaw<{ j: { webhook_secret_enc?: string | null; mapping?: Record<string, string> } | null }[]>(
      Prisma.sql`SELECT mail_delivery_config_for(${provider}::text) AS j`).catch((err: unknown) => { console.warn('[p1] mail.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
    const enc = rows[0]?.j?.webhook_secret_enc;
    let webhookSecretHash = '';
    if (enc) {
      const key = parseEncKey(this.config.totpEncKey);
      if (key) {
        try { webhookSecretHash = mailSecretHash(decryptSecret(key, `mail-webhook:${provider}`, enc).toString('utf8')); }
        catch { webhookSecretHash = 'unreadable'; }
      }
    }
    return { webhookSecretHash, fieldMapping: rows[0]?.j?.mapping ?? {} };
  }

  /** Ancillary config (webhook secret, field mapping) changes only in draft:
   * an enabled provider must be switched off, edited, re-tested, re-enabled. */
  private async requireProviderOff(provider: MailDeliveryProvider): Promise<void> {
    const api = await this.effectiveApi();
    if (api && api.provider === provider) {
      throw new ProblemException(422, 'validation_failed', {
        detail: 'Switch this mail provider off before changing its webhook secret or field mapping, then run Test Connection and switch it on again.',
      });
    }
  }

  /**
   * Save transport with the package 7 gate: enabling a mail API provider
   * (Resend/SendGrid/Mailgun) requires a fresh recorded Test Connection for
   * the exact fingerprint (999988); any edit re-locks activation.
   */
  async saveTransport(raw: unknown) {
    const b = (raw ?? {}) as { enabled?: unknown; config?: Record<string, unknown>; secret?: unknown; clear_secret?: unknown };
    const provider = b.config?.provider;
    if (b.enabled === true && (provider === 'resend' || provider === 'sendgrid' || provider === 'mailgun')) {
      if (b.clear_secret === true && !b.secret) {
        throw new ProblemException(422, 'validation_failed', {
          detail: 'An enabled mail API provider needs its sealed API key; clearing the secret switches it off.',
        });
      }
      const current = await getTransport(this.db, 'smtp').catch((err: unknown) => { console.warn('[p1] mail.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
      // The fingerprint carries the secret hash: a rotated key re-locks
      // activation. A kept secret is read back through the admin door.
      let keptHash = '';
      if (!b.secret) {
        const rows0 = await this.db.tx.$queryRaw<{ j: Record<string, unknown> | null }[]>(
          Prisma.sql`SELECT mail_transport_for_test() AS j`).catch((err: unknown) => { console.warn('[p1] mail.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return []; });
        const enc = rows0[0]?.j?.secret_enc;
        const key = parseEncKey(this.config.totpEncKey);
        if (key && typeof enc === 'string' && enc) {
          try { keptHash = mailSecretHash(decryptSecret(key, 'notification-transport:smtp', enc).toString('utf8')); }
          catch { keptHash = ''; }
        }
      }
      const fingerprint = mailProviderFingerprint({
        provider, fromAddress: String(b.config?.from ?? ''),
        fromName: String(b.config?.from_name ?? ''),
        domain: String(b.config?.domain ?? b.config?.api_domain ?? ''), apiBase: String(b.config?.api_base ?? (b.config?.api_host === 'api.eu.mailgun.net' ? 'https://api.eu.mailgun.net' : '')),
        secretSealed: Boolean(b.secret) || (current as { has_secret?: unknown } | null)?.has_secret === true,
        secretHash: b.secret ? mailSecretHash(String(b.secret)) : keptHash,
        ...(await this.ancillaryFingerprint(provider)),
      });
      const rows = await this.db.tx.$queryRaw<{ j: { fingerprint?: string; ok?: boolean; at?: string } | null }[]>(
        Prisma.sql`SELECT mail_provider_last_test(${provider}::text) AS j`);
      const t = rows[0]?.j;
      const fresh = Boolean(t?.at && Date.now() - Date.parse(t.at) < 24 * 3600 * 1000);
      const verdict = mailActivationVerdict({
        enabled: true, fingerprint,
        testedFingerprint: fresh ? (t?.fingerprint ?? null) : null, testOk: t?.ok === true,
      });
      if (!verdict.allowed) {
        throw new ProblemException(422, 'validation_failed', {
          detail: 'Run Test Connection on this exact mail provider configuration and let it pass before enabling.',
        });
      }
    }
    return saveTransport(this.db, this.config, 'smtp', raw);
  }

  /** Store the sealed webhook secret (Resend whsec / SendGrid public key / Mailgun signing key), write-only. */
  async saveWebhookSecret(raw: unknown) {
    const b = parse(webhookSecretBody, raw);
    await this.requireProviderOff(b.provider);
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) throw new ProblemException(500, 'internal_error', { detail: 'The encryption key is not configured.' });
    const enc = encryptSecret(key, `mail-webhook:${b.provider}`, Buffer.from(b.webhook_secret, 'utf8'));
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT mail_webhook_secret_save(${b.provider}::text, ${enc}::text, ${b.reason}::text) AS j`);
    return rows[0]!.j;
  }

  /**
   * Test Connection for the exact saved mail API configuration: probe the
   * provider identity door with the sealed key and record the result for
   * the fingerprint in the database (999988).
   */
  async testProvider(raw: unknown) {
    const b = parse(providerBody, raw);
    // Package 7 repair: Test Connection must work while the provider is saved
    // OFF (the activation gate requires a fresh pass before enabling), so the
    // exact saved configuration and its sealed key are read through the admin
    // door mail_transport_for_test (999990), never from env.
    const rows0 = await this.db.tx.$queryRaw<{ j: Record<string, unknown> | null }[]>(
      Prisma.sql`SELECT mail_transport_for_test() AS j`);
    const storedRow = rows0[0]?.j ?? {};
    const cfg = (storedRow.config ?? {}) as Record<string, unknown>;
    let apiKey: string | null = null;
    if (typeof storedRow.secret_enc === 'string' && storedRow.secret_enc) {
      const key = parseEncKey(this.config.totpEncKey);
      if (!key) throw new ProblemException(500, 'internal_error', { detail: 'The encryption key is not configured.' });
      try { apiKey = decryptSecret(key, 'notification-transport:smtp', storedRow.secret_enc).toString('utf8'); }
      catch { apiKey = null; }
    }
    const fingerprint = mailProviderFingerprint({
      provider: b.provider, fromAddress: String(cfg.from ?? ''),
      fromName: String(cfg.from_name ?? ''),
      domain: String(cfg.domain ?? cfg.api_domain ?? ''), apiBase: String(cfg.api_base ?? (cfg.api_host === 'api.eu.mailgun.net' ? 'https://api.eu.mailgun.net' : '')),
      secretSealed: Boolean(apiKey), secretHash: mailSecretHash(apiKey),
      ...(await this.ancillaryFingerprint(b.provider)),
    });
    let ok = false;
    let detail = 'Save the provider configuration off first, with its API key.';
    if (cfg.provider === b.provider && apiKey) {
      const probe = await mailApiTest({
        provider: b.provider, apiKey, fromAddress: String(cfg.from ?? ''),
        fromName: String(cfg.from_name ?? ''), domain: String(cfg.domain ?? cfg.api_domain ?? ''),
        apiBase: String(cfg.api_base ?? (cfg.api_host === 'api.eu.mailgun.net' ? 'https://api.eu.mailgun.net' : '')),
        timeoutMs: 15_000,
      });
      ok = probe.ok; detail = probe.detail;
    }
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT mail_provider_record_test(${b.provider}::text, ${fingerprint}::text, ${ok}::boolean, ${b.reason}::text) AS j`);
    return { ok, provider: b.provider, fingerprint, detail, recorded: rows[0]!.j };
  }

  /** Complete delete for one provider: webhook secret, recorded test and suppressions (999988). */
  async deleteProvider(raw: unknown) {
    const b = parse(providerBody, raw);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT mail_provider_delete(${b.provider}::text, ${b.reason}::text) AS j`);
    return { ...rows[0]!.j, delete_plan: mailProviderDeletePlan(b.provider) };
  }

  /**
   * Signed provider delivery webhook (no session): verify with the sealed
   * webhook secret, normalise, dedupe and suppress in the database.
   * Unknown provider or bad signature answers the same 200 ignored.
   */
  async handleDeliveryWebhook(providerRaw: string, headers: Record<string, string | undefined>,
    rawBody: Buffer | undefined, body: unknown): Promise<Record<string, unknown>> {
    if (providerRaw !== 'resend' && providerRaw !== 'sendgrid' && providerRaw !== 'mailgun') {
      return { ok: true, note: 'ignored' };
    }
    const provider = providerRaw as MailDeliveryProvider;
    const raw = rawBody?.toString('utf8') ?? JSON.stringify(body ?? {});
    const enc = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('mail_delivery_webhook'));
      const rows = await tx.$queryRaw<{ s: string | null }[]>(
        Prisma.sql`SELECT mail_webhook_secret_for(${provider}::text) AS s`);
      return rows[0]?.s ?? null;
    }).catch((err: unknown) => { console.warn('[p1] mail.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return null; });
    if (!enc) return { ok: true, note: 'ignored' };
    const key = parseEncKey(this.config.totpEncKey);
    if (!key) return { ok: true, note: 'ignored' };
    let secret: string;
    try { secret = decryptSecret(key, `mail-webhook:${provider}`, enc).toString('utf8'); }
    catch { return { ok: true, note: 'ignored' }; }
    if (!verifyMailDeliverySignature(provider, secret, raw, headers)) {
      this.log.warn(`${provider} delivery webhook signature mismatch`);
      return { ok: true, note: 'ignored' };
    }
    let payload: unknown = body;
    try { payload = JSON.parse(raw); } catch { /* keep parsed body */ }
    const mapping = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('mail_delivery_webhook'));
      const rows = await tx.$queryRaw<{ j: Record<string, string> | null }[]>(
        Prisma.sql`SELECT mail_field_mapping_for(${provider}::text) AS j`);
      return rows[0]?.j ?? {};
    }).catch(() => ({} as Record<string, string>));
    const events = applyMailFieldMapping(parseMailDeliveryEvents(provider, payload), mapping);
    let recorded = 0; let duplicates = 0; let suppressed = 0;
    for (const ev of events) {
      const out = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext('mail_delivery_webhook'));
        const rows = await tx.$queryRaw<{ j: { recorded?: boolean; duplicate?: boolean; suppressed?: boolean } }[]>(
          Prisma.sql`SELECT mail_delivery_record(${JSON.stringify(ev)}::jsonb) AS j`);
        return rows[0]!.j;
      });
      if (out.recorded) recorded++; else duplicates++;
      if (out.suppressed) suppressed++;
    }
    return { ok: true, provider, recorded, duplicates, suppressed };
  }

  /** Save the custom provider-event Field Mapping (admin.settings, audited; 999989). */
  async saveFieldMapping(raw: unknown) {
    const b = parse(fieldMappingBody, raw);
    await this.requireProviderOff(b.provider);
    const rows = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(
      Prisma.sql`SELECT mail_field_mapping_save(${b.provider}::text, ${JSON.stringify(b.mapping)}::jsonb, ${b.reason}::text) AS j`);
    return rows[0]!.j;
  }

  /** Inbound delivery log, cursor-paginated (admin/system_log; 999989). */
  async deliveryEvents(q: Query) {
    await this.requireOps();
    const limit = parseLimit(q.limit);
    const c = decodeCursor(oneParam(q, 'cursor'), 2);
    if (c && (!TS_RE.test(c[0] as string) || !uuidSchema.safeParse(c[1]).success)) throw problems.badRequest('The cursor is not valid.');
    const provider = oneParam(q, 'provider');
    if (provider && !['resend', 'sendgrid', 'mailgun'].includes(provider)) throw problems.validation([{ path: '/provider', code: 'invalid', message: 'provider is resend, sendgrid or mailgun.' }]);
    const f = { limit, ...(provider ? { provider } : {}),
      ...(oneParam(q, 'kind') ? { kind: oneParam(q, 'kind') } : {}),
      ...(oneParam(q, 'recipient') ? { recipient: oneParam(q, 'recipient') } : {}),
      ...(c ? { cursor: [c[0], c[1]] } : {}) };
    const rows = await this.db.tx.$queryRaw<{ j: { items: unknown[]; next_cursor: [string, string] | null } }[]>(
      Prisma.sql`SELECT mail_delivery_events_page(${JSON.stringify(f)}::jsonb) AS j`);
    const j = rows[0]!.j;
    return { items: j.items, page: { limit,
      next_cursor: j.next_cursor ? encodeCursor(j.next_cursor) : null } };
  }

  /** Native provider list, paginated, through the allowlist+pinned door. */
  async providerResources(q: Query) {
    await this.requireOps();
    const provider = oneParam(q, 'provider');
    if (provider !== 'resend' && provider !== 'sendgrid' && provider !== 'mailgun') {
      throw problems.validation([{ path: '/provider', code: 'invalid', message: 'provider is resend, sendgrid or mailgun.' }]);
    }
    const api = await this.effectiveApi();
    if (!api || api.provider !== provider) {
      throw new ProblemException(422, 'mail_not_configured', { detail: 'That mail API provider is not the enabled saved provider.' });
    }
    return mailApiList(api, { limit: parseLimit(q.limit), cursor: oneParam(q, 'cursor') ?? undefined });
  }


  /** Sends a test mail to the caller now, inside the request, and answers the outcome (System Admin; audited). */
  async test(auth: AuthContext) {
    if (!auth.state.isAdmin) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin can send a test mail.' });
    const { smtp: cfg, api } = await this.effectiveMail();
    if (!cfg.enabled && !api) throw new ProblemException(422, 'mail_not_configured', { detail: 'Mail is not configured: enter the complete SMTP or mail API provider settings in Settings and switch the channel on, run Test Connection, and switch the channel on.' });
    const subject = '[Workspace] Test mail / رسالة اختبار';
    const text = `This is a test mail of Workspace, sent by ${auth.user.displayName}.\nهذه رسالة اختبار من نظام Workspace.\n\nChannel: ${api ? api.provider : `${cfg.host}:${cfg.port} (${cfg.tls})`}\nTime: ${new Date().toISOString()}`;
    const id = (await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT mail_test_enqueue(${this.fingerprint(cfg)}::text, ${subject}::text, ${text}::text)::text AS id`))[0]!.id;
    const text = `This is a test mail of Sham EPM, sent by ${auth.user.displayName}.\nهذه رسالة اختبار من نظام Sham EPM.\n\nChannel: ${api ? api.provider : `${cfg.host}:${cfg.port} (${cfg.tls})`}\nTime: ${new Date().toISOString()}`;
    const id = (await this.db.tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT mail_test_enqueue(${api ? this.apiFingerprint(api) : this.fingerprint(cfg)}::text, ${subject}::text, ${text}::text)::text AS id`))[0]!.id;
    const claimed = await this.db.tx.$queryRaw<{ id: string; kind: string; to_address: string; subject: string; body_text: string; attempts: number }[]>(Prisma.sql`
      SELECT id::text AS id, kind, to_address, subject, body_text, attempts FROM mail_claim(1, 60, ${id}::uuid)`);
    const m = claimed[0];
    if (!m) throw new ProblemException(409, 'invalid_transition', { detail: 'The test mail could not be taken from the queue.' });
    const r = await this.deliver(m, cfg, api);
    // a failed test is final (no retry): the admin sees the error now
    const st = r.outcome === 'suppressed'
      ? (await this.db.tx.$queryRaw<{ s: string }[]>(Prisma.sql`SELECT mail_mark_suppressed(${id}::uuid) AS s`))[0]?.s
      : (await this.db.tx.$queryRaw<{ s: string }[]>(Prisma.sql`SELECT mail_mark(${id}::uuid, ${r.outcome === 'failed' ? 'rejected' : r.outcome}::text, ${r.error}::text, ${r.messageId}::text) AS s`))[0]?.s;
    return { mail_id: id, outcome: st === 'sent' ? 'sent' : st === 'suppressed' ? 'suppressed' : 'failed', error: r.error, to: maskAddress(m.to_address) };
  }

  async outbox(q: Query) {
    const limit = parseLimit(q.limit);
    const status = oneParam(q, 'status');
    if (status && !(OUTCOMES as readonly string[]).includes(status)) throw problems.validation([{ path: '/status', code: 'invalid', message: `status is one of ${OUTCOMES.join(', ')}.` }]);
    const kind = oneParam(q, 'kind');
    if (kind && !/^[a-z][a-z0-9_.]{1,59}$/.test(kind)) throw problems.validation([{ path: '/kind', code: 'invalid', message: 'kind is a lower-case code.' }]);
    const c = decodeCursor(oneParam(q, 'cursor'), 2);
    if (c && (!TS_RE.test(c[0] as string) || !uuidSchema.safeParse(c[1]).success)) throw problems.badRequest('The cursor is not valid.');
    // 0.15.4285 (gap 27): the typed record context, written by the callers through the one door (migration 4285)
    const registerKey = oneParam(q, 'register_key');
    if (registerKey && !/^[a-z][a-z0-9_]{1,59}$/.test(registerKey)) throw problems.validation([{ path: '/register_key', code: 'invalid', message: 'register_key is a lower-case register code.' }]);
    const recordId = oneParam(q, 'record_id');
    if (recordId && !uuidSchema.safeParse(recordId).success) throw problems.validation([{ path: '/record_id', code: 'invalid', message: 'record_id is a uuid.' }]);
    const taskId = oneParam(q, 'task_id');
    if (taskId && !uuidSchema.safeParse(taskId).success) throw problems.validation([{ path: '/task_id', code: 'invalid', message: 'task_id is a uuid.' }]);
    const f = { ...(status ? { status } : {}), ...(kind ? { kind } : {}), ...(c ? { cursor_at: c[0], cursor_id: c[1] } : {}),
      ...(registerKey ? { register_key: registerKey } : {}), ...(recordId ? { record_id: recordId } : {}), ...(taskId ? { task_id: taskId } : {}) };
    const rows = await this.db.tx.$queryRaw<{ id: string; created_text: string; kind: string; to_address: string; to_user_id: string | null; subject: string; sensitive: boolean;
      status: string; attempts: number; next_attempt_at: Date; last_error: string | null; sent_at: Date | null;
      register_key: string | null; record_id: string | null; task_id: string | null }[]>(Prisma.sql`
      SELECT m.id::text AS id, log_ts_text(m.created_at) AS created_text, m.kind, m.to_address, m.to_user_id::text AS to_user_id, m.subject, m.sensitive, m.status, m.attempts,
             m.next_attempt_at, m.last_error, m.sent_at, m.register_key, m.record_id::text AS record_id, m.task_id::text AS task_id
      FROM mail_outbox_read(${JSON.stringify(f)}::jsonb, ${limit + 1}::int) m`);
    const items = rows.slice(0, limit).map((r) => ({
      id: r.id, created_at: r.created_text, kind: r.kind, to: r.to_address, to_user_id: r.to_user_id, subject: r.subject, sensitive: r.sensitive,
      status: r.status === 'queued' && r.attempts > 0 ? 'retrying' : r.status, attempts: r.attempts,
      next_attempt_at: r.status === 'queued' ? r.next_attempt_at : null, last_error: r.last_error, sent_at: r.sent_at,
      register_key: r.register_key, record_id: r.record_id, task_id: r.task_id,
    }));
    const last = items[items.length - 1];
    return { items, page: { limit, next_cursor: rows.length > limit && last ? encodeCursor([last.created_at, last.id]) : null } };
  }

  async retry(id: string, raw: unknown) {
    const { reason } = parse(retryBody, raw);
    if (!uuidSchema.safeParse(id).success) throw problems.notFound('The mail does not exist.');
    await this.db.tx.$queryRaw(Prisma.sql`SELECT mail_retry(${id}::uuid, ${reason}::text)`);
    return { id, status: 'queued' };
  }

  /** For the health check: words only. */
  async healthWord(): Promise<'ok' | 'disabled' | 'unverified' | 'failing'> {
    const { smtp: cfg, api } = await this.effectiveMail();
    if (!cfg.enabled && !api) return 'disabled';
    const s = (await this.db.client.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`SELECT mail_stats(${api ? this.apiFingerprint(api) : this.fingerprint(cfg)}::text) AS j`))[0]!.j;
    if (Number(s.dead_24h ?? 0) > 0) return 'failing';
    return s.verified_at || s.last_sent_at ? 'ok' : 'unverified';
  }
}

function maskAddress(a: string): string {
  const i = a.indexOf('@');
  return i < 1 ? '***' : `${a[0]}***${a.slice(i)}`;
}
