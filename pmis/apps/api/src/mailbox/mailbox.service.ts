import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { parseEncKey, encryptSecret, decryptSecret } from '../common/totp';
import { APP_CONFIG, AppConfig } from '../config/config';
import { mapDbError } from '../common/db-errors';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { DbService } from '../db/db.service';
import { sanitizeHtml } from '../library/sanitize';
import {
  applyMailFieldMapping, mailCatalogEntry, mailConflictDecision,
  mailConnectionFingerprint, mailProviderFor, validateMailFieldMapping,
  type MailConflictPolicy, type MailboxAccountShape, type ProviderMessage,
} from './providers';
import { normalizeHostAllowlist } from '../integrations/pinned-https';

type Query = Record<string, unknown>;
type J = Record<string, unknown>;

/**
 * M5 (migration 2200): the per-employee company mailbox. Every row operation goes through the database doors of 2200
 * (the doors own the module switch, the owner checks and the audit); this service adds what the database must never
 * see: the token encryption (AES-256-GCM, the account id is the authenticated data, the key is TOTP_ENC_KEY), the
 * provider calls and the body sanitizing (the same allow-list as the Library forms, W5).
 */
@Injectable()
export class MailboxService {
  constructor(private readonly db: DbService, @Inject(APP_CONFIG) private readonly config: AppConfig) {}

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

  /**
   * Connect or reconnect the caller's mailbox. The catalogue entry gates the
   * provider, the custom field mapping and conflict policy are validated,
   * and the provider check runs BEFORE anything is saved: only a tested
   * connection is stored, with its test fingerprint in the config.
   * `secret` (token or password) is encrypted here and lands in the
   * definer-only store.
   */
  async connect(raw: unknown) {
    const b = body(raw);
    const provider = oneOf(b.provider, ['graph', 'ews', 'imap'], '/provider');
    const address = str(b.email_address, '/email_address', true);
    const display = str(b.display_name, '/display_name', false) ?? '';
    const config = obj(b.config, '/config');
    const secret = str(b.secret, '/secret', true);
    const smtpSecret = str(b.smtp_secret, '/smtp_secret', false);
    const entry = mailCatalogEntry('mail_graph_ews_imap');
    if (!entry || !(entry.providers as readonly string[]).includes(provider)) {
      throw problems.validation([{ path: '/provider', code: 'not_in_catalogue', message: 'This mail provider is not in the central catalogue.' }]);
    }
    const mapping = validateMailFieldMapping(config.field_mapping);
    if (!mapping.ok) {
      throw problems.validation([{ path: '/config/field_mapping', code: 'invalid', message: `Field mapping refused: ${mapping.errors.join(', ')}.` }]);
    }
    const policyRaw = config.conflict_policy ?? entry.conflictPolicy;
    if (policyRaw !== 'provider_wins' && policyRaw !== 'local_wins' && policyRaw !== 'manual') {
      throw problems.validation([{ path: '/config/conflict_policy', code: 'invalid', message: 'provider_wins, local_wins or manual.' }]);
    }
    const candidate: MailboxAccountShape = { id: '', provider, email_address: address, config };
    try {
      await mailProviderFor(candidate, secret, smtpSecret, await this.hostAllowlist()).check();
    } catch (e) {
      const detail = e instanceof Error ? e.message.slice(0, 300) : 'check failed';
      throw problems.validation([{ path: '/', code: 'connect_test_failed', message: `The mailbox connection test failed, nothing was saved: ${detail}` }]);
    }
    const fingerprint = mailConnectionFingerprint(candidate, secret, smtpSecret);
    const storedConfig = {
      ...config, field_mapping: mapping.mapping, conflict_policy: policyRaw,
      connection_fingerprint: fingerprint,
    };
    const acc = await this.call<J>(Prisma.sql`SELECT public.mail_account_save(${provider}::text, ${address}::text, ${display}::text, ${JSON.stringify(storedConfig)}::jsonb) AS j`);
    const id = str((acc as J).id, '/id', true);
    // One envelope per account: the main secret, and an optional separate SMTP password for setups where they differ.
    const enc = encryptSecret(this.encKey(), id, Buffer.from(JSON.stringify({ main: secret, smtp: smtpSecret }), 'utf8'));
    await this.call<null>(Prisma.sql`SELECT public.mail_secret_put(${id}::uuid, ${enc}::text) AS j`);
    return { ...(acc as J), connection_fingerprint: fingerprint };
  }

  /** Full delete (DELETE /mailbox/account): the account row goes, and with it
   * by cascade the sealed secret, every synced message and attachment row
   * and the sync log. Not a status flip. */
  disconnect() {
    return this.call<J>(Prisma.sql`SELECT public.mail_account_delete() AS j`);
  }

  /** Item 253: the private mail-host allowlist from Settings (default empty/OFF), read live per connection. */
  private async hostAllowlist(): Promise<string[]> {
    const v = await this.call<unknown>(Prisma.sql`SELECT public.security_host_allowlist('security.mail_host_allowlist') AS j`);
    return normalizeHostAllowlist(v);
  }

  /** The account row of the caller with its decrypted secret, for the provider adapters only. */
  private async accountWithSecret(): Promise<{ acc: MailboxAccountShape; secret: string; smtpSecret: string | null }> {
    const acc = await this.myAccount();
    if (!acc || typeof (acc as J).id !== 'string') throw problems.validation([{ path: '/', code: 'no_mailbox', message: 'Connect your mailbox first (Settings → Mail).' }]);
    const a = acc as unknown as MailboxAccountShape;
    const enc = await this.call<string | null>(Prisma.sql`SELECT public.mail_secret_take(${a.id}::uuid) AS j`);
    if (!enc) throw problems.validation([{ path: '/', code: 'no_secret', message: 'The mailbox token is missing. Connect the mailbox again.' }]);
    let secret: string;
    let smtpSecret: string | null;
    try {
      const plain = decryptSecret(this.encKey(), a.id, enc).toString('utf8');
      const parsed = JSON.parse(plain) as { main?: unknown; smtp?: unknown };
      if (typeof parsed.main !== 'string') throw new Error('shape');
      secret = parsed.main;
      smtpSecret = typeof parsed.smtp === 'string' && parsed.smtp !== '' ? parsed.smtp : null;
    } catch {
      throw problems.validation([{ path: '/', code: 'bad_secret', message: 'The mailbox token cannot be read. Connect the mailbox again.' }]);
    }
    return { acc: a, secret, smtpSecret };
  }

  /** The stored test fingerprint must still match the credential/config in
   * force; a rotated secret or a changed endpoint reconnects (and retests)
   * instead of silently riding the old test. A legacy account without a
   * fingerprint (connected before this gate) keeps working until its next
   * reconnect, which tests and stores one. */
  private verifyFingerprint(acc: MailboxAccountShape, secret: string, smtpSecret: string | null): void {
    const stored = acc.config?.connection_fingerprint;
    if (typeof stored !== 'string' || stored === '') return;
    if (stored !== mailConnectionFingerprint(acc, secret, smtpSecret)) {
      throw problems.validation([{ path: '/', code: 'fingerprint_mismatch', message: 'The mailbox credential or endpoint changed since its connection test. Connect the mailbox again (Settings → Mail).' }]);
    }
  }

  private mappingAndPolicy(acc: MailboxAccountShape): { mapping: ReturnType<typeof validateMailFieldMapping>['mapping']; policy: MailConflictPolicy } {
    const mapping = validateMailFieldMapping(acc.config?.field_mapping);
    if (!mapping.ok) {
      throw problems.validation([{ path: '/config/field_mapping', code: 'invalid', message: `Field mapping refused: ${mapping.errors.join(', ')}.` }]);
    }
    const raw = acc.config?.conflict_policy;
    const policy: MailConflictPolicy = raw === 'provider_wins' || raw === 'local_wins' || raw === 'manual'
      ? raw : (mailCatalogEntry('mail_graph_ews_imap')?.conflictPolicy ?? 'manual');
    return { mapping: mapping.mapping, policy };
  }

  /** An on-demand sync: fetch from the provider, sanitize every body, apply
   * the account field mapping, decide conflicts against the stored copy,
   * store through the door, record the outcome. */
  async sync() {
    const { acc, secret, smtpSecret } = await this.accountWithSecret();
    this.verifyFingerprint(acc, secret, smtpSecret);
    const { mapping, policy } = this.mappingAndPolicy(acc);
    const provider = mailProviderFor(acc, secret, smtpSecret, await this.hostAllowlist());
    try {
      await provider.check();
      const f = await provider.fetch(null, 50);
      // The sync window is the employee's choice (config.sync_window_days, 1-365): older mail is not stored.
      const win = Number(acc.config?.sync_window_days ?? 0);
      const cutoff = Number.isInteger(win) && win >= 1 && win <= 365 ? Date.now() - win * 86400000 : null;
      const fetched = f.messages
        .filter((m) => cutoff === null || !m.received_at || Number.isNaN(Date.parse(m.received_at)) || Date.parse(m.received_at) >= cutoff)
        .map((m) => this.sanitizeMessage(m));
      const messages: ProviderMessage[] = [];
      let conflicts = 0;
      let kept = 0;
      for (const m of fetched) {
        const mapped = applyMailFieldMapping(m, mapping);
        const doorMessage: ProviderMessage = {
          ...m,
          id: typeof mapped.provider_msg_id === 'string' && mapped.provider_msg_id !== '' ? mapped.provider_msg_id.slice(0, 500) : m.id,
          subject: typeof mapped.subject === 'string' ? mapped.subject.slice(0, 500) : m.subject,
          from: typeof mapped.from_address === 'string' ? mapped.from_address.slice(0, 500) : m.from,
          received_at: typeof mapped.received_at === 'string' && !Number.isNaN(Date.parse(mapped.received_at))
            ? new Date(mapped.received_at).toISOString() : m.received_at,
          is_read: typeof mapped.is_read === 'boolean' ? mapped.is_read : m.is_read,
          has_attachments: typeof mapped.has_attachments === 'boolean' ? mapped.has_attachments : m.has_attachments,
        };
        const local = await this.call<{ received_at: string | null; is_read: boolean } | null>(
          Prisma.sql`SELECT public.mail_message_state(${doorMessage.id}::text) AS j`,
        );
        if (local) {
          const decision = mailConflictDecision({
            policy,
            localReceivedAt: local.received_at && !Number.isNaN(Date.parse(local.received_at))
              ? new Date(local.received_at).toISOString() : null,
            providerReceivedAt: doorMessage.received_at ?? null,
            localRead: local.is_read === true, providerRead: doorMessage.is_read === true,
          });
          if (decision.action === 'conflict') { conflicts += 1; continue; }
          if (decision.action === 'keep') { kept += 1; continue; }
        }
        messages.push(doorMessage);
      }
      return await this.call<J>(
        Prisma.sql`SELECT public.mail_sync_write(${acc.id}::uuid, 'sync', 'ok', ${`stored ${messages.length}, conflicts ${conflicts}, kept ${kept}`}::text, ${JSON.stringify(messages)}::jsonb, ${f.cursor}::text, NULL::text) AS j`,
      );
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const detail = e instanceof Error ? e.message.slice(0, 500) : 'sync failed';
      await this.call<J>(Prisma.sql`SELECT public.mail_sync_write(${acc.id}::uuid, 'sync', 'error', ${detail}::text, NULL::jsonb, NULL::text, ${detail}::text) AS j`);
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

  /** A send goes through the mail policy door of 0364 first (mail_send_guard); a refused address never reaches the provider. */
  async send(raw: unknown) {
    const b = body(raw);
    const to = str(b.to, '/to', true);
    const subject = str(b.subject, '/subject', true);
    const bodyText = str(b.body_text, '/body_text', true);
    if (bodyText.length > 20000) throw problems.validation([{ path: '/body_text', code: 'too_long', message: 'Up to 20000 characters.' }]);
    const refused = await this.call<string | null>(Prisma.sql`SELECT public.mail_send_guard(${to}::text) AS j`);
    if (refused) throw problems.validation([{ path: '/to', code: 'mail_policy', message: `The mail policy refuses this address: ${refused}` }]);
    const { acc, secret, smtpSecret } = await this.accountWithSecret();
    this.verifyFingerprint(acc, secret, smtpSecret);
    const provider = mailProviderFor(acc, secret, smtpSecret, await this.hostAllowlist());
    try {
      const detail = await provider.send(to, subject, bodyText);
      await this.call<J>(Prisma.sql`SELECT public.mail_sync_write(${acc.id}::uuid, 'send', 'ok', ${`${detail}: ${to}`}::text, NULL::jsonb, NULL::text, NULL::text) AS j`);
      return { sent: true };
    } catch (e) {
      const detail = e instanceof Error ? e.message.slice(0, 500) : 'send failed';
      await this.call<J>(Prisma.sql`SELECT public.mail_sync_write(${acc.id}::uuid, 'send', 'error', ${`${to}: ${detail}`}::text, NULL::jsonb, NULL::text, ${detail}::text) AS j`);
      throw problems.validation([{ path: '/', code: 'send_failed', message: `The send failed: ${detail}` }]);
    }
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
