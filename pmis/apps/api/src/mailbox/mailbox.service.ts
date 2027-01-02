import { Inject, Injectable } from '@nestjs/common';
import { TickingJobService } from '../platform/ticking-job.service';
import { DbDoorService } from '../platform/db-door';
import { gated } from '../jobs/job-gate';
import { applyContext, jobContext } from '../common/context';
import { Prisma } from '../generated/prisma/client';
import { parseEncKey, encryptSecret, decryptSecret } from '../common/totp';
import { APP_CONFIG, AppConfig } from '../config/config';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { sanitizeHtml } from '../library/sanitize';
import { mailProviderFor, parsePubSubPush, type MailboxAccountShape, type ProviderMessage } from './providers';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import {
  applyMailFieldMapping, collectAllPages, mailCatalogEntry, mailConfigFingerprint,
  mailConflictPolicyOf, mailIdempotencyKey, mailTestGate, scrubMailSecrets,
  secretKeysInConfig, withMailRetry, type MailTestRecord, type MappableMessage,
} from './mail-connector';
import { normalizeHostAllowlist } from '../integrations/pinned-https';

type Query = Record<string, unknown>;
type J = Record<string, unknown>;

/**
 * M5 (migration 2200): the per-employee company mailbox. Every row operation goes through the database doors of 2200
 * (the doors own the module switch, the owner checks and the audit); this service adds what the database must never
 * see: the token encryption (AES-256-GCM, the account id is the authenticated data, the key is TOTP_ENC_KEY), the
 * provider calls and the body sanitizing (the same allow-list as the Library forms, W5).
 *
 * Packages 17/49: connecting runs a real Test Connection with the candidate
 * settings BEFORE anything is saved, and the successful test is recorded
 * against the configuration fingerprint (999688). Sync and send refuse to run
 * unless that test is recent and still matches the saved config + secret, so
 * any edit voids the old test. Sync walks every provider page, applies the
 * admin Field Mapping (custom fields included) and the conflict policy in the
 * database door, and inbound mail is applied to the local mail_messages entity
 * (FK to the account) with an automation_event_outbox event per message. Send
 * is idempotent, retried with backoff on transient failures, dead-lettered in
 * the delivery log after the attempts run out, and no secret ever reaches a
 * log, a delivery row or an error answer.
 */
@Injectable()
export class MailboxService extends TickingJobService {
  constructor(db: DbService, @Inject(APP_CONFIG) config: AppConfig, dbDoor: DbDoorService) { super(db, dbDoor, 'Mailbox', config, 60_000, 'mailbox_sync'); }

  /** INT-07: automatic sync for due accounts (job mailbox_sync, seeded OFF until enabled in Settings). */
  protected tick(): void {
    void gated(this.db, 'mailbox_sync', () => this.syncDue())
      .catch((e: unknown) => this.log.warn(`mailbox_sync failed: ${e instanceof Error ? e.message : 'error'}`));
  }

  /** Claim due accounts (SKIP LOCKED in the door), sync each as the signed job, record outcome/backoff. */
  async syncDue(): Promise<{ claimed: number; ok: number; failed: number }> {
    const out = { claimed: 0, ok: 0, failed: 0 };
    const rows = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, jobContext('mailbox_sync'));
      const r = await tx.$queryRaw<{ j: unknown }[]>(Prisma.sql`SELECT mailbox_sync_claim(${20}::int) AS j`);
      return (r[0]?.j ?? []) as Record<string, unknown>[];
    }).catch(() => [] as Record<string, unknown>[]);
    for (const row of rows) {
      out.claimed += 1;
      try {
        const acc = row.account as unknown as MailboxAccountShape;
        const plain = decryptSecret(this.encKey(), acc.id, String(row.secret_enc)).toString('utf8');
        const parsed = JSON.parse(plain) as { main?: unknown; smtp?: unknown };
        if (typeof parsed.main !== 'string') throw new Error('bad secret shape');
        const provider = mailProviderFor(acc, parsed.main, typeof parsed.smtp === 'string' && parsed.smtp !== '' ? parsed.smtp : null);
        await provider.check();
        const f = await provider.fetch(null, 50);
        const messages = f.messages.map((m) => this.sanitizeMessage(m));
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext('mailbox_sync'));
          await tx.$queryRaw(Prisma.sql`SELECT mailbox_sync_record(${acc.id}::uuid, ${'ok'}::text, ${`stored ${messages.length}`}::text, ${JSON.stringify(messages)}::jsonb, ${f.cursor}::text, ${null}::text) AS j`);
        });
        out.ok += 1;
      } catch (e) {
        out.failed += 1;
        const detail = e instanceof Error ? e.message.slice(0, 500) : 'sync failed';
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, jobContext('mailbox_sync'));
          await tx.$queryRaw(Prisma.sql`SELECT mailbox_sync_record(${String((row.account as Record<string, unknown>).id)}::uuid, ${'error'}::text, ${detail}::text, ${null}::jsonb, ${null}::text, ${detail}::text) AS j`);
        }).catch((e: unknown) => { this.log.error(`mailbox_sync error record write failed: ${e instanceof Error ? e.message : 'error'}`); });
      }
    }
    return out;
  }

  private async call<T>(sql: Prisma.Sql): Promise<T> {
    try {
      const r = await this.db.tx.$queryRaw<{ j: T }[]>(sql);
      return r[0]?.j as T;
    } catch (e) {
      const p = mapDbError(e);
      if (p) throw p;
      throw e;
    }
  }

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey ?? '');
    if (!k) throw new ProblemException(503, 'mail_not_configured', { detail: 'The secret store key (TOTP_ENC_KEY) is not configured.' });
    return k;
  }

  module() {
    return this.call<J>(Prisma.sql`SELECT public.mail_module_json() AS j`);
  }

  setModule(ifMatch: string | undefined, raw: unknown) {
    const b = body(raw);
    if (typeof b.enabled !== 'boolean') throw problems.validation([{ path: '/enabled', code: 'invalid', message: 'true or false.' }]);
    const reason = str(b.reason, '/reason', true);
    return this.call<J>(
      Prisma.sql`SELECT public.admin_set_mail_module(${b.enabled}::boolean, ${reason}::text, ${parseIfMatch(ifMatch)}::integer) AS j`,
    );
  }

  myAccount() {
    return this.call<J | null>(Prisma.sql`SELECT public.mail_my_account() AS j`);
  }

  /** Item 253: the private mail-host allowlist from Settings (default empty/OFF), read live per connection. */
  private async hostAllowlist(): Promise<string[]> {
    try {
      const v = await this.call<unknown>(
        Prisma.sql`SELECT CASE WHEN to_regprocedure('public.security_host_allowlist(text)') IS NULL THEN '[]'::jsonb
                          ELSE public.security_host_allowlist('security.mail_host_allowlist') END AS j`);
      return normalizeHostAllowlist(v);
    } catch {
      return [];
    }
  }

  /**
   * Connect or reconnect the caller's mailbox (packages 17/49). The candidate
   * settings are proven with a real Test Connection first — nothing is saved
   * when the provider refuses — then the account is saved as a draft, the
   * secret is sealed, the test is recorded against the configuration
   * fingerprint and the activation door opens only on that fresh test.
   */
  async connect(raw: unknown) {
    const b = body(raw);
    const provider = oneOf(b.provider, ['graph', 'ews', 'imap', 'gmail'], '/provider');
    if (!mailCatalogEntry(provider)) {
      throw problems.validation([{ path: '/provider', code: 'invalid', message: 'Not in the central connector catalogue.' }]);
    }
    const address = str(b.email_address, '/email_address', true);
    const display = str(b.display_name, '/display_name', false) ?? '';
    const config = obj(b.config, '/config');
    const secretKeys = secretKeysInConfig(config);
    if (secretKeys.length > 0) {
      throw problems.validation(secretKeys.map((k) => ({
        path: `/config/${k}`, code: 'secret_in_config',
        message: 'Secrets are entered in the sealed secret field, never in config.',
      })));
    }
    const secret = str(b.secret, '/secret', true);
    const smtpSecret = str(b.smtp_secret, '/smtp_secret', false);
    const clientSecret = str(b.client_secret, '/client_secret', false);
    if (provider === 'gmail' && config.pubsub_topic !== undefined
      && (typeof config.pubsub_topic !== 'string'
        || (config.pubsub_topic !== '' && !/^projects\/[A-Za-z0-9][A-Za-z0-9_-]{0,62}\/topics\/[A-Za-z0-9][A-Za-z0-9._~%+-]{0,254}$/.test(config.pubsub_topic)))) {
      throw problems.validation([{ path: '/config/pubsub_topic', code: 'invalid',
        message: 'The Pub/Sub topic is projects/<project>/topics/<topic>, or empty for polling only.' }]);
    }
    if (provider === 'gmail' && !clientSecret) {
      throw problems.validation([{ path: '/client_secret', code: 'required', message: 'The Gmail OAuth client secret.' }]);
    }
    const fingerprint = mailConfigFingerprint({
      provider, emailAddress: address, config, secret,
      extraSecret: clientSecret ?? smtpSecret,
    });
    const candidate: MailboxAccountShape = { id: 'candidate', provider, email_address: address, config };
    const probe = mailProviderFor(candidate, secret, smtpSecret, await this.hostAllowlist(), clientSecret);
    let probeResult: { historyId?: string } | void;
    try {
      probeResult = await withMailRetry(() => probe.check());
    } catch (e) {
      const detail = scrubMailSecrets(e instanceof Error ? e.message : 'test failed', [secret, smtpSecret, clientSecret]);
      throw problems.validation([{ path: '/', code: 'test_connection_failed', message: `Test Connection failed: ${detail}` }]);
    }
    const acc = await this.call<J>(Prisma.sql`SELECT public.mail_account_save(${provider}::text, ${address}::text, ${display}::text, ${JSON.stringify(config)}::jsonb) AS j`);
    const id = str((acc as J).id, '/id', true);
    // One sealed envelope per account: the main secret, an optional separate SMTP
    // password, and the Gmail client secret. Never returned over HTTP.
    const enc = encryptSecret(this.encKey(), id, Buffer.from(JSON.stringify({ main: secret, smtp: smtpSecret, client_secret: clientSecret }), 'utf8'));
    await this.call<null>(Prisma.sql`SELECT public.mail_secret_put(${id}::uuid, ${enc}::text) AS j`);
    await this.call<J>(Prisma.sql`SELECT public.mail_connector_test_record(${id}::uuid, ${fingerprint}::text, 'ok'::text) AS j`);
    const activated = await this.call<J>(Prisma.sql`SELECT public.mail_account_activate(${id}::uuid, ${fingerprint}::text) AS j`);
    if (provider === 'gmail' && probeResult?.historyId) {
      await this.call<J>(Prisma.sql`SELECT public.mail_watch_emit(${id}::uuid, ${probeResult.historyId}::text) AS j`).catch((err: unknown) => { console.warn('[p1] mailbox.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
    return activated;
  }

  /** Re-run Test Connection on the saved settings and re-activate on success. */
  async testConnection() {
    const { acc, secret, smtpSecret, clientSecret } = await this.accountWithSecret();
    const fingerprint = this.fingerprintOf(acc, secret, smtpSecret, clientSecret);
    const provider = mailProviderFor(acc, secret, smtpSecret, await this.hostAllowlist(), clientSecret);
    let checkResult: { historyId?: string } | void;
    try {
      checkResult = await withMailRetry(() => provider.check());
    } catch (e) {
      const detail = scrubMailSecrets(e instanceof Error ? e.message : 'test failed', [secret, smtpSecret, clientSecret]);
      await this.call<J>(Prisma.sql`SELECT public.mail_connector_test_record(${acc.id}::uuid, ${fingerprint}::text, 'error'::text) AS j`)
        .catch((err: unknown) => { console.warn('[p1] mailbox.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      throw problems.validation([{ path: '/', code: 'test_connection_failed', message: `Test Connection failed: ${detail}` }]);
    }
    await this.call<J>(Prisma.sql`SELECT public.mail_connector_test_record(${acc.id}::uuid, ${fingerprint}::text, 'ok'::text) AS j`);
    const activated = await this.call<J>(Prisma.sql`SELECT public.mail_account_activate(${acc.id}::uuid, ${fingerprint}::text) AS j`);
    if (acc.provider === 'gmail' && checkResult?.historyId) {
      await this.call<J>(Prisma.sql`SELECT public.mail_watch_emit(${acc.id}::uuid, ${checkResult.historyId}::text) AS j`).catch((err: unknown) => { console.warn('[p1] mailbox.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
    return activated;
  }

  private fingerprintOf(acc: MailboxAccountShape, secret: string, smtpSecret: string | null, clientSecret: string | null): string {
    return mailConfigFingerprint({
      provider: acc.provider, emailAddress: acc.email_address, config: acc.config ?? {},
      secret, extraSecret: clientSecret ?? smtpSecret,
    });
  }

  /** The gate every operational door (sync, send) passes: fresh test, same fingerprint. */
  private assertTested(acc: MailboxAccountShape, secret: string, smtpSecret: string | null, clientSecret: string | null): void {
    const a = acc as unknown as J;
    const record: MailTestRecord | null = typeof a.last_test_at === 'string' && typeof a.last_test_fingerprint === 'string'
      ? { fingerprint: a.last_test_fingerprint, status: a.last_test_status === 'ok' ? 'ok' : 'error', at: a.last_test_at }
      : null;
    const gate = mailTestGate(record, this.fingerprintOf(acc, secret, smtpSecret, clientSecret));
    if (!gate.ok) {
      throw problems.validation([{ path: '/', code: 'test_connection_required', message: gate.reason }]);
    }
  }

  /** Complete delete: the account row goes, and the sealed secret, messages,
   *  attachments, sync log and delivery log cascade with it (FK ON DELETE). */
  disconnect() {
    return this.call<null>(Prisma.sql`SELECT public.mail_account_off() AS j`);
  }

  deliveryLog(q: Query) {
    return this.call<J[]>(Prisma.sql`SELECT public.mail_delivery_log_json(${qInt(q, 'limit')}::integer) AS j`);
  }

  /** The account row of the caller with its decrypted secret, for the provider adapters only. */
  private async accountWithSecret(): Promise<{ acc: MailboxAccountShape; secret: string; smtpSecret: string | null; clientSecret: string | null }> {
    const acc = await this.myAccount();
    if (!acc || typeof (acc as J).id !== 'string') throw problems.validation([{ path: '/', code: 'no_mailbox', message: 'Connect your mailbox first (Settings → Mail).' }]);
    const a = acc as unknown as MailboxAccountShape;
    const enc = await this.call<string | null>(Prisma.sql`SELECT public.mail_secret_take(${a.id}::uuid) AS j`);
    if (!enc) throw problems.validation([{ path: '/', code: 'no_secret', message: 'The mailbox token is missing. Connect the mailbox again.' }]);
    let secret: string;
    let smtpSecret: string | null;
    let clientSecret: string | null;
    try {
      const plain = decryptSecret(this.encKey(), a.id, enc).toString('utf8');
      const parsed = JSON.parse(plain) as { main?: unknown; smtp?: unknown; client_secret?: unknown };
      if (typeof parsed.main !== 'string') throw new Error('shape');
      secret = parsed.main;
      smtpSecret = typeof parsed.smtp === 'string' && parsed.smtp !== '' ? parsed.smtp : null;
      clientSecret = typeof parsed.client_secret === 'string' && parsed.client_secret !== '' ? parsed.client_secret : null;
    } catch {
      throw problems.validation([{ path: '/', code: 'bad_secret', message: 'The mailbox token cannot be read. Connect the mailbox again.' }]);
    }
    return { acc: a, secret, smtpSecret, clientSecret };
  }

  /**
   * An on-demand sync: gated on a fresh fingerprint-matched test, walks EVERY
   * provider page (no item ceiling), sanitizes and field-maps each message,
   * then stores through the v2 door, which applies the conflict policy to the
   * local entity and emits one deduped automation_event_outbox event per mail.
   */
  async sync() {
    const { acc, secret, smtpSecret, clientSecret } = await this.accountWithSecret();
    return this.syncAccount(acc, secret, smtpSecret, clientSecret, 'owner');
  }

  /**
   * The one sync engine, shared by the on-demand door ('owner': the signed-in
   * mailbox owner) and the verified Gmail Pub/Sub push ('push': no session,
   * the push wrapper doors re-check provider=gmail inside the database).
   * Gated on a fresh fingerprint-matched test either way.
   */
  private async syncAccount(
    acc: MailboxAccountShape, secret: string, smtpSecret: string | null,
    clientSecret: string | null, mode: 'owner' | 'push',
  ) {
    this.assertTested(acc, secret, smtpSecret, clientSecret);
    const provider = mailProviderFor(acc, secret, smtpSecret, await this.hostAllowlist(), clientSecret);
    try {
      const startCursor = typeof (acc as unknown as J).sync_cursor === 'string'
        ? ((acc as unknown as J).sync_cursor as string) : null;
      const collected = await withMailRetry(() => collectAllPages(
        (cursor) => provider.fetch(cursor, 50),
        acc.provider === 'graph' || acc.provider === 'gmail' ? startCursor : null,
      ));
      const win = Number(acc.config?.sync_window_days ?? 0);
      const cutoff = Number.isInteger(win) && win >= 1 && win <= 365 ? Date.now() - win * 86400000 : null;
      const mapping = (acc.config?.field_mapping ?? null) as Record<string, unknown> | null;
      const messages = collected.messages
        .filter((m) => cutoff === null || !m.received_at || Number.isNaN(Date.parse(m.received_at)) || Date.parse(m.received_at) >= cutoff)
        .map((m) => applyMailFieldMapping(this.sanitizeMessage(m) as MappableMessage, mapping));
      const policy = mailConflictPolicyOf(acc.config?.conflict_policy);
      const payload = JSON.stringify(messages.map(({ attachments, ...m }) => m));
      const written = mode === 'push'
        ? await this.call<J>(Prisma.sql`SELECT public.mail_gmail_push_sync_write(${acc.id}::uuid, 'sync', 'ok', ${`stored ${messages.length} in ${collected.pages} page(s)`}::text, ${payload}::jsonb, ${collected.cursor}::text, NULL::text, ${policy}::text) AS j`)
        : await this.call<J>(Prisma.sql`SELECT public.mail_sync_write_v2(${acc.id}::uuid, 'sync', 'ok', ${`stored ${messages.length} in ${collected.pages} page(s)`}::text, ${payload}::jsonb, ${collected.cursor}::text, NULL::text, ${policy}::text) AS j`);
      // Real attachment bytes land in mail_attachments, keyed by provider
      // message id + sha256; a repeat sync stores nothing twice.
      for (const m of messages) {
        for (const a of m.attachments ?? []) {
          if (mode === 'push') {
            await this.call<J>(Prisma.sql`
              SELECT public.mail_gmail_push_attachment_store(${acc.id}::uuid, ${m.id}::text, ${a.filename}::text,
                ${a.content_type}::text, ${a.sha256}::text, ${a.content_b64}::text) AS j`);
          } else {
            await this.call<J>(Prisma.sql`
              SELECT public.mail_attachment_store(${acc.id}::uuid, ${m.id}::text, ${a.filename}::text,
                ${a.content_type}::text, ${a.sha256}::text, ${a.content_b64}::text) AS j`);
          }
        }
      }
      // Gmail watch/history (49): persist the history cursor + watch expiry
      // and emit on the one automation_event_outbox (dedupe per historyId).
      const historyId = typeof collected.cursor === 'string'
        && /^gmail-history:\d+$/.test(collected.cursor)
        ? collected.cursor.slice('gmail-history:'.length) : null;
      if (acc.provider === 'gmail' && historyId) {
        if (mode === 'push') {
          await this.call<J>(Prisma.sql`SELECT public.mail_gmail_push_watch_emit(${acc.id}::uuid, ${historyId}::text) AS j`);
        } else {
          await this.call<J>(Prisma.sql`SELECT public.mail_watch_emit(${acc.id}::uuid, ${historyId}::text) AS j`);
        }
      }
      return written;
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const detail = scrubMailSecrets(e instanceof Error ? e.message : 'sync failed', [secret, smtpSecret, clientSecret]);
      const logError = mode === 'push'
        ? this.call<J>(Prisma.sql`SELECT public.mail_gmail_push_sync_write(${acc.id}::uuid, 'sync', 'error', ${detail}::text, NULL::jsonb, NULL::text, ${detail}::text, 'manual'::text) AS j`)
        : this.call<J>(Prisma.sql`SELECT public.mail_sync_write_v2(${acc.id}::uuid, 'sync', 'error', ${detail}::text, NULL::jsonb, NULL::text, ${detail}::text, 'manual'::text) AS j`);
      await logError.catch((err: unknown) => { console.warn('[p1] mailbox.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      throw problems.validation([{ path: '/', code: 'sync_failed', message: `The mailbox sync failed: ${detail}` }]);
    }
  }

  private sanitizeMessage(m: ProviderMessage): ProviderMessage {
    const text = (m.body_text ?? '').slice(0, 100000);
    const htmlRaw = (m.body_html ?? '').slice(0, 200000);
    const html = htmlRaw === '' ? null : sanitizeHtml(htmlRaw).html;
    return {
      ...m,
      subject: (m.subject ?? '').slice(0, 500),
      from: (m.from ?? '').slice(0, 500),
      snippet: (m.snippet ?? text.replace(/\s+/g, ' ').trim()).slice(0, 500),
      body_text: text === '' && htmlRaw !== '' ? htmlRaw.replace(/<[^<>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100000) : text,
      body_html: html,
    };
  }

  messages(q: Query) {
    const folder = qStr(q, 'folder') ?? 'inbox';
    const before = qStr(q, 'before');
    const limit = qInt(q, 'limit');
    return this.call<J[]>(
      Prisma.sql`SELECT public.mail_messages_json(${folder}::text, ${before}::timestamptz, ${limit}::integer) AS j`,
    );
  }

  message(id: string) {
    uuid(id);
    return this.call<J | null>(Prisma.sql`SELECT public.mail_message_one(${id}::uuid) AS j`);
  }

  markRead(id: string, raw: unknown) {
    uuid(id);
    const b = body(raw);
    if (typeof b.read !== 'boolean') throw problems.validation([{ path: '/read', code: 'invalid', message: 'true or false.' }]);
    return this.call<null>(Prisma.sql`SELECT public.mail_message_mark(${id}::uuid, ${b.read}::boolean) AS j`);
  }

  /**
   * A send: mail policy door first, then the fingerprint test gate, then an
   * idempotent delivery claim (a repeat key answers the recorded outcome and
   * sends nothing twice), retry with backoff on transient failures, and a
   * dead-letter delivery row when the attempts run out.
   */
  async send(raw: unknown) {
    const b = body(raw);
    const to = str(b.to, '/to', true);
    const subject = str(b.subject, '/subject', true);
    const bodyText = str(b.body_text, '/body_text', true);
    if (bodyText.length > 20000) throw problems.validation([{ path: '/body_text', code: 'too_long', message: 'Up to 20000 characters.' }]);
    const refused = await this.call<string | null>(Prisma.sql`SELECT public.mail_send_guard(${to}::text) AS j`);
    if (refused) throw problems.validation([{ path: '/to', code: 'mail_policy', message: `The mail policy refuses this address: ${refused}` }]);
    const { acc, secret, smtpSecret, clientSecret } = await this.accountWithSecret();
    this.assertTested(acc, secret, smtpSecret, clientSecret);
    const clientKey = str(b.idempotency_key, '/idempotency_key', false) ?? undefined;
    const key = mailIdempotencyKey(acc.id, to, subject, bodyText, clientKey);
    const claim = await this.call<J>(Prisma.sql`SELECT public.mail_delivery_claim(${acc.id}::uuid, ${key}::text, 'send'::text) AS j`);
    if (claim.claimed !== true) {
      return { sent: claim.status === 'sent', deduped: true, status: String(claim.status ?? 'queued') };
    }
    const provider = mailProviderFor(acc, secret, smtpSecret, await this.hostAllowlist(), clientSecret);
    let attempts = 0;
    try {
      const detail = await withMailRetry(async () => {
        attempts += 1;
        return provider.send(to, subject, bodyText, key);
      });
      await this.call<J>(Prisma.sql`SELECT public.mail_delivery_finish(${acc.id}::uuid, ${key}::text, 'sent'::text, ${attempts}::integer, ${scrubMailSecrets(detail, [secret, smtpSecret, clientSecret])}::text) AS j`);
      await this.call<J>(Prisma.sql`SELECT public.mail_sync_write_v2(${acc.id}::uuid, 'send', 'ok', ${`${detail}: ${to}`}::text, NULL::jsonb, NULL::text, NULL::text, 'manual'::text) AS j`);
      return { sent: true, deduped: false, status: 'sent' };
    } catch (e) {
      const detail = scrubMailSecrets(e instanceof Error ? e.message : 'send failed', [secret, smtpSecret, clientSecret]);
      await this.call<J>(Prisma.sql`SELECT public.mail_delivery_finish(${acc.id}::uuid, ${key}::text, 'dead'::text, ${Math.max(attempts, 1)}::integer, ${detail}::text) AS j`)
        .catch((err: unknown) => { console.warn('[p1] mailbox.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      await this.call<J>(Prisma.sql`SELECT public.mail_sync_write_v2(${acc.id}::uuid, 'send', 'error', ${`${to}: ${detail}`}::text, NULL::jsonb, NULL::text, ${detail}::text, 'manual'::text) AS j`)
        .catch((err: unknown) => { console.warn('[p1] mailbox.service.ts operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      throw problems.validation([{ path: '/', code: 'send_failed', message: `The send failed: ${detail}` }]);
    }
  }


  attachments(messageId: string) {
    uuid(messageId);
    return this.call<J[]>(Prisma.sql`SELECT public.mail_attachments_json(${messageId}::uuid) AS j`);
  }

  attachmentDownload(id: string) {
    uuid(id);
    return this.call<J>(Prisma.sql`SELECT public.mail_attachment_download(${id}::uuid) AS j`);
  }

  /**
   * Gmail Pub/Sub push receiver (public): Google signs the push with an
   * OIDC token for the admin-configured audience/service account
   * (mail.pubsub_audience / mail.pubsub_service_account settings, OFF when
   * unset). The token is verified through Google's tokeninfo endpoint over
   * pinned https; only then does the door record + emit on the outbox and
   * this receiver runs the real history sync for that mailbox (the same
   * syncAccount engine as the on-demand door), so a push is never a
   * record-only no-op. A failed sync answers non-2xx, Pub/Sub redelivers,
   * and the sync cursor has not advanced, so nothing is lost.
   */
  async gmailPush(raw: unknown, authorization: string | undefined) {
    const push = parsePubSubPush(raw);
    if (!push) throw problems.validation([{ path: '/', code: 'invalid', message: 'Not a Gmail Pub/Sub push.' }]);
    const cfgRows = await this.call<J>(Prisma.sql`
      SELECT jsonb_build_object(
        'audience', (SELECT value ->> 'audience' FROM public.settings WHERE key = 'mail.pubsub'),
        'service_account', (SELECT value ->> 'service_account' FROM public.settings WHERE key = 'mail.pubsub')) AS j`)
      .catch(() => ({}) as J);
    const audience = typeof cfgRows.audience === 'string' ? cfgRows.audience : '';
    const serviceAccount = typeof cfgRows.service_account === 'string' ? cfgRows.service_account : '';
    if (!audience || !serviceAccount) {
      throw new ProblemException(503, 'mail_not_configured', { detail: 'Gmail Pub/Sub receiver is off (mail.pubsub audience/service_account unset).' });
    }
    const token = (authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    if (!token) throw new ProblemException(401, 'unauthenticated', { detail: 'Missing Pub/Sub OIDC token.' });
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`;
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) throw new ProblemException(401, 'unauthenticated', { detail: 'Pub/Sub token check refused.' });
    const res = await requestPinnedHttpsBody(resolved.target,
      { method: 'GET', headers: { accept: 'application/json' }, timeoutMs: 15_000, maxResponseBytes: 65536 });
    let info: J = {};
    try { info = JSON.parse(res.body.toString('utf8')) as J; } catch { /* refused below */ }
    if (res.status >= 300 || info.aud !== audience || info.email !== serviceAccount
      || info.email_verified !== 'true') {
      throw new ProblemException(401, 'unauthenticated', { detail: 'Bad Pub/Sub OIDC token.' });
    }
    const received = await this.call<J>(Prisma.sql`
      SELECT public.mail_gmail_push_receive(${push.email}::text, ${push.historyId}::text, ${push.messageId}::text) AS j`);
    if (received.matched !== true || typeof received.account_id !== 'string') {
      return { ...received, synced: false };
    }
    const row = await this.call<J | null>(Prisma.sql`
      SELECT public.mail_gmail_push_account(${push.email}::text) AS j`);
    if (!row || typeof row.id !== 'string' || typeof row.secret_enc !== 'string') {
      throw new ProblemException(503, 'mail_not_configured',
        { detail: 'Gmail Pub/Sub push matched a mailbox with no sealed secret; reconnect it in Settings -> Mail.' });
    }
    const accountId = row.id as string;
    const secretEnc = row.secret_enc as string;
    let secret: string;
    let clientSecret: string | null;
    try {
      const plain = decryptSecret(this.encKey(), accountId, secretEnc).toString('utf8');
      const parsed = JSON.parse(plain) as { main?: unknown; client_secret?: unknown };
      if (typeof parsed.main !== 'string') throw new Error('shape');
      secret = parsed.main;
      clientSecret = typeof parsed.client_secret === 'string' && parsed.client_secret !== '' ? parsed.client_secret : null;
    } catch {
      throw new ProblemException(503, 'mail_not_configured',
        { detail: 'Gmail Pub/Sub push mailbox secret cannot be read; reconnect it in Settings -> Mail.' });
    }
    const acc = row as unknown as MailboxAccountShape;
    try {
      const written = await this.syncAccount(acc, secret, null, clientSecret, 'push');
      return { ...received, synced: true, stored: written.stored ?? 0 };
    } catch (e) {
      // Non-2xx so Pub/Sub redelivers; the cursor never advanced past
      // unstored mail, and the failure is already in the sync log.
      const detail = e instanceof ProblemException ? 'push sync refused' : 'push sync failed';
      throw new ProblemException(503, 'mail_sync_failed', { detail: `Gmail Pub/Sub ${detail}; redelivery will retry.` });
    }
  }

  /** Pub/Sub receiver settings (System Admin screen): audience + service account, OFF when empty. */
  pubsubSettings() {
    return this.call<J>(Prisma.sql`SELECT public.mail_pubsub_settings_json() AS j`);
  }

  setPubsubSettings(raw: unknown) {
    const b = body(raw);
    const audience = (str(b.audience, '/audience', false) ?? '').trim();
    const serviceAccount = (str(b.service_account, '/service_account', false) ?? '').trim();
    const reason = str(b.reason, '/reason', true);
    if ((audience === '') !== (serviceAccount === '')) {
      throw problems.validation([{ path: '/audience', code: 'invalid',
        message: 'Set both the Pub/Sub audience and service account, or clear both to switch the receiver off.' }]);
    }
    if (audience !== '' && !/^https:\/\/[^\s]{1,500}$/.test(audience)) {
      throw problems.validation([{ path: '/audience', code: 'invalid', message: 'The push endpoint https URL used as the OIDC audience.' }]);
    }
    if (serviceAccount !== '' && !/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(serviceAccount)) {
      throw problems.validation([{ path: '/service_account', code: 'invalid', message: 'A Google service account address (…@….iam.gserviceaccount.com).' }]);
    }
    return this.call<J>(Prisma.sql`
      SELECT public.mail_pubsub_settings_save(${audience}::text, ${serviceAccount}::text, ${reason}::text) AS j`);
  }

  syncLog(q: Query) {
    return this.call<J[]>(Prisma.sql`SELECT public.mail_sync_log_json(${qInt(q, 'limit')}::integer) AS j`);
  }

  shared() {
    return this.call<J[]>(Prisma.sql`SELECT public.mail_shared_json() AS j`);
  }

  sharedSave(raw: unknown) {
    const b = body(raw);
    const id = b.id === null || b.id === undefined ? null : str(b.id, '/id', true);
    if (id) uuid(id);
    const name = str(b.name, '/name', true);
    const address = str(b.address, '/address', true);
    const members = Array.isArray(b.members) ? (b.members as unknown[]).map((x) => str(x, '/members', true)) : null;
    if (!members) throw problems.validation([{ path: '/members', code: 'invalid', message: 'A list of user ids.' }]);
    for (const m of members) uuid(m);
    const reason = str(b.reason, '/reason', true);
    return this.call<J[]>(
      Prisma.sql`SELECT public.admin_mail_shared_save(${id}::uuid, ${name}::text, ${address}::text, ${JSON.stringify(members)}::jsonb, ${reason}::text) AS j`,
    );
  }

  sharedItems(id: string, q: Query) {
    uuid(id);
    const state = qStr(q, 'state');
    if (state !== undefined && !['open', 'claimed', 'done'].includes(state)) {
      throw problems.validation([{ path: '/state', code: 'invalid', message: 'open, claimed or done.' }]);
    }
    return this.call<J[]>(Prisma.sql`SELECT public.mail_shared_items_json(${id}::uuid, ${state ?? null}::text, ${qInt(q, 'limit')}::integer) AS j`);
  }

  sharedPost(id: string, raw: unknown) {
    uuid(id);
    const b = body(raw);
    const subject = str(b.subject, '/subject', false) ?? '';
    const from = str(b.from, '/from', false) ?? '';
    const text = str(b.body_text, '/body_text', false) ?? '';
    return this.call<string>(Prisma.sql`SELECT public.mail_shared_post(${id}::uuid, ${subject}::text, ${from}::text, ${text}::text) AS j`);
  }

  sharedClaim(id: string) {
    uuid(id);
    return this.call<null>(Prisma.sql`SELECT public.mail_shared_claim(${id}::uuid) AS j`);
  }

  sharedDone(id: string, raw: unknown) {
    uuid(id);
    const b = body(raw);
    const note = str(b.note, '/note', false) ?? '';
    return this.call<null>(Prisma.sql`SELECT public.mail_shared_done(${id}::uuid, ${note}::text) AS j`);
  }
}

function body(raw: unknown): J {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw problems.validation([{ path: '/', code: 'invalid', message: 'The body is a JSON object.' }]);
  return raw as J;
}
function str(v: unknown, path: string, required: true): string;
function str(v: unknown, path: string, required: false): string | null;
function str(v: unknown, path: string, required: boolean): string | null {
  if (v === undefined || v === null) {
    if (required) throw problems.validation([{ path, code: 'required', message: 'Required.' }]);
    return null;
  }
  if (typeof v !== 'string') throw problems.validation([{ path, code: 'invalid', message: 'Text.' }]);
  return v;
}
function obj(v: unknown, path: string): J {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw problems.validation([{ path, code: 'invalid', message: 'An object.' }]);
  return v as J;
}
function oneOf(v: unknown, opts: string[], path: string): string {
  const s = str(v, path, true) as string;
  if (!opts.includes(s)) throw problems.validation([{ path, code: 'invalid', message: opts.join(', ') + '.' }]);
  return s;
}
function uuid(v: string): void {
  if (!/^[0-9a-fA-F-]{36}$/.test(v)) throw problems.notFound('The item does not exist or is not visible to you.');
}
function qStr(q: Query, key: string): string | undefined {
  const v = q[key];
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || v.length > 200) throw problems.validation([{ path: `/${key}`, code: 'invalid', message: `${key} is text.` }]);
  return v;
}
function qInt(q: Query, key: string): number | null {
  const v = q[key];
  if (v === undefined) return null;
  const n = Number(v);
  if (typeof v !== 'string' || !/^[0-9]{1,6}$/.test(v) || !Number.isInteger(n)) throw problems.validation([{ path: `/${key}`, code: 'invalid', message: `${key} is a whole number.` }]);
  return n;
}
