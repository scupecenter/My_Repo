import { Inject, Injectable, Logger } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { Prisma } from '../generated/prisma/client';
import { APP_CONFIG, AppConfig } from '../config/config';
import { RequestContext, UA_MAX, applyContext } from '../common/context';
import { SecurityLogService } from '../common/security-log.service';
import { DbService } from '../db/db.service';
import { inSsoDoor } from './sso-door';
import { ProblemException, problems } from '../common/problem';
import { authorizeUrl, exchangeCode, fetchDiscovery, newNonce, newState, pkceChallenge, pkceVerifier, stateHash, verifyIdToken } from './oidc';
import { RateLimiter } from './rate-limiter';
import { SessionService } from './session.service';
import { SSO_SECRET_AAD } from '../settings/sso.service';
import { decryptSecret, parseEncKey } from './totp';
import { SyslogService } from './syslog.service';

const LOGIN_LIMIT_PER_IP = 20;
const CALLBACK_LIMIT_PER_IP = 30;
const WINDOW_MS = 60_000;

interface SsoValue {
  enabled: boolean;
  issuer_url: string;
  client_id: string;
  client_secret_enc: string;
  scopes: string;
  button_en: string;
  button_ar: string;
}

/**
 * The OIDC sign-in flow (N-065, migration 0906, contract 0.15.906): GET /auth/sso/login starts an attempt (server-side
 * state, 10 minutes, single use) and redirects to the configured issuer; GET /auth/sso/callback checks the state,
 * exchanges the code (client_secret_post), verifies the RS256 identity token against the issuer's JWKS (issuer,
 * audience, expiry, nonce) and creates the session. auth_session_create (0014+0906) wants the proof in the database:
 * a consumed state for the user's email, consumed in the same minute. The local sign-in is untouched.
 */
@Injectable()
export class SsoSigninService {
  private readonly log = new Logger(SsoSigninService.name);

  constructor(
    private readonly db: DbService,
    private readonly sessions: SessionService,
    private readonly limiter: RateLimiter,
    private readonly syslog: SyslogService,
    private readonly securityLog: SecurityLogService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private async cfg(): Promise<SsoValue> {
    const r = await this.db.client.$queryRaw<{ v: SsoValue }[]>`SELECT sso_value() AS v`;
    return r[0]!.v;
  }

  private redirectUri(): string {
    // Only the configured app origin is trusted; forwarded host/proto headers never shape the redirect URI.
    const base = this.webBase();
    if (!base) throw new ProblemException(404, 'not_found', { detail: 'SSO sign-in is not available.' });
    return `${base}/api/auth/sso/callback`;
  }

  private webBase(): string {
    return (this.config.appBaseUrl ?? '').replace(/\/+$/, '');
  }

  private ctx(ip: string | null, userAgent: string | undefined, requestId: string): RequestContext {
    return { ip, userAgent: userAgent ? userAgent.slice(0, UA_MAX) : null, requestId: requestId || null, authMethod: 'oidc', via: 'manual' };
  }

  /** GET /auth/sso/login: start an attempt. Answers the issuer's authorize URL, or null while SSO is off. */
  async login(ip: string | null, userAgent: string | undefined, requestId: string, identifier: string | undefined, returnTo: string | undefined): Promise<{ url: string; stateHash: string }> {
    const wait = await this.limiter.hit(`sso-login:ip:${ip ?? 'unknown'}`, LOGIN_LIMIT_PER_IP, WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    const c = await this.cfg();
    if (!c.enabled) throw new ProblemException(404, 'not_found', { detail: 'SSO sign-in is not enabled.' });
    const discovery = await fetchDiscovery(c.issuer_url);

    // Only a path on this app is ever returned to (an open redirect is not one).
    const target = typeof returnTo === 'string' && /^\/(?!\/)/.test(returnTo) && returnTo.length <= 512 ? returnTo : '/my-work';
    // ADR 0002 §9b: the identifier is resolved server-side only; a hint reaches the provider only when it is email-shaped.
    const hint = typeof identifier === 'string' && /^[^@\s]{1,64}@[^@\s]{1,190}$/.test(identifier) ? identifier.toLowerCase() : undefined;

    const encKey = parseEncKey(this.config.totpEncKey);
    if (!encKey) throw new ProblemException(404, 'not_found', { detail: 'SSO sign-in is not available.' });
    const state = newState();
    const nonce = newNonce();
    const redirectUri = this.redirectUri();
    await inSsoDoor(this.db, 'oidc_start', (tx) => tx.$queryRaw(Prisma.sql`
      SELECT oidc_state_create(${stateHash(state)}::text, ${nonce}::text, ${target}::text, ${hint ?? null}::text,
        ${ip && /^\d+\.\d+\.\d+\.\d+$|^[0-9a-fA-F:]+$/.test(ip) ? ip : null}::inet) AS until`));
    await this.syslog.write('info', 'sso_sign_in_started', { ip, registry_email_hmac: hint ? 'set' : undefined }, undefined, requestId);
    return { url: authorizeUrl(discovery, c.client_id, redirectUri, state, nonce, c.scopes, hint, pkceChallenge(pkceVerifier(encKey, state))), stateHash: stateHash(state) };
  }

  /** GET /auth/sso/callback: finish an attempt. Answers the session token and the path to return to. */
  async callback(code: string | undefined, state: string | undefined, stateCookie: string | undefined, ip: string | null, userAgent: string | undefined, requestId: string): Promise<{ token: string; returnTo: string }> {
    const wait = await this.limiter.hit(`sso-callback:ip:${ip ?? 'unknown'}`, CALLBACK_LIMIT_PER_IP, WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    const ctx = this.ctx(ip, userAgent, requestId);
    // Browser-bound state: the login response set an HttpOnly cookie holding the state hash; a callback that
    // arrives in a different browser (login CSRF) has no matching cookie and is refused before consuming state.
    const cookieOk = !!state && !!stateCookie && stateCookie.length === stateHash(state).length
      && timingSafeEqual(Buffer.from(stateCookie), Buffer.from(stateHash(state)));
    if (!code || !state || !/^[A-Za-z0-9_-]{43}$/.test(state) || !cookieOk) {
      await this.securityLog.write({ event: 'sign_in_failed', outcome: 'failure', ctx, detail: { reason: 'sso_bad_callback' } });
      throw problems.badRequest('The sign-in answer is not complete. Start again.');
    }
    const c = await this.cfg();
    if (!c.enabled) throw new ProblemException(404, 'not_found', { detail: 'SSO sign-in is not enabled.' });

    // The state is consumed before the token exchange, so a replay of the same callback never gets a session.
    const { attempt, consumed } = await inSsoDoor(this.db, 'oidc_callback', async (tx) => {
      const loaded = await tx.$queryRaw<{ nonce: string; return_to: string; registry_email: string | null }[]>(Prisma.sql`
        SELECT nonce, return_to, registry_email FROM oidc_state_load(${stateHash(state)}::text)`);
      const found = loaded[0];
      if (!found) return { attempt: undefined, consumed: false };
      const r = await tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`SELECT oidc_state_consume(${stateHash(state)}::text) AS ok`);
      return { attempt: found, consumed: r[0]?.ok === true };
    });
    if (!attempt || !consumed) {
      await this.securityLog.write({ event: 'sign_in_failed', outcome: 'failure', ctx, detail: { reason: 'sso_state_unknown_or_used' } });
      throw problems.badRequest('This sign-in attempt is unknown, used up or expired. Start again.');
    }

    try {
      const discovery = await fetchDiscovery(c.issuer_url);
      const key = parseEncKey(this.config.totpEncKey);
      if (!key || !c.client_secret_enc) throw new Error('sso secret not configured');
      const secret = decryptSecret(key, SSO_SECRET_AAD, c.client_secret_enc).toString('utf8');
      const verifier = pkceVerifier(key, state);
      const idToken = await exchangeCode(discovery.token_endpoint, c.client_id, secret, code, this.redirectUri(), verifier);
      const who = await verifyIdToken(idToken, discovery, c.client_id, attempt.nonce);

      if (attempt.registry_email && attempt.registry_email.toLowerCase() !== who.email) {
        // The provider signed in a different account than the identifier on the sign-in form resolved to (ADR 0002 §9b).
        await this.securityLog.write({ event: 'callback_account_mismatch', outcome: 'failure', ctx, detail: { reason: 'sso_email_mismatch' } });
        throw problems.invalidCredentials();
      }

      // A new account is created only for an email domain on the SSO_ALLOWED_DOMAINS list; otherwise only an existing account signs in.
      const allowCreate = this.config.ssoAllowedDomains.includes(who.email.split('@')[1] ?? '');
      // One short transaction under the signed callback context (migrations 9336 and 9351). The state is bound to the verified email first: the upsert door
      // needs that fresh bound state as its proof.
      const up = await inSsoDoor(this.db, 'oidc_callback', async (tx) => {
        const bound = await tx.$queryRaw<{ ok: boolean }[]>(Prisma.sql`
          SELECT oidc_state_finish(${stateHash(state)}::text, ${who.email}::text, ${who.mfa}::boolean) AS ok`);
        if (bound[0]?.ok !== true) throw new Error('sso state could not be bound');
        return tx.$queryRaw<{ user_id: string; created: boolean }[]>(Prisma.sql`
          SELECT user_id, created FROM oidc_user_upsert(${who.email}::text, ${who.name}::text, ${who.sub}::text, ${allowCreate}::boolean, ${who.iss}::text)`);
      });
      const { user_id: userId, created } = up[0]!;

      const token = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, { ...ctx, userId });
        return this.db.runIn(tx, async () => (await this.sessions.create(userId, 'oidc', ip, userAgent)).token);
      });
      await this.syslog.write('info', 'sso_sign_in_ok', { ip, provisioned: created }, userId, requestId);
      await this.securityLog.write({ event: 'sign_in_succeeded', outcome: 'success', userId, ctx, detail: { method: 'oidc', provisioned: created } });
      return { token, returnTo: attempt.return_to };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      this.log.warn(`sso callback failed: ${e instanceof Error ? e.message.split('\n')[0] : 'unknown'}`);
      await this.syslog.write('warn', 'sso_sign_in_failed', { ip, reason: e instanceof Error ? e.message.split('\n')[0] : 'unknown' }, undefined, requestId);
      await this.securityLog.write({ event: 'sign_in_failed', outcome: 'failure', ctx, detail: { reason: 'sso_exchange_or_token' } });
      throw problems.invalidCredentials();
    }
  }
}
