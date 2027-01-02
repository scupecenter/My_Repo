import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { ProblemException, problems } from '../common/problem';
import { INCOMPLETE_OK_KEY, PUBLIC_KEY } from './decorators';
import { COOKIE_NAME, LEGACY_COOKIE_NAME, SessionService, parseCookie } from './session.service';
import { UserStateService } from './user-state.service';
import { ApiTokenAuthService } from './api-token-auth.service';
import { RateLimiter } from './rate-limiter';
import { tokenMayCall } from './token-routes';
import { SecurityLogService } from './security-log.service';
import { contextFromRequest } from '../common/context';
import { externalMayCall } from './external-routes';
import { apiPath, guestMayCall, portalMayCall } from './guest-routes';
import { TrialGateService } from './trial-gate.service';
import { globalRatePlan } from '../common/ops-limits';
import { SyslogService } from '../db/syslog.service';

/** The app route the screen reports in X-Workspace-Screen (Online now, current screen). Anything else is ignored. */
const SCREEN_RE = /^\/[A-Za-z0-9/_\-.?=&%]{0,199}$/;

const TOKEN_PER_MINUTE = 120;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Global guard. In order: session cookie, idle/absolute/revoked check, user status, sliding touch (not for X-Workspace-Live),
 * CSRF on unsafe methods, then the account gates: must change password (ADR 0012 section 5) and pending assignment (ADR 0002 section 5).
 */
@Injectable()
export class SessionGuard implements CanActivate {
  constructor(
    private readonly trial: TrialGateService,
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly states: UserStateService,
    private readonly securityLog: SecurityLogService,
    private readonly apiTokens: ApiTokenAuthService,
    private readonly limiter: RateLimiter,
    private readonly syslog: SyslogService,
  ) {}

  /** ARCH46-25: the general rate limit over every API route (Settings > Security > Limits,
   * rate.global_per_minute / rate.global_ip_per_minute; 0 removes a window). Counters are the
   * durable rate_limit_events windows; a refusal is 429 with Retry-After and a System Log
   * alert/audit row. Health-style live polls count too: the defaults (1200/user, 6000/address
   * per minute) sit far above ordinary use and an admin can raise or remove them. */
  private async globalRate(userId: string | null, ip: string | null): Promise<void> {
    for (const w of globalRatePlan(userId, ip)) {
      const wait = await this.limiter.hit(w.key, w.limit);
      if (wait > 0) {
        await this.syslog.write('warn', 'global_rate_limited', { key: w.key.split(':').slice(0, 2).join(':'), limit: w.limit }, userId ?? undefined);
        throw new ProblemException(429, 'rate_limited', { detail: 'Too many requests in the last minute. Try again later.', headers: { 'Retry-After': String(wait) }, commit: true });
      }
    }
  }

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    const req0 = ctx.switchToHttp().getRequest<Request>();
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) {
      await this.globalRate(null, req0.ip ?? null);
      return true;
    }
    const incompleteOk = this.reflector.getAllAndOverride<boolean>(INCOMPLETE_OK_KEY, targets) === true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const token = parseCookie(req.headers.cookie, COOKIE_NAME) ?? parseCookie(req.headers.cookie, LEGACY_COOKIE_NAME);
    if (!token) {
      const bearer = /^Bearer (\S+)$/.exec(req.header('authorization') ?? '')?.[1];
      if (bearer) return this.canActivateWithToken(req, bearer, incompleteOk);
      await this.globalRate(null, req.ip ?? null);
      throw problems.unauthenticated();
    }
    const found = await this.sessions.load(token, (sid) => void this.securityLog.sessionExpired(sid, contextFromRequest(req)));
    // ARCH46-25: a dead or suspended session still counts against the general per-address
    // window, so replaying one cannot walk around the limit the public routes obey.
    if (!found) { await this.globalRate(null, req.ip ?? null); throw problems.unauthenticated('The session has ended. Sign in again.'); }
    const { session, user } = found;
    if (user.status === 'suspended' || user.status === 'disabled') { await this.globalRate(null, req.ip ?? null); throw problems.unauthenticated('The session has ended. Sign in again.'); }

    const live = (req.header('x-workspace-live') ?? req.header('x-pmis-live')) === '1';

    if (!SAFE_METHODS.has(req.method) && !this.sessions.csrfOk(session, req)) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'The CSRF token is missing or wrong. Send the X-CSRF-Token from GET /auth/session.' });
    }

    if (!live) {
      const screen = req.header('x-workspace-screen') ?? req.header('x-pmis-screen');
      await this.sessions.touch(session.id, screen && SCREEN_RE.test(screen) ? screen : null);
    }

    // Enforce SSO (9633, slice 2): a local session opened before enforcement was switched on
    // stops working at once (sign-out stays reachable so the cookie can be cleared cleanly).
    if (session.authMethod === 'local' && !(req.method === 'POST' && apiPath(req.originalUrl) === '/auth/logout')
      && (await this.sessions.localBlocked(user.id, true))) {
      throw problems.unauthenticated('The session has ended. Sign in again.');
    }
    const state = await this.states.get(user.id, user.email, user.status);
    req.auth = { session, user, state, ip: req.ip ?? null, live };
    await this.globalRate(user.id, req.ip ?? null);

    this.guestGate(req, state);
    this.externalGate(req, state, session.twoFactor);
    this.portalGate(req, state);

    await this.trialGate(req, user.id, state.isAdmin);
    if (!incompleteOk) {
      if (session.authMethod === 'local' && state.mustChange) {
        throw new ProblemException(403, 'password_change_required', { detail: 'Change your password first (POST /auth/local/password).' });
      }
      if (state.pending) {
        throw new ProblemException(403, 'pending_assignment', { detail: 'Your account is waiting for an assignment by an administrator.' });
      }
    }
    return true;
  }
  /**
   * External gateway identity (migration 12708): default-deny route allowlist
   * (auth/external-routes.ts), MFA-passed session only, and a suspended/revoked identity or a
   * switched-off gateway ends access at once (sessions are also revoked in the database).
   * Applies to session and API-token callers alike; an API token never passes (no MFA).
   */
  private externalGate(req: Request, state: Awaited<ReturnType<UserStateService['get']>>, twoFactor: boolean): void {
    if (!state.external) return;
    const path = apiPath(req.originalUrl);
    if (state.external.status !== 'active' || !state.external.enabled) {
      if (req.method === 'POST' && path === '/auth/logout') return;
      throw problems.unauthenticated('The external gateway access has ended.');
    }
    if (!twoFactor) {
      if (req.method === 'POST' && (path === '/auth/logout' || path === '/auth/local/password')) return;
      throw new ProblemException(403, 'mfa_required', { detail: 'Multi-factor authentication is required for external gateway accounts.' });
    }
    if (!externalMayCall(req.method, path, state.external.roleCode)) {
      throw new ProblemException(403, 'external_forbidden', { detail: 'An external gateway account may only use its assigned tasks and orders.' });
    }
  }
  /** Guest account (migration 0872): stops at its end date or when an admin ends it, and only reads (guest-routes.ts). Applies to session and API-token callers alike (TEST2-20261218-06). */
  private guestGate(req: Request, state: Awaited<ReturnType<UserStateService['get']>>): void {
    if (!state.guest) return;
    if (state.guest.ended || state.guest.expiresAt.getTime() <= Date.now()) throw problems.unauthenticated('The guest access has ended.');
    if (!guestMayCall(req.method, apiPath(req.originalUrl))) {
      throw new ProblemException(403, 'guest_read_only', { detail: 'A guest account can only view the pages shared with it.' });
    }
  }
  /** Portal account (12730): confined to the one workspace routes. Applies to session and API-token callers alike. */
  private portalGate(req: Request, state: Awaited<ReturnType<UserStateService['get']>>): void {
    if (!state.portalMember || state.isAdmin) return;
    if (!portalMayCall(req.method, apiPath(req.originalUrl))) {
      throw new ProblemException(403, 'portal_only', { detail: 'A contractors/vendors account can only use its portal workspace.' });
    }
  }
  /**
   * 10860: an expired trial is enforced, not only stored. read_only refuses every write except sign-out,
   * the own password change, step-up and the presence heartbeat; block_signin refuses everything except
   * sign-out and the trial status read. A System Admin is always exempt (the function also exempts them),
   * so the trial setting stays reachable and can be extended or switched off.
   */
  private async trialGate(req: Request, userId: string, isAdmin: boolean): Promise<void> {
    const behaviour = await this.trial.behaviour(userId, isAdmin);
    if (!behaviour) return;
    const path = apiPath(req.originalUrl);
    if (behaviour === 'block_signin') {
      if ((req.method === 'POST' && path === '/auth/logout') || (req.method === 'GET' && path === '/settings/client-setup/trial/status')) return;
      throw new ProblemException(403, 'trial_expired', { detail: 'The trial period has ended. A System Admin can still sign in.' });
    }
    if (SAFE_METHODS.has(req.method)) return;
    if (path === '/auth/logout' || path === '/auth/local/password' || path === '/auth/local/step-up' || /^\/me\/presence(\/|$)/.test(path)) return;
    throw new ProblemException(403, 'trial_read_only', { detail: 'The trial period has ended; the system is read only. A System Admin can extend the trial.' });
  }
  /**
   * A personal API token (migration 0890) instead of a session: read only, on the scopes of the token, as its owner. No cookie, no CSRF, no session is made,
   * and the step-up never applies. The same account gates run (pending assignment, password change). A token the database does not know answers 401.
   */
  private async canActivateWithToken(req: Request, secret: string, incompleteOk: boolean): Promise<boolean> {
    const id = await this.apiTokens.identify(secret);
    // ARCH46-25: an unknown token counts against the general per-address window too.
    if (!id) { await this.globalRate(null, req.ip ?? null); throw problems.unauthenticated('The API token is not valid.'); }
    const wait = await this.limiter.hit(`api-token:${id.id}`, TOKEN_PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    if (!tokenMayCall(id.scopes, req.method, apiPath(req.originalUrl))) {
      throw new ProblemException(403, 'action_forbidden', { detail: 'This API token may only read the data of its scopes.' });
    }
    await this.globalRate(id.userId, req.ip ?? null);
    const owner = await this.sessions.loadUser(id.userId);
    if (!owner || owner.status !== 'active') throw problems.unauthenticated('The API token is not valid.');
    const state = await this.states.get(owner.id, owner.email, owner.status);
    // A token minted before the account became a guest must not keep working on its scopes.
    this.guestGate(req, state);
    this.externalGate(req, state, false);
    this.portalGate(req, state);
    await this.trialGate(req, owner.id, state.isAdmin);
    if (state.mustChange && !incompleteOk) throw new ProblemException(403, 'password_change_required', { detail: 'The owner of this token must change the password first.' });
    if (state.pending && !incompleteOk) throw new ProblemException(403, 'pending_assignment', { detail: 'The owner of this token is waiting for an assignment by an administrator.' });
    const now = new Date();
    req.auth = {
      session: { id: `api-token:${id.id}`, authMethod: 'local', csrfToken: '', createdAt: now, lastActivityAt: now, expiresAt: id.expiresAt, stepupAt: null, twoFactor: false, dbNow: now },
      user: owner, state, ip: req.ip ?? null, live: false, apiToken: { id: id.id, scopes: id.scopes },
    };
    await this.apiTokens.markUsed(id.hash, id.userId);
    return true;
  }
}
