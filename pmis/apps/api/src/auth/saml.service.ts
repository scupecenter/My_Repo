import { deflateRawSync } from 'node:zlib';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { DbService } from '../db/db.service';
import { AuthService, SessionBody } from './auth.service';
import type { AuthContext } from './auth.types';
import { LogHmacService } from './log-hmac.service';
import { RateLimiter } from './rate-limiter';
import { StepUpService } from './step-up.service';
import { SamlError, buildSpMetadata, escapeXmlAttr, responseIssuer, verifySamlResponse } from './saml-xml';
import { SessionService } from './session.service';
import { inSsoDoor } from './sso-door';
import { SyslogService } from './syslog.service';
import { UserStateService } from './user-state.service';
import { SecurityLogService } from '../common/security-log.service';
import { UA_MAX, applyContext } from '../common/context';

const reason = z.string().trim().min(3).max(500);
const httpsUrl = z.string().trim().regex(/^https:\/\/[^/\s]+/, 'An https URL.');
const attrName = z.string().trim().regex(/^[A-Za-z0-9._:/-]{1,128}$/, 'An attribute name.');
const nameIdFormat = z.enum([
  'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
  'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
  'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified',
]);

const spPutSchema = z.object({ entity_id: z.string().trim().min(1).max(512), acs_url: httpsUrl, enabled: z.boolean(), reason }).strict();
const idpPutSchema = z.object({
  entity_id: z.string().trim().min(1).max(512),
  label: z.string().trim().min(1).max(120),
  sso_url: httpsUrl,
  slo_url: z.union([httpsUrl, z.literal(''), z.null()]).optional(),
  // empty or missing on an update = keep the stored certificate; a new provider must bring one (the database refuses a create without it)
  certificate: z.union([z.string().trim().max(8192), z.null()]).optional(),
  nameid_format: nameIdFormat,
  email_attribute: attrName,
  first_name_attribute: attrName,
  last_name_attribute: attrName,
  jit_provision: z.boolean(),
  enforce_sso: z.boolean(),
  allowed_domains: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/).max(253)).max(50).default([]),
  enabled: z.boolean(),
  reason,
}).strict();
const allowLinkSchema = z.object({ allowed: z.boolean(), reason }).strict();
const deleteSchema = z.object({ reason }).strict();

interface SpJson { entity_id: string; acs_url: string; enabled: boolean; version: number; [k: string]: unknown; }
interface IdpRow {
  id: string; entity_id: string; label: string; certificate: string; nameid_format: string;
  email_attribute: string; first_name_attribute: string; last_name_attribute: string;
  jit_provision: boolean; enforce_sso: boolean; enabled: boolean;
}

/** How long a login redirect stays answerable (the user may spend a while at the IdP, MFA included). */
const REQUEST_TTL_S = 15 * 60;
/** P-L2 (9203): the public SAML answers (providers, metadata, login start) are rate-limited per IP, as sso-public is. */
const PUBLIC_LIMIT_PER_IP = 30;
const PUBLIC_WINDOW_MS = 60_000;
const EMAIL_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress';
const GIVEN_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname';
const SURNAME_CLAIM = 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname';

/**
 * FT-03 (migration 4264): SAML 2.0 single sign-on. The admin configures the service provider (entity id, ACS URL)
 * and one IdP per row (SSO URL, signing certificate, attribute mapping). The sign-in page reads the public list and
 * links to GET /auth/saml/login/:id, which redirects to the IdP with a deflated AuthnRequest (HTTP-Redirect binding,
 * unsigned in this slice: the SP holds no signing key). The IdP POSTs the Response to the ACS, which verifies it
 * end to end (Issuer, Audience, Conditions, signature against the stored certificate, no replay) and signs the user
 * in with a normal session whose method is 'saml'. An account that does not exist is refused unless the IdP allows
 * just-in-time provisioning. SCIM (FT-27) is a separate, later item.
 */
@Injectable()
export class SamlService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly sessions: SessionService,
    private readonly states: UserStateService,
    private readonly auth: AuthService,
    private readonly limiter: RateLimiter,
    private readonly hmac: LogHmacService,
    private readonly syslog: SyslogService,
    private readonly securityLog: SecurityLogService,
    private readonly stepUp: StepUpService,
  ) {}

  private invalid(): ProblemException {
    return problems.invalidCredentials();
  }

  /** P-H2 (9202): a delegation of admin.settings edit does not reach the SAML configuration; the actor is a System Admin and the change asks for a step-up (as SsoService.put does). */
  private async requireSystemAdmin(auth: AuthContext): Promise<void> {
    if (!(await this.access.isSystemAdmin())) throw new ProblemException(403, 'action_forbidden', { detail: 'Only a System Admin changes the SAML configuration.' });
    await this.stepUp.require(auth);
  }

  /** The ACS sets the session cookie (the same cookie local sign-in sets). */
  setSessionCookie(res: Response, token: string): void {
    this.sessions.setCookie(res, token);
  }

  /** GET /settings/integrations/saml: the SP row plus every IdP (admin.settings view). */
  async overview() {
    await this.access.requireAdmin('admin.settings', 'view');
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT saml_idps_json() AS j`;
    return r[0]!.j;
  }

  /** PUT /settings/integrations/saml/sp: the service-provider row (System Admin + step-up, P-H2). */
  async setSp(auth: AuthContext, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(spPutSchema, raw);
    const r = await this.db.tx.$queryRaw<{ j: SpJson }[]>(Prisma.sql`
      SELECT admin_set_saml_sp(${b.entity_id}::text, ${b.acs_url}::text, ${b.enabled}::boolean, ${b.reason}::text, ${version}::int) AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/integrations/saml/idps/:id — an absent id creates the provider (System Admin + step-up, P-H2). */
  async saveIdp(auth: AuthContext, id: string | undefined, ifMatch: string | undefined, raw: unknown) {
    await this.requireSystemAdmin(auth);
    const version = parseIfMatch(ifMatch);
    const b = parse(idpPutSchema, raw);
    if (id !== undefined && !/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT saml_idp_save(${id ?? null}::uuid, ${b.entity_id}::text, ${b.label}::text, ${b.sso_url}::text,
        ${b.slo_url ?? null}::text, ${b.certificate ? b.certificate : null}::text, ${b.nameid_format}::text, ${b.email_attribute}::text,
        ${b.first_name_attribute}::text, ${b.last_name_attribute}::text, ${b.jit_provision}::boolean,
        ${b.enforce_sso}::boolean, ${b.enabled}::boolean, ${b.reason}::text, ${version}::int, ${b.allowed_domains}::text[]) AS j`);
    return r[0]!.j;
  }

  /** PUT /settings/integrations/saml/users/:user_id/link: the admin's explicit "this existing account may link to an identity provider at its next SAML sign-in" (or take it back). An account is never linked by email alone. */
  async allowLink(auth: AuthContext, userId: string, raw: unknown) {
    await this.requireSystemAdmin(auth);
    const b = parse(allowLinkSchema, raw);
    if (!/^[0-9a-f-]{36}$/i.test(userId)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT admin_allow_saml_link(${userId}::uuid, ${b.allowed}::boolean, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** DELETE /settings/integrations/saml/idps/:id (System Admin + step-up, P-H2; refused while accounts link to it). */
  async deleteIdp(auth: AuthContext, id: string, raw: unknown) {
    await this.requireSystemAdmin(auth);
    const b = parse(deleteSchema, raw);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw problems.notFound();
    const r = await this.db.tx.$queryRaw<{ j: Record<string, unknown> }[]>(Prisma.sql`
      SELECT saml_idp_delete(${id}::uuid, ${b.reason}::text) AS j`);
    return r[0]!.j;
  }

  /** GET /auth/saml/providers: the enabled IdPs for the sign-in page (public; id and label only, P-L2; rate-limited per IP). */
  async publicProviders(ip: string | null) {
    const wait = await this.limiter.hit(`saml-public:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    const r = await inSsoDoor(this.db, 'saml_login', (tx) => tx.$queryRaw<{ j: Record<string, unknown> }[]>`SELECT saml_idps_public_json() AS j`);
    return r[0]!.j;
  }

  /** GET /auth/saml/metadata: the SP metadata document (public; rate-limited per IP, P-L2). */
  async metadata(ip: string | null): Promise<string> {
    const wait = await this.limiter.hit(`saml-public:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    const sp = await this.sp('saml_login');
    if (!sp.entity_id || !sp.acs_url) throw new ProblemException(409, 'invalid_transition', { detail: 'SAML is not configured yet.' });
    return buildSpMetadata(sp.entity_id, sp.acs_url);
  }

  /** The SP row for a public path: read under the signed job context of that path (4264: saml_sp_json refuses any other session). */
  private async sp(job: 'saml_login' | 'saml_callback'): Promise<SpJson> {
    const r = await inSsoDoor(this.db, job, (tx) => tx.$queryRaw<{ j: SpJson }[]>`SELECT saml_sp_json() AS j`);
    return r[0]!.j;
  }

  /**
   * The AuthnRequest ID is a token this server can recognise without storing it: `_` + 40 hex of random + 8 hex of the expiry (seconds) + 32 hex of a keyed signature over
   * the random part, the expiry and the IdP id. The IdP echoes it as InResponseTo; the ACS accepts a Response only when the token is one we signed for that IdP and has not expired.
   * A Response that answers no request of ours (unsolicited, or for another IdP) is refused.
   */
  private newRequestId(idpId: string): string {
    const nonce = randomBytes(20).toString('hex');
    const exp = Math.floor(Date.now() / 1000 + REQUEST_TTL_S).toString(16).padStart(8, '0');
    return `_${nonce}${exp}${this.hmac.sign('saml-request', `${nonce}${exp}${idpId}`)}`;
  }

  private requestIdValid(id: string, idpId: string): boolean {
    const m = /^_([0-9a-f]{40})([0-9a-f]{8})([0-9a-f]{32})$/.exec(id);
    if (!m) return false;
    const want = Buffer.from(this.hmac.sign('saml-request', `${m[1]}${m[2]}${idpId}`));
    const got = Buffer.from(m[3]!);
    if (want.length !== got.length || !timingSafeEqual(want, got)) return false;
    return Number.parseInt(m[2]!, 16) * 1000 > Date.now();
  }

  /**
   * GET /auth/saml/login/:idp: the Redirect-binding AuthnRequest. The RelayState carries only the IdP id: the ACS
   * validates the Response against that IdP (issuer, signature, audience, InResponseTo), so a swapped RelayState is rejected
   * rather than trusted. No server state is kept for the request: its ID is a signed, expiring token (newRequestId), and
   * its hash is returned so the controller can bind it to this browser with an HttpOnly cookie (login CSRF).
   */
  async loginUrl(idpId: string, ip: string | null): Promise<{ url: string; requestHash: string }> {
    const wait = await this.limiter.hit(`saml-public:ip:${ip ?? 'unknown'}`, PUBLIC_LIMIT_PER_IP, PUBLIC_WINDOW_MS);
    if (wait) throw problems.rateLimited(wait);
    if (!/^[0-9a-f-]{36}$/i.test(idpId)) throw problems.notFound();
    const sp = await this.sp('saml_login');
    if (!sp.enabled || !sp.entity_id || !sp.acs_url) throw new ProblemException(409, 'invalid_transition', { detail: 'SAML is not enabled.' });
    const rows = await inSsoDoor(this.db, 'saml_login', (tx) => tx.$queryRaw<{ j: { sso_url: string; enabled: boolean; nameid_format: string } | null }[]>(
      Prisma.sql`SELECT saml_idp_login_json(${idpId}::uuid) AS j`,
    ));
    const idp = rows[0]?.j;
    if (!idp || !idp.enabled) throw problems.notFound();
    const id = this.newRequestId(idpId);
    const instant = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const xml = `<samlp:AuthnRequest xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="${id}" Version="2.0" IssueInstant="${instant}" Destination="${escapeXmlAttr(idp.sso_url)}" AssertionConsumerServiceURL="${escapeXmlAttr(sp.acs_url)}" ProtocolBinding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST"><saml:Issuer>${escapeXmlAttr(sp.entity_id)}</saml:Issuer><samlp:NameIDPolicy Format="${escapeXmlAttr(idp.nameid_format)}" AllowCreate="true"/></samlp:AuthnRequest>`;
    const encoded = deflateRawSync(Buffer.from(xml, 'utf8')).toString('base64');
    const u = new URL(idp.sso_url);
    u.searchParams.set('SAMLRequest', encoded);
    u.searchParams.set('RelayState', `idp:${idpId}`);
    return { url: u.toString(), requestHash: createHash('sha256').update(id).digest('hex') };
  }

  /**
   * POST /auth/saml/acs: the IdP's Response. Every failure is the same 401 as local sign-in (unknown IdP, bad
   * signature, expired assertion, no account): nothing about the failure tells an attacker which check failed.
   * A verified assertion signs the user in with a normal session (method 'saml').
   */
  async acs(form: Record<string, unknown>, ip: string | null, userAgent: string | undefined, requestId: string, requestCookie?: string): Promise<{ token: string; body: SessionBody }> {
    const ctx = { ip, userAgent: userAgent ? userAgent.slice(0, UA_MAX) : null, requestId: requestId || null, sessionId: null as string | null, authMethod: 'saml' as const, via: 'manual' as const };
    const ipKey = `saml:ip:${ip ?? 'unknown'}`;
    const wait = await this.limiter.hit(ipKey, 30, 60_000);
    if (wait) {
      await this.syslog.write('warn', 'saml_sign_in_rate_limited', { ip }, undefined, requestId);
      throw problems.rateLimited(wait);
    }
    const fail = async (reason: string, identifier?: string): Promise<never> => {
      await this.syslog.write('warn', 'saml_sign_in_failed', { identifier_hmac: identifier ? this.hmac.mask(identifier) : undefined, reason, ip }, undefined, requestId);
      await this.securityLog.write({ event: 'sign_in_failed', outcome: 'failure', identifier, ctx, detail: { reason, method: 'saml' } });
      throw this.invalid();
    };
    try {
      const raw = form['SAMLResponse'];
      if (typeof raw !== 'string' || raw.length < 10 || raw.length > 512_000) return await fail('missing_response');
      let xml: string;
      try {
        xml = Buffer.from(raw, 'base64').toString('utf8');
      } catch {
        await fail('bad_response');
      }
      const relay = typeof form['RelayState'] === 'string' ? form['RelayState'] : '';
      const relayId = relay.startsWith('idp:') ? relay.slice(4) : '';
      const sp = await this.sp('saml_callback');
      if (!sp.enabled || !sp.entity_id || !sp.acs_url) await fail('disabled');
      // The Issuer names the IdP; the RelayState only hints at it. A mismatch between the two is a failure.
      let issuer = '';
      try {
        issuer = responseIssuer(xml!);
      } catch {
        await fail('bad_response');
      }
      if (!issuer) await fail('bad_issuer');
      const idpRows = await inSsoDoor(this.db, 'saml_callback', (tx) => tx.$queryRaw<{ j: IdpRow | null }[]>(Prisma.sql`SELECT saml_idp_for_issuer(${issuer}::text) AS j`));
      const idp = idpRows[0]?.j;
      if (!idp || !idp.enabled) return await fail('unknown_idp', issuer);
      if (relayId && relayId !== idp.id) await fail('relay_mismatch', issuer);
      let assertion;
      try {
        assertion = verifySamlResponse({
          xml: xml!,
          expectedIssuer: idp.entity_id,
          expectedAudience: sp.entity_id,
          acsUrl: sp.acs_url,
          certificatePem: idp.certificate,
        });
      } catch (e) {
        if (e instanceof SamlError) await fail(`saml_${e.code}`, issuer);
        throw e;
      }
      // The Response must answer a request this service issued for this IdP.
      if (!this.requestIdValid(assertion!.inResponseTo, idp.id)) await fail('bad_in_response_to', issuer);
      // Browser-bound request: the login redirect set an HttpOnly cookie holding the request ID hash; a Response
      // posted into a different browser (login CSRF) has no matching cookie and is refused before the replay key
      // is consumed or any account is linked.
      const wantHash = createHash('sha256').update(assertion!.inResponseTo).digest('hex');
      const cookieOk = !!requestCookie && requestCookie.length === wantHash.length
        && timingSafeEqual(Buffer.from(requestCookie), Buffer.from(wantHash));
      if (!cookieOk) await fail('bad_request_cookie', issuer);
      // The email: the configured attribute first, then the standard claim URI, then the NameID when it is an email.
      const attrs = assertion!.attributes;
      const email = attrs[idp.email_attribute] ?? attrs[EMAIL_CLAIM] ?? (assertion!.nameIdFormat.includes('emailAddress') ? assertion!.nameId : '');
      const first = attrs[idp.first_name_attribute] ?? attrs[GIVEN_CLAIM] ?? '';
      const last = attrs[idp.last_name_attribute] ?? attrs[SURNAME_CLAIM] ?? '';
      const display = [first, last].map((x) => x.trim()).filter(Boolean).join(' ') || undefined;
      // One transaction under the signed saml_callback context: the replay mark, the link and the session commit together, so a refused
      // session leaves no used assertion and no spent one-time link approval behind (9336). A captured assertion cannot be replayed inside
      // its validity window: the key is the assertion id, per IdP (a new Response wrapper does not make it new).
      let outcome: { replay: true } | { replay: false; userId: string; created: { token: string; csrf: string; id: string } } | null = null;
      try {
        outcome = await inSsoDoor(this.db, 'saml_callback', async (tx) => {
          const seen = await tx.$queryRaw<{ seen: boolean }[]>(Prisma.sql`
            SELECT saml_assertion_seen(${idp.id}::uuid, ${assertion!.assertionId}::text, ${assertion!.notOnOrAfter.toISOString()}::timestamptz, ${assertion!.nameId}::text) AS seen`);
          if (seen[0]?.seen) return { replay: true as const };
          const linked = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
            SELECT saml_link_user(${idp.id}::uuid, ${assertion!.nameId}::text, ${email}::text, ${display ?? null}::text, ${idp.jit_provision}::boolean) AS id`);
          const uid = linked[0]!.id;
          await applyContext(tx, { ...ctx, userId: uid });
          const made = await this.db.runIn(tx, () => this.sessions.create(uid, 'saml', ip, userAgent));
          return { replay: false as const, userId: uid, created: made };
        });
      } catch {
        // Covers: no account, an existing account not allowed to link (domain not allowed or no admin allow), a System Admin, a domain the IdP does not allow, a paused sign-in. Same 401, audited in the security log.
        await fail('no_account_or_link_refused', email || issuer);
      }
      if (!outcome || outcome.replay) await fail('replay', issuer);
      const userId = (outcome as { userId: string }).userId;
      const created = (outcome as { created: { token: string; csrf: string; id: string } }).created;
      await this.syslog.write('info', 'saml_sign_in_ok', { identifier_hmac: this.hmac.mask(email), ip }, userId, requestId);
      await this.securityLog.write({ event: 'sign_in_succeeded', outcome: 'success', userId, identifier: email, ctx: { ...ctx, sessionId: created.id }, detail: { method: 'saml' } });
      const found = await this.sessions.load(created.token);
      if (!found) throw new ProblemException(500, 'internal_error', {});
      const state = await this.states.get(found.user.id, found.user.email, found.user.status);
      const authCtx = { session: found.session, user: found.user, state, ip, live: false };
      return { token: created.token, body: await this.auth.sessionBody(authCtx) };
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      return await fail('error');
    }
  }
}
