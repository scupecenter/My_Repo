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
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { mailProviderFor, type MailboxAccountShape, type ProviderMessage } from './providers';
import {
  isRevokedConsentError, mailboxAddressOf, mailboxAuthorizeUrl, mailboxProfileCall,
  mailboxTokenExchange, newOAuthState, oauthStateHash, pkcePair, redirectUriProblem,
  syncIntervalProblem, type MailboxOAuthApp, type MailboxOAuthProvider,
} from './mailbox-oauth';

type Query = Record<string, unknown>;
type J = Record<string, unknown>;

/**
 * M5 (migration 2200): the per-employee company mailbox. Every row operation goes through the database doors of 2200
 * (the doors own the module switch, the owner checks and the audit); this service adds what the database must never
 * see: the token encryption (AES-256-GCM, the account id is the authenticated data, the key is TOTP_ENC_KEY), the
 * provider calls and the body sanitizing (the same allow-list as the Library forms, W5).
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
    }).catch((e: unknown) => { this.log.error(`mailbox_sync claim failed: ${e instanceof Error ? e.message : 'error'}`); throw e; });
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
        if (isRevokedConsentError(detail)) {
          const accRow = row.account as Record<string, unknown>;
          const owner = typeof accRow.user_id === 'string' ? accRow.user_id
            : typeof accRow.owner_id === 'string' ? accRow.owner_id : null;
          const prov = accRow.provider === 'gmail' ? 'google' : 'microsoft';
          if (owner) {
            await this.db.client.$transaction(async (tx) => {
              await applyContext(tx, jobContext('mailbox_sync'));
              await tx.$queryRaw(Prisma.sql`SELECT mail_oauth_alert_record(${owner}::uuid, ${prov}::text, ${'revoked'}::text, ${detail}::text) AS j`);
            }).catch((alertErr: unknown) => this.log.error(`mail_oauth_alert_record failed: ${alertErr instanceof Error ? alertErr.message : 'error'}`));
          }
        }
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

  /** Module state + masked CON-10 mail apps (additive oauth_apps field).
   *  mail_oauth_app_json grant-gate: any signed-in user reads the masked
   *  app state (no secret), so the field is unconditional here. */
  async module() {
    const base = await this.call<J>(Prisma.sql`SELECT public.mail_module_json() AS j`);
    const apps = await this.oauthApps();
    return { ...base, oauth_apps: (apps as J).apps ?? apps };
  }

  setModule(ifMatch: string | undefined, raw: unknown) {
    const b = body(raw);
    // CON-10 app save rides this admin door: {oauth_app: {...saveOauthApp body}}
    if (b.oauth_app !== undefined) return this.saveOauthApp(b.oauth_app);
    if (typeof b.enabled !== 'boolean') throw problems.validation([{ path: '/enabled', code: 'invalid', message: 'true or false.' }]);
    const reason = str(b.reason, '/reason', true);
    return this.call<J>(
      Prisma.sql`SELECT public.admin_set_mail_module(${b.enabled}::boolean, ${reason}::text, ${parseIfMatch(ifMatch)}::integer) AS j`,
    );
  }

  /** Own account + own unacknowledged CON-10 alerts (additive field;
   *  mail_oauth_alerts_json grant-gate is the owner alone). */
  async myAccount() {
    const acc = await this.call<J | null>(Prisma.sql`SELECT public.mail_my_account() AS j`);
    if (!acc) return acc;
    const alerts = await this.oauthAlerts();
    return { ...acc, oauth_alerts: (alerts as J).items ?? alerts };
  }

  /** Connect or reconnect the caller's mailbox. `secret` (token or password) is encrypted here and lands in the definer-only store. */
  async connect(raw: unknown) {
    const b = body(raw);
    // CON-10 two-click connect rides the connect door:
    // {connect_via: 'oauth', provider: 'microsoft'|'google', redirect_uri}
    if (b.connect_via === 'oauth') return this.oauthStart(b);
    // CON-10 alert acknowledgement: {ack_alert_id: number}
    if (b.ack_alert_id !== undefined) return this.oauthAlertAck(String(b.ack_alert_id));
    const provider = oneOf(b.provider, ['graph', 'ews', 'imap', 'gmail'], '/provider');
    const address = str(b.email_address, '/email_address', true);
    const display = str(b.display_name, '/display_name', false) ?? '';
    const config = obj(b.config, '/config');
    const secret = str(b.secret, '/secret', true);
    const smtpSecret = str(b.smtp_secret, '/smtp_secret', false);
    const acc = await this.call<J>(Prisma.sql`SELECT public.mail_account_save(${provider}::text, ${address}::text, ${display}::text, ${JSON.stringify(config)}::jsonb) AS j`);
    const id = str((acc as J).id, '/id', true);
    // One envelope per account: the main secret, and an optional separate SMTP password for setups where they differ.
    const enc = encryptSecret(this.encKey(), id, Buffer.from(JSON.stringify({ main: secret, smtp: smtpSecret }), 'utf8'));
    await this.call<null>(Prisma.sql`SELECT public.mail_secret_put(${id}::uuid, ${enc}::text) AS j`);
    return acc;
  }

  /** CON-10: the admin-saved mail apps (masked; the secret never leaves the server). */
  oauthApps() {
    return this.call<J>(Prisma.sql`SELECT public.mail_oauth_app_json() AS j`);
  }

  async saveOauthApp(raw: unknown) {
    const b = body(raw);
    const provider = oneOf(b.provider, ['microsoft', 'google'], '/provider');
    const tenant = str(b.tenant_id, '/tenant_id', false);
    const client = str(b.client_id, '/client_id', true);
    const secret = str(b.client_secret, '/client_secret', false);
    const interval = b.sync_interval_minutes;
    const problem = syncIntervalProblem(interval);
    if (problem) throw problems.validation([{ path: '/sync_interval_minutes', code: 'invalid', message: problem }]);
    if (typeof b.enabled !== 'boolean') throw problems.validation([{ path: '/enabled', code: 'invalid', message: 'true or false.' }]);
    const reason = str(b.reason, '/reason', true);
    const enc = secret ? encryptSecret(this.encKey(), `mail-app:${provider}`, Buffer.from(secret, 'utf8')) : null;
    return this.call<J>(Prisma.sql`SELECT public.mail_oauth_app_save(${provider}::text, ${tenant}::text, ${client}::text, ${enc}::text, ${interval as number}::int, ${b.enabled}::boolean, ${reason}::text) AS j`);
  }

  private async oauthRuntime(provider: MailboxOAuthProvider): Promise<MailboxOAuthApp> {
    const r = await this.call<J>(Prisma.sql`SELECT public.mail_oauth_app_runtime(${provider}::text) AS j`);
    if (r.enabled !== true || typeof r.client_id !== 'string' || r.client_id === '') {
      throw problems.validation([{ path: '/provider', code: 'mail_connect_off', message: 'Mailbox connect is not enabled for this provider (Settings > Mail > Module).' }]);
    }
    const secret = typeof r.secret_enc === 'string' && r.secret_enc !== ''
      ? decryptSecret(this.encKey(), `mail-app:${provider}`, r.secret_enc).toString('utf8') : undefined;
    return {
      provider, tenantId: typeof r.tenant_id === 'string' ? r.tenant_id : undefined,
      clientId: r.client_id, clientSecret: secret,
      syncIntervalMinutes: typeof r.sync_interval_minutes === 'number' ? r.sync_interval_minutes : 15,
      enabled: true,
    };
  }

  /** Provider JSON call over the pinned-HTTPS door (SSRF-safe, no bare fetch); errors surface, never swallowed. */
  private async pinnedJson(url: string, opts: { method: string; headers: Record<string, string>; body?: string }): Promise<J> {
    const resolved = await resolveWebhookUrl(url);
    if ('error' in resolved) {
      throw problems.validation([{ path: '/', code: 'mail_connect_failed', message: `The provider address was refused: ${resolved.error}` }]);
    }
    const res = await requestPinnedHttpsBody(resolved.target, { ...opts, timeoutMs: 30_000, maxResponseBytes: 1_048_576 });
    let parsed: unknown;
    try {
      parsed = JSON.parse(res.body.toString('utf8')) as unknown;
    } catch (e: unknown) {
      this.log.error(`mailbox provider answer was not JSON (status ${res.status}): ${e instanceof Error ? e.message : 'error'}`);
      throw problems.validation([{ path: '/', code: 'mail_connect_failed', message: 'The provider answer was not readable.' }]);
    }
    return (parsed && typeof parsed === 'object' ? parsed : {}) as J;
  }

  /** CON-10 step 1: Connect button -> consent URL (authorization code + PKCE, single-use state). */
  async oauthStart(raw: unknown) {
    const b = body(raw);
    const provider = oneOf(b.provider, ['microsoft', 'google'], '/provider') as MailboxOAuthProvider;
    const redirect = str(b.redirect_uri, '/redirect_uri', true);
    const problem = redirectUriProblem(redirect);
    if (problem) throw problems.validation([{ path: '/redirect_uri', code: 'invalid', message: problem }]);
    const app = await this.oauthRuntime(provider);
    const { verifier, challenge } = pkcePair();
    const state = newOAuthState();
    const hash = oauthStateHash(state);
    const verifierEnc = encryptSecret(this.encKey(), `mail-state:${hash}`, Buffer.from(verifier, 'utf8'));
    await this.call<J>(Prisma.sql`SELECT public.mail_oauth_state_create(${hash}::text, ${provider}::text, ${verifierEnc}::text, ${redirect}::text) AS j`);
    return { authorize_url: mailboxAuthorizeUrl(app, redirect, state, challenge) };
  }

  /** CON-10 step 2: provider callback -> exchange, profile, seal the refresh token per account. */
  async oauthCallback(q: Query) {
    const code = qStr(q, 'code');
    const state = qStr(q, 'state');
    const error = qStr(q, 'error');
    if (error) throw problems.validation([{ path: '/', code: 'mail_connect_refused', message: `The provider refused the connect: ${error}` }]);
    if (!code || !state) throw problems.validation([{ path: '/', code: 'invalid', message: 'code and state are required.' }]);
    const hash = oauthStateHash(state);
    const st = await this.call<J>(Prisma.sql`SELECT public.mail_oauth_state_consume(${hash}::text) AS j`);
    const provider = st.provider as MailboxOAuthProvider;
    const app = await this.oauthRuntime(provider);
    const verifier = decryptSecret(this.encKey(), `mail-state:${hash}`, String(st.verifier_enc)).toString('utf8');
    const exchange = mailboxTokenExchange(app, code, String(st.redirect_uri), verifier);
    const token = await this.pinnedJson(exchange.url, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: exchange.body,
    });
    if (typeof token.access_token !== 'string' || typeof token.refresh_token !== 'string') {
      const detail = typeof token.error === 'string' ? token.error : 'no tokens in provider answer';
      throw problems.validation([{ path: '/', code: 'mail_connect_failed', message: `The mailbox connect failed: ${detail}` }]);
    }
    const profileCall = mailboxProfileCall(provider, token.access_token);
    const profile = await this.pinnedJson(profileCall.url, { method: 'GET', headers: profileCall.headers });
    const address = mailboxAddressOf(provider, profile);
    if (!address) throw problems.validation([{ path: '/', code: 'mail_connect_failed', message: 'The provider did not name the mailbox address.' }]);
    const accountProvider = provider === 'microsoft' ? 'graph' : 'gmail';
    const config = provider === 'microsoft'
      ? { tenant_id: app.tenantId ?? '', client_id: app.clientId, oauth_connect: true }
      : { client_id: app.clientId, oauth_connect: true };
    const acc = await this.call<J>(Prisma.sql`SELECT public.mail_account_save(${accountProvider}::text, ${address}::text, ${''}::text, ${JSON.stringify(config)}::jsonb) AS j`);
    const id = str((acc as J).id, '/id', true);
    const enc = encryptSecret(this.encKey(), id, Buffer.from(JSON.stringify({ main: token.refresh_token, smtp: app.clientSecret ?? null }), 'utf8'));
    await this.call<null>(Prisma.sql`SELECT public.mail_secret_put(${id}::uuid, ${enc}::text) AS j`);
    await this.call<J>(Prisma.sql`SELECT public.mail_oauth_alert_record(${String(st.user_id)}::uuid, ${provider}::text, ${'connected'}::text, ${address}::text) AS j`)
      .catch((e: unknown) => this.log.error(`mail_oauth_alert_record(connected) failed: ${e instanceof Error ? e.message : 'error'}`));
    return { connected: true, provider, email_address: address };
  }

  oauthAlerts() {
    return this.call<J>(Prisma.sql`SELECT public.mail_oauth_alerts_json() AS j`);
  }

  oauthAlertAck(id: string) {
    if (!/^[0-9]{1,18}$/.test(id)) throw problems.notFound('The item does not exist or is not visible to you.');
    return this.call<J>(Prisma.sql`SELECT public.mail_oauth_alert_ack(${Number(id)}::bigint) AS j`);
  }

  disconnect() {
    return this.call<null>(Prisma.sql`SELECT public.mail_account_off() AS j`);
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

  /** An on-demand sync: fetch from the provider, sanitize every body, store through the door, record the outcome. */
  async sync() {
    const { acc, secret, smtpSecret } = await this.accountWithSecret();
    const provider = mailProviderFor(acc, secret, smtpSecret);
    try {
      await provider.check();
      const f = await provider.fetch(null, 50);
      // The sync window is the employee's choice (config.sync_window_days, 1-365): older mail is not stored.
      const win = Number(acc.config?.sync_window_days ?? 0);
      const cutoff = Number.isInteger(win) && win >= 1 && win <= 365 ? Date.now() - win * 86400000 : null;
      const messages = f.messages
        .filter((m) => cutoff === null || !m.received_at || Number.isNaN(Date.parse(m.received_at)) || Date.parse(m.received_at) >= cutoff)
        .map((m) => this.sanitizeMessage(m));
      return await this.call<J>(
        Prisma.sql`SELECT public.mail_sync_write(${acc.id}::uuid, 'sync', 'ok', ${`stored ${messages.length}`}::text, ${JSON.stringify(messages)}::jsonb, ${f.cursor}::text, NULL::text) AS j`,
      );
    } catch (e) {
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
    const provider = mailProviderFor(acc, secret, smtpSecret);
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

  /** Shared-inbox transition door: {action: 'claim'|'done', ...done body}. */
  sharedTransition(id: string, raw: unknown) {
    const b = body(raw);
    if (b.action === 'claim') return this.sharedClaim(id);
    if (b.action === 'done') return this.sharedDone(id, b);
    throw problems.validation([{ path: '/action', code: 'invalid',
      message: 'action is claim or done.' }]);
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
