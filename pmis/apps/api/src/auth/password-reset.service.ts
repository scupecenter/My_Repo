import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { z } from 'zod';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { applyContext, RequestContext, UA_MAX } from '../common/context';
import { UserMailPort } from '../common/user-mail.port';
import { LogHmacService } from './log-hmac.service';
import { PasswordService } from './password.service';
import { passwordPolicyErrors } from './password.policy';
import { RateLimiter } from './rate-limiter';
import { SyslogService } from './syslog.service';
import { UserStateService } from './user-state.service';

/** "Forgot password" by email (migration 0162). Every choice is listed in the pull request. */
const RESET_REQUEST_LIMIT_PER_IP = 10;
const RESET_REQUEST_LIMIT_PER_IDENTIFIER = 3;
const RESET_WINDOW_MS = 60 * 60_000;
const RESET_CONFIRM_LIMIT_PER_IP = 20;
const RESET_MINUTES = 30;
export const RESET_MIN_MS = 500;

const requestSchema = z.object({ identifier: z.string().trim().min(1).max(254) }).strict();
/** The token is 32 random bytes as base64url (43 characters). Anything else is refused before it reaches the database. */
const confirmSchema = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), new_password: z.string().max(1024) }).strict();

const sha256Hex = (s: string): string => createHash('sha256').update(s).digest('hex');
const ctxOf = (ip: string | null, userAgent: string | undefined, requestId: string): RequestContext => ({
  ip, userAgent: userAgent ? userAgent.slice(0, UA_MAX) : null, requestId: requestId || null, sessionId: null, authMethod: 'local', via: 'manual',
});
/** Same normalisation as the sign-in box: an email in lower case, a phone without spaces. */
const normalise = (s: string): string => {
  const t = s.trim();
  return t.includes('@') ? t.toLowerCase() : t.replace(/[\s()-]/g, '');
};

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
  ) {}

  /**
   * POST /auth/local/password-reset/request. Always answers the same (nothing says whether the identifier matched, whether the account is eligible, or
   * whether the per-account limit was hit). Only a limit per address answers 429, which is the same for every identifier. The answer also never comes
   * back faster than RESET_MIN_MS, and a request that matched nothing still pays for a dummy argon2 verify, the same trick the sign-in box uses, so
   * how long the request took says nothing about the account either.
   */
  async request(rawBody: unknown, ip: string | null, userAgent: string | undefined, requestId: string): Promise<void> {
    const started = Date.now();
    const { identifier: typed } = parse(requestSchema, rawBody);
    const identifier = normalise(typed);
    const masked = this.hmac.mask(identifier);
    const wait = await this.limiter.hit(`pwreset:ip:${ip ?? 'unknown'}`, RESET_REQUEST_LIMIT_PER_IP, RESET_WINDOW_MS);
    if (wait) {
      await this.syslog.write('warn', 'password_reset_rate_limited', { by: 'ip', ip }, undefined, requestId);
      throw problems.rateLimited(wait);
    }
    // Per account (by keyed hash of what was typed): over the limit the request is dropped quietly, the answer stays the same.
    const quiet = (await this.limiter.hit(`pwreset:id:${masked}`, RESET_REQUEST_LIMIT_PER_IDENTIFIER, RESET_WINDOW_MS)) > 0;
    // The token is made for every request, matched or not, so the work does not tell the two apart.
    const token = randomBytes(32).toString('base64url');
    const ctx = ctxOf(ip, userAgent, requestId);
    if (quiet) {
      await this.passwords.dummyVerify(token);
      await this.syslog.write('info', 'password_reset_requested', { identifier_hmac: masked, ip, dropped: true, queued: false }, undefined, requestId);
      await this.enforceMinTiming(started);
      return;
    }
    // L-3: the lookup and the mail queue run after the answer has gone, so the time of the answer is the same whether or not the account exists.
    const job: Promise<void> = this.deliver(identifier, token, ctx, masked, ip, requestId)
      // TEST2-20261218-08: the answer stays uniform, but a delivery failure is no longer silent.
      .catch(async (err: unknown) => { await this.syslog.write('error', 'password_reset_delivery_failed', { identifier_hmac: masked, ip, error: err instanceof Error ? err.name : 'unknown' }, undefined, requestId).catch((e2: unknown) => new Logger('PasswordReset').error(`password_reset_delivery_failed could not be recorded: ${e2 instanceof Error ? e2.name : 'unknown'}`)); })
      .finally(() => this.pending.delete(job));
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
      });
    });
    // No row still pays for a dummy argon2 verify, the same trick the sign-in box uses.
    if (!queued) await this.passwords.dummyVerify(token);
    // The log never holds the token or the email: only the keyed hash of what was typed and whether the request was dropped.
    await this.syslog.write('info', 'password_reset_requested', { identifier_hmac: masked, ip, dropped: false, queued }, undefined, requestId);
  }

  /** The answer never comes back faster than RESET_MIN_MS, whatever the identifier matched. */
  private async enforceMinTiming(started: number): Promise<void> {
    const remaining = RESET_MIN_MS - (Date.now() - started);
    if (remaining > 0) await new Promise((resolve) => setTimeout(resolve, remaining));
  }

  /**
   * POST /auth/local/password-reset/confirm. A wrong, used or expired link answers one generic 422. The new password goes through the same policy as
   * a password change; on success every session of the account ends and two-factor stays required at the next sign-in.
   */
  async confirm(rawBody: unknown, ip: string | null, userAgent: string | undefined, requestId: string): Promise<void> {
    const body = confirmSchema.safeParse(rawBody);
    const wait = await this.limiter.hit(`pwreset:confirm:${ip ?? 'unknown'}`, RESET_CONFIRM_LIMIT_PER_IP, RESET_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    if (!body.success) throw this.badLink();
    const hash = sha256Hex(body.data.token);
    const ctx = ctxOf(ip, userAgent, requestId);
    const ipValue = ip && isIP(ip) ? ip : null;
    const found = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, ctx);
      return this.db.runIn(tx, () => this.db.tx.$queryRaw<{ user_id: string; email: string; employee_id: string | null; phone: string | null; password_hash: string }[]>(
        Prisma.sql`SELECT user_id::text AS user_id, email, employee_id, phone, password_hash FROM auth_pwreset_context(${hash}::text)`));
    });
    const who = found[0];
    if (!who) {
      await this.syslog.write('warn', 'password_reset_failed', { reason: 'bad_link', ip }, undefined, requestId);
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
    const newHash = await this.passwords.hash(body.data.new_password);
    const done = await this.db.client.$transaction(async (tx) => {
      await applyContext(tx, { ...ctx, userId: who.user_id });
      return this.db.runIn(tx, async () => {
        const r = await this.db.tx.$queryRaw<{ id: string | null }[]>(Prisma.sql`SELECT auth_pwreset_complete(${hash}::text, ${newHash}::text, ${ipValue}::inet)::text AS id`);
        const id = r[0]?.id ?? null;
        if (!id) return false;
        await this.db.tx.$executeRaw`SAVEPOINT sham_reset_mail`;
        try {
          await this.mail.sendToUser(id, {
            kind: 'identity.password_reset_done',
            subject: 'Workspace: your password was changed',
            text: 'The password of your Workspace account was just changed with a reset link, and every open session ended.\n\n'
              + 'If this was you, no action is needed. If it was not, tell a System Admin at once.',
          });
          await this.db.tx.$executeRaw`RELEASE SAVEPOINT sham_reset_mail`;
        } catch {
          await this.db.tx.$executeRaw`ROLLBACK TO SAVEPOINT sham_reset_mail`;
        }
        await this.syslog.write('info', 'password_reset_done', { ip }, id, requestId);
        return true;
      });
    });
    if (!done) throw this.badLink();
    this.states.invalidate(who.user_id);
  }

  private badLink(): ProblemException {
    return new ProblemException(422, 'invalid_code', {
      detail: 'This link is not valid or has expired. Ask for a new one.', errors: [{ path: '/token', code: 'invalid', message: 'This link is not valid or has expired.' }],
    });
  }
}
