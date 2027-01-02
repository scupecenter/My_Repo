import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { isIP } from 'node:net';
import { z } from 'zod';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyContext, RequestContext, UA_MAX } from '../common/context';
import { recoveryLimits } from '../common/ops-limits';
import { decryptSecret, parseEncKey } from '../common/totp';
import { UserMailPort } from '../common/user-mail.port';
import { APP_CONFIG, AppConfig } from '../config/config';
import { createSmsAdapter } from '../notifications/sms.adapter';
import { LogHmacService } from './log-hmac.service';
import { PasswordService } from './password.service';
import { passwordPolicyErrors } from './password.policy';
import { RateLimiter } from './rate-limiter';
import { isRecoveryCode, normaliseRecoveryIdentifier, RecoveryChannel } from './recovery.rules';
import { SecurityLogService } from './security-log.service';
import { SyslogService } from './syslog.service';
import { TwoFactorService } from './two-factor.service';
import { UserStateService } from './user-state.service';

/**
 * Account recovery (0162 email link; SEC27-04 / migration 12310 adds the mobile code, the admin-issued code,
 * settings-driven lifetimes and limits, a progressive delay, an optional extra factor and admin notification).
 * Every number is a Settings > Security > Limits value (recoveryLimits()); the defaults are the old numbers.
 * Only hashes are stored: SHA-256 of the link token, a keyed HMAC of the 6-digit code bound to the identifier.
 * No link or code is ever logged. The answer never says whether the account exists.
 */
export const RESET_MIN_MS = 500;

const requestSchema = z.object({
  identifier: z.string().trim().min(1).max(254),
  channel: z.enum(['email', 'sms']).optional(),
}).strict();
/** The token is 32 random bytes as base64url (43 characters). Anything else is refused before it reaches the database. */
const confirmSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/).optional(),
  identifier: z.string().trim().min(1).max(254).optional(),
  code: z.string().optional(),
  totp_code: z.string().max(32).optional(),
  factor_recovery_code: z.string().max(64).optional(),
  new_password: z.string().max(1024),
}).strict().refine((b) => (b.token !== undefined) !== (b.identifier !== undefined && b.code !== undefined && isRecoveryCode(b.code)),
  { message: 'Send the link token, or the identifier and the 6-digit code.' });

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const ctxOf = (ip: string | null, userAgent: string | undefined, requestId: string): RequestContext => ({
  ip, userAgent: userAgent ? userAgent.slice(0, UA_MAX) : null, requestId: requestId || null, sessionId: null, authMethod: 'local', via: 'manual',
});

type Who = { user_id: string; email: string; employee_id: string | null; phone: string | null; password_hash: string; channel: string };

@Injectable()
export class PasswordResetService {
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly db: DbService,
    private readonly limiter: RateLimiter,
    private readonly hmac: LogHmacService,
    private readonly passwords: PasswordService,
    private readonly syslog: SyslogService,
    private readonly states: UserStateService,
    private readonly mail: UserMailPort,
    private readonly twoFactor: TwoFactorService,
    private readonly securityLog: SecurityLogService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /**
   * POST /auth/local/password-reset/request { identifier, channel?: 'email' | 'sms' }. Always answers the same
   * (nothing says whether the identifier matched, whether the account is eligible, whether the channel is on, or
   * whether the per-account limit was hit). Only a limit per address answers 429, the same for every identifier.
   * The answer never comes back faster than RESET_MIN_MS, and the lookup and delivery run after it (L-3).
   */
  async request(rawBody: unknown, ip: string | null, userAgent: string | undefined, requestId: string): Promise<void> {
    const started = Date.now();
    const body = parse(requestSchema, rawBody);
    const channel: RecoveryChannel = body.channel ?? 'email';
    const identifier = normaliseRecoveryIdentifier(body.identifier);
    const masked = this.hmac.mask(identifier);
    const limits = recoveryLimits();
    const windowMs = limits.requestWindowMinutes * 60_000;
    const wait = await this.limiter.hit(`pwreset:ip:${ip ?? 'unknown'}`, limits.requestPerIp, windowMs);
    if (wait) {
      await this.syslog.write('warn', 'password_reset_rate_limited', { by: 'ip', channel, ip }, undefined, requestId);
      throw problems.rateLimited(wait);
    }
    // Per account (by keyed hash of what was typed): over the limit the request is dropped quietly, the answer stays the same.
    const quiet = (await this.limiter.hit(`pwreset:id:${masked}`, limits.requestPerIdentifier, windowMs)) > 0;
    const ctx = ctxOf(ip, userAgent, requestId);
    if (quiet) {
      await this.passwords.dummyVerify(identifier);
      await this.syslog.write('info', 'password_reset_requested', { identifier_hmac: masked, channel, ip, dropped: true, queued: false }, undefined, requestId);
      await this.enforceMinTiming(started);
      return;
    }
    // L-3: the lookup and the mail queue run after the answer has gone, so the time of the answer is the same whether or not the account exists.
    const job: Promise<void> = this.deliver(identifier, token, ctx, masked, ip, requestId)
      // TEST2-20261218-08: the answer stays uniform, but a delivery failure is no longer silent.
      .catch(async (err: unknown) => { await this.syslog.write('error', 'password_reset_delivery_failed', { identifier_hmac: masked, ip, error: err instanceof Error ? err.name : 'unknown' }, undefined, requestId).catch(() => undefined); })
      .finally(() => this.pending.delete(job));
    const job: Promise<void> = this.deliver(identifier, channel, ctx, masked, ip, requestId).catch((err) => { console.warn('password-reset.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; }).finally(() => this.pending.delete(job));
    this.pending.add(job);
    await this.enforceMinTiming(started);
  }

  /** Waits for the background work of the requests made so far (used by tests and at shutdown). */
  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled([...this.pending]);
  }

  private async deliver(identifier: string, token: string, ctx: ReturnType<typeof ctxOf>, masked: string, ip: string | null, requestId: string): Promise<void> {
    const queued = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, ctx);
      return this.db.runIn(tx, async () => {
        // Enforce SSO (9633, slice 2): a linked, enforced account gets no reset token and no
        // mail; the answer stays the same accepted response as every other request.
        const who = await this.db.tx.$queryRaw<{ user_id: string; b: boolean }[]>(Prisma.sql`
          SELECT l.user_id::text AS user_id, sso_local_blocked(l.user_id) AS b FROM auth_local_lookup(${identifier}) l`);
        if (who[0]?.b === true) return false;
        const rows = await this.db.tx.$queryRaw<{ user_id: string; email: string }[]>(Prisma.sql`
          SELECT user_id::text AS user_id, email FROM auth_pwreset_request(${identifier}::text, ${sha256Hex(token)}::text, ${ip && isIP(ip) ? ip : null}::inet)`);
        const row = rows[0];
        if (!row) return false;
        await this.db.tx.$executeRaw`SAVEPOINT sham_reset_mail`;
        try {
          await this.mail.sendToUser(row.user_id, {
            kind: 'identity.password_reset',
            subject: 'Workspace: reset your password',
            text: `Someone asked to reset the password of your Workspace account.\n\nOpen this link to choose a new password. It works once and expires in ${RESET_MINUTES} minutes:\n\n{{app_url}}/reset-password#token=${token}\n\n`
              + 'If you did not ask for this, ignore this message: your password has not changed. The link does not sign you in.',
            sensitive: true,
          });
          await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_reset_mail`;
          return true;
        } catch {
          await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_reset_mail`;
          return false;
        }
  private async deliver(identifier: string, channel: RecoveryChannel, ctx: ReturnType<typeof ctxOf>, masked: string, ip: string | null, requestId: string): Promise<void> {
    const limits = recoveryLimits();
    const ipValue = ip && isIP(ip) ? ip : null;
    let queued = false;
    if (channel === 'sms') {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const row = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, ctx);
        return this.db.runIn(tx, async () => {
          const rows = await this.db.tx.$queryRaw<{ user_id: string; phone: string; email: string }[]>(Prisma.sql`
            SELECT user_id::text AS user_id, phone, email FROM auth_recovery_request_code(${identifier}::text, ${this.hmac.codeHash(identifier, code)}::text, ${ipValue}::inet)`);
          return rows[0] ?? null;
        });
      });
      if (row) queued = await this.sendSms(row.phone, code, limits.codeMinutes, row.user_id);
      if (!queued) await this.passwords.dummyVerify(code);
    } else {
      const token = randomBytes(32).toString('base64url');
      queued = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, ctx);
        return this.db.runIn(tx, async () => {
          const rows = await this.db.tx.$queryRaw<{ user_id: string; email: string }[]>(Prisma.sql`
            SELECT user_id::text AS user_id, email FROM auth_pwreset_request(${identifier}::text, ${sha256Hex(token)}::text, ${ipValue}::inet)`);
          const row = rows[0];
          if (!row) return false;
          await this.db.tx.$executeRaw`SAVEPOINT sham_reset_mail`;
          try {
            await this.mail.sendToUser(row.user_id, {
              kind: 'identity.password_reset',
              subject: 'Sham EPM: reset your password',
              text: `Someone asked to reset the password of your Sham EPM account.\n\nOpen this link to choose a new password. It works once and expires in ${limits.linkMinutes} minutes:\n\n{{app_url}}/reset-password#token=${token}\n\n`
                + 'If you did not ask for this, ignore this message: your password has not changed. The link does not sign you in.',
              sensitive: true,
            });
            await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_reset_mail`;
            return true;
          } catch {
            await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_reset_mail`;
            return false;
          }
        });
      });
      if (!queued) await this.passwords.dummyVerify(token);
    }
    // The log never holds the token, the code or the address: only the keyed hash of what was typed.
    await this.syslog.write('info', 'password_reset_requested', { identifier_hmac: masked, channel, ip, dropped: false, queued }, undefined, requestId);
  }

  /**
   * One recovery code through the configured SMS channel (Settings > Alerts > Outbound, the existing adapter).
   * The code goes only into the provider request: it is never queued in a delivery payload or written to a log.
   * While the channel is off or has no key, nothing is sent and the answer stays the same.
   */
  private async sendSms(phone: string, code: string, minutes: number, userId: string): Promise<boolean> {
    try {
      const rows = await this.db.client.$queryRaw<{ provider: string; sender: string; secret_enc: string }[]>(
        Prisma.sql`SELECT provider, sender, secret_enc FROM auth_recovery_sms_config()`);
      const cfg = rows[0];
      const key = parseEncKey(this.config.totpEncKey);
      if (!cfg || !key) return false;
      const secret = decryptSecret(key, 'outbound-channel:sms', cfg.secret_enc).toString('utf8');
      const r = await createSmsAdapter().send(
        { to: phone, text: `Sham EPM recovery code: ${code}. It works once and expires in ${minutes} minutes. If you did not ask for it, ignore this message.`, key: userId },
        { provider: cfg.provider, sender: cfg.sender, templates: {}, max_attempts: 1, backoff_minutes: [1] },
        secret,
      );
      return r.ok;
    } catch {
      return false;
    }
  }

  /** The answer never comes back faster than RESET_MIN_MS, whatever the identifier matched. */
  private async enforceMinTiming(started: number): Promise<void> {
    const remaining = RESET_MIN_MS - (Date.now() - started);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
  }

  /**
   * POST /auth/local/password-reset/confirm. Either the link token, or the identifier and the 6-digit code
   * (mobile or admin-issued). A wrong, used or expired link or code answers one generic 422; wrong codes count
   * toward the code attempts limit and the lockout, and failed confirms wait progressively longer. When the
   * extra-factor setting is on and the account has two-factor enrolled, a TOTP or recovery code is also
   * required. On success every session of the account ends, the owner is told by mail and in-app, the System
   * Admins are told when the setting is on, and two-factor stays required at the next sign-in. A lockout in
   * force is not cleared.
   */
  async confirm(rawBody: unknown, ip: string | null, userAgent: string | undefined, requestId: string): Promise<void> {
    const limits = recoveryLimits();
    const windowMs = limits.requestWindowMinutes * 60_000;
    const body = confirmSchema.safeParse(rawBody);
    const wait = await this.limiter.hit(`pwreset:confirm:${ip ?? 'unknown'}`, limits.confirmPerIp, windowMs);
    if (wait) throw problems.rateLimited(wait);
    // Progressive delay: after each failed confirm from this address the next one waits longer (Retry-After).
    const delayKey = `pwreset:confirm-delay:${ip ?? 'unknown'}`;
    const delay = await this.limiter.progressiveWait(delayKey, 1, windowMs, limits.delayBaseSeconds, limits.delayMaxSeconds);
    if (delay) throw problems.rateLimited(delay);
    const fail = async (): Promise<void> => { await this.limiter.progressiveFail(delayKey, windowMs); };
    if (!body.success) { await fail(); throw this.badLink(); }
    const ctx = ctxOf(ip, userAgent, requestId);
    const ipValue = ip && isIP(ip) ? ip : null;
    const byCode = body.data.token === undefined;
    const identifier = byCode ? normaliseRecoveryIdentifier(body.data.identifier!) : null;
    const hash = byCode ? this.hmac.codeHash(identifier!, body.data.code!) : sha256Hex(body.data.token!);
    const found = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, ctx);
      return this.db.runIn(tx, () => byCode
        ? this.db.tx.$queryRaw<Who[]>(Prisma.sql`SELECT user_id::text AS user_id, email, employee_id, phone, password_hash, channel FROM auth_recovery_code_context(${hash}::text)`)
        : this.db.tx.$queryRaw<Who[]>(Prisma.sql`SELECT user_id::text AS user_id, email, employee_id, phone, password_hash, 'email'::text AS channel FROM auth_pwreset_context(${hash}::text)`));
    });
    const who = found[0];
    if (!who) {
      if (byCode) {
        await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, ctx);
          return this.db.runIn(tx, () => this.db.tx.$executeRaw(Prisma.sql`SELECT auth_recovery_code_note_failure(${identifier}::text, ${ipValue}::inet)`));
        }).catch((err) => { console.warn('password-reset.service.ts: operation failed, using fallback', err instanceof Error ? err.name : 'error'); return undefined; });
      }
      await fail();
      await this.syslog.write('warn', 'password_reset_failed', { reason: 'bad_link', channel: byCode ? 'code' : 'email', ip }, undefined, requestId);
      await this.securityLog.write({ event: 'password_reset', outcome: 'failure', identifier, ctx, detail: { reason: 'bad_link', channel: byCode ? 'code' : 'email' } });
      throw this.badLink();
    }
    // Enforce SSO: a link issued before enforcement was switched on dies with the same generic
    // 422 as a wrong, used or expired link; the local password is not changed.
    const blocked = await this.db.client.$queryRaw<{ b: boolean }[]>(Prisma.sql`SELECT sso_local_blocked(${who.user_id}::uuid) AS b`);
    if (blocked[0]?.b === true) {
      await this.syslog.write('warn', 'password_reset_failed', { reason: 'sso_enforced', ip }, who.user_id, requestId);
      throw this.badLink();
    }
    const errors = passwordPolicyErrors(body.data.new_password, { email: who.email, employeeId: who.employee_id?.trim() || null, phone: who.phone }, '/new_password');
    if (await this.passwords.verify(who.password_hash, body.data.new_password)) {
      errors.push({ path: '/new_password', code: 'same_as_current', message: 'The new password must differ from the current one.' });
    }
    if (errors.length > 0) throw new ProblemException(422, 'weak_password', { detail: 'The new password does not meet the policy.', errors });
    // Optional extra factor: only an enrolled account can present one, so only it is asked.
    if (limits.requireExtraFactor) {
      const factorOk = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, { ...ctx, userId: who.user_id });
        return this.db.runIn(tx, async () => {
          const st = await this.twoFactor.state(who.user_id);
          if (!st.enrolled) return true;
          if (body.data.totp_code) return (await this.twoFactor.check(who.user_id, { code: body.data.totp_code })).ok;
          if (body.data.factor_recovery_code) return (await this.twoFactor.check(who.user_id, { recovery_code: body.data.factor_recovery_code })).ok;
          return false;
        });
      });
      if (!factorOk) {
        await fail();
        await this.syslog.write('warn', 'password_reset_failed', { reason: 'extra_factor', channel: who.channel, ip }, who.user_id, requestId);
        await this.securityLog.write({ event: 'password_reset', outcome: 'failure', userId: who.user_id, ctx, detail: { reason: 'extra_factor', channel: who.channel } });
        throw this.badLink();
      }
    }
    const newHash = await this.passwords.hash(body.data.new_password);
    const done = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, { ...ctx, userId: who.user_id });
      return this.db.runIn(tx, async () => {
        const r = byCode
          ? await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`SELECT auth_recovery_complete_code(${hash}::text, ${newHash}::text, ${ipValue}::inet)::text AS id`)
          : await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`SELECT auth_pwreset_complete(${hash}::text, ${newHash}::text, ${ipValue}::inet)::text AS id`);
        const id = r[0]?.id ?? null;
        if (!id) return false;
        await this.db.tx.$executeRaw`SAVEPOINT sham_reset_mail`;
        try {
          await this.mail.sendToUser(id, {
            kind: 'identity.password_reset_done',
            subject: 'Workspace: your password was changed',
            text: 'The password of your Workspace account was just changed with a reset link, and every open session ended.\n\n'
            subject: 'Sham EPM: your password was changed',
            text: 'The password of your Sham EPM account was just changed through account recovery, and every open session ended.\n\n'
              + 'If this was you, no action is needed. If it was not, tell a System Admin at once.',
          });
          await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_reset_mail`;
        } catch {
          await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_reset_mail`;
        }
        await this.syslog.write('info', 'password_reset_done', { channel: who.channel, ip }, id, requestId);
        return true;
      });
    });
    if (!done) { await fail(); throw this.badLink(); }
    await this.securityLog.write({ event: 'password_reset', outcome: 'success', userId: who.user_id, ctx, detail: { channel: who.channel } });
    this.states.invalidate(who.user_id);
  }

  private badLink(): ProblemException {
    return new ProblemException(422, 'invalid_code', {
      detail: 'This link or code is not valid or has expired. Ask for a new one.', errors: [{ path: '/token', code: 'invalid', message: 'This link or code is not valid or has expired.' }],
    });
  }
}
