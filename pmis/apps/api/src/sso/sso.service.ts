import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { StepUpService } from '../auth/step-up.service';
import { SessionService, sha256Hex } from '../auth/session.service';
import { decryptSecret, encryptSecret, parseEncKey } from '../auth/totp';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { mapDbError } from '../common/db-errors';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbService } from '../db/db.service';
import { applyContext, jobContext, UA_MAX } from '../logs/context';
import { checkDiscovery, fetchDiscovery, newNonce, newPkce, newState, verifyIdToken } from './oidc';
import type { OidcDiscovery } from './oidc';
import { ldapAuthenticate, ldapBindTest } from './ldap';
import { loginLimits } from '../ops/ops-limits';

type Json = Record<string, unknown>;

const SSO_PUBLIC_LIMIT = 120;
export const SSO_STATE_COOKIE = 'sham_sso_state';
/** One integration engine: SSO registers in the connector registry (#3862, kind sso, identity-owned);
 *  SCIM provisioning stays the ext-integrations kind scim (ext_enabled/ext_require_enabled), and this
 *  carrier only adds the group side over the same doors — no second SCIM config or token store. */
export const SSO_CONNECTOR_REGISTRATION = { kind: 'sso', category: 'identity', owner_engine: 'identity', capabilities: ['oidc', 'saml', 'ldap'] } as const;

const reason = z.string().trim().min(3).max(1000);
const tenantId = z.string().trim().max(253);
const clientId = z.string().trim().max(200);
const httpsUrl = z.string().trim().max(500);
const nameidFormat = z.enum([
  'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
  'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified',
]);
const domain = z.string().trim().max(253);

const putBody = z.object({
  enabled: z.boolean(),
  tenant_id: tenantId,
  oidc_enabled: z.boolean(),
  saml_enabled: z.boolean(),
  jit_provision: z.boolean(),
  allowed_domains: z.array(domain).max(20),
  oidc_client_id: clientId,
  oidc_scopes: z.string().trim().min(1).max(200),
  client_secret: z.string().min(16).max(500).optional(),
  clear_client_secret: z.boolean().optional(),
  saml_entity_id: httpsUrl,
  saml_idp_sso_url: httpsUrl,
  saml_idp_entity_id: z.string().trim().max(500),
  saml_nameid_format: nameidFormat,
  saml_idp_cert: z.string().min(100).max(8000).optional(),
  clear_saml_cert: z.boolean().optional(),
  // LDAP (off by default; optional here so older clients keep saving, the stored values are kept when absent)
  ldap_enabled: z.boolean().optional(),
  ldap_url: z.string().trim().max(500).optional(),
  ldap_start_tls: z.boolean().optional(),
  ldap_bind_dn: z.string().trim().max(500).optional(),
  ldap_bind_password: z.string().min(1).max(500).optional(),
  clear_ldap_bind_password: z.boolean().optional(),
  ldap_base_dn: z.string().trim().max(500).optional(),
  ldap_user_filter: z.string().trim().max(500).optional(),
  ldap_username_attribute: z.string().trim().max(100).optional(),
  ldap_email_attribute: z.string().trim().max(100).optional(),
  ldap_display_name_attribute: z.string().trim().max(100).optional(),
  ldap_group_base_dn: z.string().trim().max(500).optional(),
  ldap_group_filter: z.string().trim().max(500).optional(),
  ldap_timeout_ms: z.number().int().min(500).max(30000).optional(),
  ldap_tls_reject_unauthorized: z.boolean().optional(),
  ldap_bind_mode: z.enum(['search', 'direct']).optional(),
  ldap_direct_bind_dn: z.string().trim().max(500).optional(),
  ldap_group_sync_enabled: z.boolean().optional(),
  ldap_group_name_attribute: z.string().trim().max(100).optional(),
  reason,
}).strict();

const testBody = z.object({ provider: z.enum(['oidc', 'saml', 'scim', 'ldap']) }).strict();
const ldapLoginBody = z.object({
  username: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(512),
}).strict();

export interface SsoStored {
  enabled: boolean;
  tenant_id: string;
  issuer_template: string;
  oidc_enabled: boolean;
  saml_enabled: boolean;
  jit_provision: boolean;
  allowed_domains: string[];
  oidc_client_id: string;
  oidc_client_secret_enc: string | null;
  oidc_scopes: string;
  saml_entity_id: string;
  saml_idp_sso_url: string;
  saml_idp_entity_id: string;
  saml_idp_cert_enc: string | null;
  saml_nameid_format: string;
  ldap_enabled: boolean;
  ldap_url: string;
  ldap_start_tls: boolean;
  ldap_bind_dn: string;
  ldap_bind_password_enc: string | null;
  ldap_base_dn: string;
  ldap_user_filter: string;
  ldap_username_attribute: string;
  ldap_email_attribute: string;
  ldap_display_name_attribute: string;
  ldap_group_base_dn: string;
  ldap_group_filter: string;
  ldap_timeout_ms: number;
  ldap_tls_reject_unauthorized: boolean;
  ldap_bind_mode: string;
  ldap_direct_bind_dn: string;
  ldap_group_sync_enabled: boolean;
  ldap_group_name_attribute: string;
}

export interface SsoSettingsDto extends Record<string, unknown> {
  redirect_uris: Record<string, string> | null;
}

const SSO_ERRORS = ['invalid_state', 'access_denied', 'provider_error', 'token_failed', 'not_linked', 'domain_refused', 'account_disabled', 'sign_in_paused', 'already_linked', 'sso_off'] as const;

/**
 * SSO / SCIM for Microsoft 365 / Entra ID (migration 9632, audit gap #8): the settings doors (Settings > Security >
 * SSO, off by default), the OIDC carrier (PKCE, tenant-specific issuer, verified email, allowed domains, JIT
 * provisioning off by default, local sign-in stays the fallback), the SAML settings surface with its SP metadata
 * (sign-in NOT available yet: no SAML response validation exists, so the door refuses saml_enabled=true and the ACS
 * answers 403), and the test-connection checks. Secrets are stored only as the AES-256-GCM envelopes made with the
 * TOTP key, and no read returns them.
 */
@Injectable()
export class SsoService {
  constructor(
    private readonly db: DbService,
    private readonly access: AccessService,
    private readonly stepUp: StepUpService,
    private readonly limiter: RateLimiter,
    private readonly sessions: SessionService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private encKey(): Buffer {
    const k = parseEncKey(this.config.totpEncKey);
    if (!k) throw new ProblemException(500, 'internal_error', { detail: 'The SSO secret key is not configured.' });
    return k;
  }

  private secret(enc: string | null | undefined, label: string): string | null {
    if (!enc) return null;
    try {
      return decryptSecret(this.encKey(), label, enc).toString('utf8');
    } catch {
      throw new ProblemException(500, 'internal_error', { detail: 'The stored SSO secret cannot be read.' });
    }
  }

  /**
   * A public door the database opens only for its signed job (door rule: no person on these endpoints, so the signed
   * job name is the proof). Mirrors the ext doors of migration 4296.
   */
  private async doorJob(sql: Prisma.Sql, job: string): Promise<Json> {
    if (this.db.inRequestTx) {
      throw new ProblemException(500, 'internal_error', { detail: 'A public SSO door was called inside a request transaction.' });
    }
    try {
      return await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, jobContext(job));
        const rows = await tx.$queryRaw<{ r: Json | null }[]>(sql);
        return rows[0]?.r ?? {};
      });
    } catch (e) {
      if (e instanceof ProblemException) throw e;
      const p = mapDbError(e);
      if (!p) throw e;
      throw p;
    }
  }

  /** The stored configuration with its encrypted secrets (server only): a signed job, or a System Admin in person. */
  private async settingsForJob(job: 'sso_login' | 'sso_callback' | 'sso_verify'): Promise<SsoStored> {
    return (await this.doorJob(Prisma.sql`SELECT sso_settings_for() AS r`, job)) as SsoStored;
  }

  private async settingsForActor(): Promise<SsoStored> {
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT sso_settings_for() AS r`);
    return (rows[0]?.r ?? {}) as SsoStored;
  }

  private redirectUris(): Record<string, string> | null {
    const base = this.config.appBaseUrl?.replace(/\/$/, '');
    if (!base) return null;
    return {
      oidc_callback: `${base}/api/v1/auth/sso/oidc/callback`,
      saml_acs: `${base}/api/v1/auth/sso/saml/acs`,
      saml_metadata: `${base}/api/v1/auth/sso/saml/metadata`,
      scim_users: `${base}/api/v1/scim/v2/Users`,
      scim_groups: `${base}/api/v1/scim/v2/Groups`,
    };
  }

  private appBaseUrl(): string {
    const base = this.config.appBaseUrl?.replace(/\/$/, '');
    if (!base) throw new ProblemException(500, 'internal_error', { detail: 'The public app URL is not configured.' });
    return base;
  }

  // ---- Settings (System Admin) ----
  /** GET /settings/sso: every signed-in user reads it; can_edit says who may change it. */
  async get(): Promise<SsoSettingsDto> {
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT sso_settings_state() AS r`);
    return { ...(rows[0]?.r ?? {}), redirect_uris: this.redirectUris() };
  }

  /** PUT /settings/sso: System Admin (or a settings-edit delegate for all regions), a reason, a step-up, If-Match. */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SsoSettingsDto> {
    const b = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, client_secret, saml_idp_cert, clear_client_secret, clear_saml_cert, ldap_bind_password, clear_ldap_bind_password, ...rest } = b;
    const body: Json = { ...rest };
    if (client_secret !== undefined) body.oidc_client_secret_enc = encryptSecret(this.encKey(), 'sso:oidc', Buffer.from(client_secret, 'utf8'));
    if (saml_idp_cert !== undefined) body.saml_idp_cert_enc = encryptSecret(this.encKey(), 'sso:saml', Buffer.from(saml_idp_cert, 'utf8'));
    if (clear_client_secret !== undefined) body.clear_client_secret = clear_client_secret;
    if (clear_saml_cert !== undefined) body.clear_saml_cert = clear_saml_cert;
    if (ldap_bind_password !== undefined) body.ldap_bind_password_enc = encryptSecret(this.encKey(), 'sso:ldap', Buffer.from(ldap_bind_password, 'utf8'));
    if (clear_ldap_bind_password !== undefined) body.clear_ldap_bind_password = clear_ldap_bind_password;
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT admin_set_sso_settings(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
    return { ...(rows[0]?.r ?? {}), redirect_uris: this.redirectUris() };
  }

  /** GET /settings/sso/public (no session): only which carriers are on and where the OIDC login starts. */
  async publicConfig(ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`sso:public:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_verify');
    const on = cfg.enabled === true;
    return {
      oidc_enabled: on && cfg.oidc_enabled === true,
      saml_enabled: on && cfg.saml_enabled === true,
      ldap_enabled: on && cfg.ldap_enabled === true,
      saml_available: false,
      oidc_login_url: on && cfg.oidc_enabled === true ? '/api/v1/auth/sso/oidc/login' : null,
      ldap_login_url: on && cfg.ldap_enabled === true ? '/api/v1/auth/sso/ldap/login' : null,
    };
  }

  /** POST /settings/sso/test-connection: a System Admin checks one carrier without changing anything. */
  async testConnection(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(testBody, raw);
    if (b.provider === 'oidc') {
      const cfg = await this.settingsForActor();
      if (!cfg.enabled || !cfg.oidc_enabled) {
        return { provider: 'oidc', ok: false, detail: 'OIDC is off. Turn on single sign-on and OIDC in Settings first.' };
      }
      if (!cfg.tenant_id || !cfg.oidc_client_id || !cfg.oidc_client_secret_enc) {
        return { provider: 'oidc', ok: false, detail: 'OIDC is not fully configured: a tenant id, a client id and a client secret are all needed.' };
      }
      try {
        const d = await checkDiscovery(cfg.tenant_id);
        return d.jwksOk
          ? { provider: 'oidc', ok: true, issuer: d.issuer, jwks_reachable: true, detail: 'Microsoft Entra ID answered and its signing keys load.' }
          : { provider: 'oidc', ok: false, issuer: d.issuer, jwks_reachable: false, detail: 'Microsoft Entra ID answered, but its signing keys do not load.' };
      } catch (e) {
        return { provider: 'oidc', ok: false, detail: e instanceof Error ? e.message : 'Microsoft Entra ID cannot be reached.' };
      }
    }
    if (b.provider === 'saml') {
      const cfg = await this.settingsForActor();
      const complete = !!(cfg.saml_idp_sso_url && cfg.saml_idp_entity_id && cfg.saml_idp_cert_enc);
      return {
        provider: 'saml', ok: complete, metadata_url: this.redirectUris()?.saml_metadata ?? null,
        detail: 'SAML sign-in is not available yet (migration 9632 boundary): the settings and the metadata are ready for the Entra app registration, but turning SAML on needs a SAML response-validation library first.'
          + (complete ? ' The IdP settings are complete.' : ' Fill in the IdP SSO URL, entity id and certificate first.'),
      };
    }
    if (b.provider === 'ldap') {
      const cfg = await this.settingsForActor();
      if (!cfg.enabled || !cfg.ldap_enabled) {
        return { provider: 'ldap', ok: false, detail: 'LDAP is off. Turn on single sign-on and LDAP in Settings first.' };
      }
      const direct = cfg.ldap_bind_mode === 'direct';
      if (!cfg.ldap_url || (direct
        ? !(cfg.ldap_direct_bind_dn || '').includes('{username}')
        : !cfg.ldap_base_dn || !(cfg.ldap_user_filter || '').includes('{username}'))) {
        return { provider: 'ldap', ok: false, detail: direct
          ? 'LDAP is not fully configured: a server address and a direct-bind DN template with {username} are both needed.'
          : 'LDAP is not fully configured: a server address, a base DN and a user filter with {username} are all needed.' };
      }
      const password = cfg.ldap_bind_dn ? this.secret(cfg.ldap_bind_password_enc, 'sso:ldap') : null;
      if (cfg.ldap_bind_dn && !password) {
        return { provider: 'ldap', ok: false, detail: 'LDAP has a bind DN but no stored bind password. Enter the service account password first.' };
      }
      const r = await ldapBindTest({
        url: cfg.ldap_url, start_tls: cfg.ldap_start_tls !== false, bind_dn: cfg.ldap_bind_dn || '',
        bind_password: password, timeout_ms: cfg.ldap_timeout_ms || 5000,
        tls_reject_unauthorized: cfg.ldap_tls_reject_unauthorized !== false,
      });
      return { provider: 'ldap', ...r };
    }
    const st = await this.get();
    const scim = (st.scim ?? {}) as { enabled?: boolean; has_token?: boolean };
    return {
      provider: 'scim', ok: scim.enabled === true && scim.has_token === true, endpoint: '/api/v1/scim/v2',
      detail: scim.enabled === true
        ? (scim.has_token === true ? 'SCIM is on and a bearer token is stored.' : 'SCIM is on, but no bearer token is stored. Set it in Settings > Integrations.')
        : 'SCIM is off. Turn it on in Settings > Integrations.',
    };
  }

  // ---- OIDC (Microsoft Entra ID) ----
  /** GET /auth/sso/oidc/login: builds the Entra authorization URL (PKCE, state + nonce in a 10-minute server row). */
  async oidcLogin(ip: string | null, redirectAfter: string): Promise<{ url: string; state: string }> {
    const wait = await this.limiter.hit(`sso:oidc:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_login');
    if (!cfg.enabled || !cfg.oidc_enabled) {
      throw problems.forbidden('action_forbidden', 'Single sign-on is off. A System Admin turns it on in Settings first.');
    }
    if (!cfg.tenant_id || !cfg.oidc_client_id || !cfg.oidc_client_secret_enc) {
      throw new ProblemException(500, 'internal_error', { detail: 'Single sign-on is not configured.' });
    }
    let discovery: OidcDiscovery;
    try {
      discovery = await fetchDiscovery(cfg.tenant_id);
    } catch {
      throw new ProblemException(502, 'internal_error', { detail: 'Microsoft Entra ID cannot be reached. Try again later.' });
    }
    const { verifier, challenge } = newPkce();
    const state = newState();
    const nonce = newNonce();
    await this.doorJob(
      Prisma.sql`SELECT sso_state_create(${sha256Hex(state)}::text, ${'oidc'}::text, ${nonce}::text, ${verifier}::text, ${redirectAfter}::text)`,
      'sso_login',
    );
    const params = new URLSearchParams({
      client_id: cfg.oidc_client_id, response_type: 'code',
      redirect_uri: `${this.appBaseUrl()}/api/v1/auth/sso/oidc/callback`,
      scope: cfg.oidc_scopes || 'openid profile email', state, nonce,
      code_challenge: challenge, code_challenge_method: 'S256',
    });
    return { url: `${discovery.authorization_endpoint}?${params.toString()}`, state };
  }

  /**
   * GET /auth/sso/oidc/callback: the Entra answer. Failures redirect to the sign-in page with sso_error (a JSON error
   * would strand the user mid-flow); only rate limiting throws. A verified email links a first sign-in to the account
   * with that email; an unknown address is created only when just-in-time provisioning is on, always pending.
   */
  async oidcCallback(ip: string | null, userAgent: string | undefined, requestId: string,
    query: { code?: unknown; state?: unknown; error?: unknown }, stateCookie: string | undefined,
  ): Promise<{ token: string | null; redirect: string }> {
    const wait = await this.limiter.hit(`sso:oidc:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const fail = (code: (typeof SSO_ERRORS)[number]): { token: null; redirect: string } => ({ token: null, redirect: `/login?sso_error=${code}` });
    if (typeof query.error === 'string' && query.error) {
      return fail(query.error === 'access_denied' ? 'access_denied' : 'provider_error');
    }
    const code = query.code;
    const state = query.state;
    if (typeof code !== 'string' || !code || typeof state !== 'string' || !state || !stateCookie || state !== stateCookie) {
      return fail('invalid_state');
    }
    const consumed = (await this.doorJob(Prisma.sql`SELECT sso_state_consume(${sha256Hex(state)}::text) AS r`, 'sso_callback')) as Json;
    if (typeof consumed.nonce !== 'string' || typeof consumed.code_verifier !== 'string' || typeof consumed.redirect_after !== 'string') {
      return fail('invalid_state');
    }
    const nonce = consumed.nonce;
    const codeVerifier = consumed.code_verifier;
    const redirectAfter = consumed.redirect_after;
    const cfg = await this.settingsForJob('sso_callback');
    if (!cfg.enabled || !cfg.oidc_enabled) return fail('sso_off');
    const clientSecret = this.secret(cfg.oidc_client_secret_enc, 'sso:oidc');
    if (!cfg.tenant_id || !cfg.oidc_client_id || !clientSecret) return fail('token_failed');
    let discovery: OidcDiscovery;
    try {
      discovery = await fetchDiscovery(cfg.tenant_id);
    } catch {
      return fail('token_failed');
    }
    let tokenJson: Json;
    try {
      const res = await fetch(discovery.token_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code', code, redirect_uri: `${this.appBaseUrl()}/api/v1/auth/sso/oidc/callback`,
          client_id: cfg.oidc_client_id, client_secret: clientSecret, code_verifier: codeVerifier,
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      });
      if (!res.ok) return fail('token_failed');
      tokenJson = (await res.json().catch(() => null)) as Json | null;
      if (!tokenJson || typeof tokenJson !== 'object') return fail('token_failed');
    } catch {
      return fail('token_failed');
    }
    if (typeof tokenJson.id_token !== 'string') return fail('token_failed');
    let verified: Awaited<ReturnType<typeof verifyIdToken>>;
    try {
      verified = await verifyIdToken(tokenJson.id_token, {
        issuer: discovery.issuer, clientId: cfg.oidc_client_id, tenantId: cfg.tenant_id, nonce, jwksUri: discovery.jwks_uri,
      });
    } catch {
      return fail('token_failed');
    }
    const domains = (cfg.allowed_domains ?? []) as string[];
    if (domains.length > 0) {
      const domain = verified.email.split('@')[1] ?? '';
      if (!domains.includes(domain)) return fail('domain_refused');
    }
    let linked: Json;
    try {
      linked = await this.doorJob(
        Prisma.sql`SELECT sso_identity_provision(${'oidc'}::text, ${verified.sub}::text, ${verified.email}::text, ${verified.name}::text, ${cfg.jit_provision === true}::boolean) AS r`,
        'sso_callback',
      );
    } catch (e) {
      if (e instanceof ProblemException && e.code === 'conflict') return fail('already_linked');
      return fail('token_failed');
    }
    if (typeof linked.user_id !== 'string' || typeof linked.status !== 'string') return fail('not_linked');
    const userId = linked.user_id;
    if (linked.status === 'disabled') return fail('account_disabled');
    const ctx = {
      ip, userAgent: userAgent ? userAgent.slice(0, UA_MAX) : null, requestId: requestId ?? null,
      sessionId: null, authMethod: 'oidc' as const, via: 'manual' as const,
    };
    try {
      const created = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, { ...ctx, userId });
        await tx.$executeRaw`SELECT auth_sso_result(${userId}::uuid, ${'oidc'}::text, ${verified.sub}::text)`;
        return this.db.runIn(tx, async () => {
          const blocked = await tx.$queryRaw<{ b: boolean }[]>`SELECT signin_block_refused() AS b`;
          if (blocked[0]?.b === true) {
            throw problems.forbidden('sign_in_paused', 'Sign-ins are paused for maintenance. A System Admin can still sign in.');
          }
          return this.sessions.createSso(userId, ip, userAgent);
        });
      });
      return { token: created.token, redirect: redirectAfter };
    } catch (e) {
      if (e instanceof ProblemException && e.code === 'sign_in_paused') return fail('sign_in_paused');
      if (e instanceof ProblemException) return fail('token_failed');
      throw e;
    }
  }

  // ---- LDAP sign-in ----
  /**
   * POST /auth/sso/ldap/login: verifies the password against the directory (search + bind, or direct bind,
   * per the stored settings), then links or provisions the local account exactly like the OIDC callback
   * (first sign-in links by the directory email; an unknown address is created only when JIT is on, always
   * pending_assignment) and issues the same proof-checked SSO session. Off or incompletely configured is a
   * plain 403 refusal before any network call; a wrong password, an unknown user and an unlinked account
   * all answer the same 401. Rate limiting is the local sign-in one (progressive per address, capped per
   * identifier), so repeated LDAP failures slow down exactly like repeated local failures; the directory
   * keeps its own account lockout for the password itself.
   */
  async ldapLogin(ip: string | null, userAgent: string | undefined, requestId: string,
    raw: unknown): Promise<{ token: string; body: Record<string, unknown> }> {
    const b = parse(ldapLoginBody, raw);
    const username = b.username;
    const ipKey = `ldap:ip:${ip ?? 'unknown'}`;
    const release = this.limiter.progressiveBegin(ipKey);
    const limits = loginLimits();
    let ipWait = 0;
    let idWait = 0;
    try {
      ipWait = await this.limiter.progressiveWait(ipKey, limits.perIp, limits.windowMs, limits.baseSeconds, limits.maxSeconds, 1);
      idWait = ipWait ? 0 : await this.limiter.hit(`ldap:id:${sha256Hex(username.toLowerCase())}`, limits.perIdentifier);
    } catch (e) {
      release();
      throw e;
    }
    if (ipWait || idWait) {
      release();
      throw problems.rateLimited(Math.max(ipWait, idWait));
    }
    const failed = async (): Promise<void> => {
      try {
        await this.limiter.progressiveFail(ipKey, limits.windowMs);
      } finally {
        release();
      }
    };
    const auditFailure = async (reason: string): Promise<void> => {
      // Best effort: a failed audit write never changes the sign-in answer.
      await this.doorJob(
        Prisma.sql`SELECT sso_signin_audit(NULL::uuid, ${'ldap'}::text, ${sha256Hex(username.toLowerCase())}::text, ${'failure'}::text, ${reason}::text)`,
        'sso_callback',
      ).catch(() => undefined);
    };
    try {
      const cfg = await this.settingsForJob('sso_callback');
      if (!cfg.enabled || !cfg.ldap_enabled) {
        throw problems.forbidden('action_forbidden', 'LDAP sign-in is off. A System Admin turns it on in Settings first.');
      }
      const direct = cfg.ldap_bind_mode === 'direct';
      const complete = !!cfg.ldap_url && (direct
        ? (cfg.ldap_direct_bind_dn || '').includes('{username}')
        : !!cfg.ldap_base_dn && (cfg.ldap_user_filter || '').includes('{username}'))
        && (direct || !cfg.ldap_bind_dn || !!cfg.ldap_bind_password_enc);
      if (!complete) {
        throw problems.forbidden('action_forbidden', 'LDAP sign-in is not fully configured. A System Admin completes it in Settings first.');
      }
      const servicePassword = cfg.ldap_bind_dn ? this.secret(cfg.ldap_bind_password_enc, 'sso:ldap') : null;
      const result = await ldapAuthenticate({
        url: cfg.ldap_url, start_tls: cfg.ldap_start_tls !== false, bind_dn: cfg.ldap_bind_dn || '',
        bind_password: servicePassword, timeout_ms: cfg.ldap_timeout_ms || 5000,
        tls_reject_unauthorized: cfg.ldap_tls_reject_unauthorized !== false,
        bind_mode: direct ? 'direct' : 'search', direct_bind_dn: cfg.ldap_direct_bind_dn || '',
        base_dn: cfg.ldap_base_dn || '', user_filter: cfg.ldap_user_filter || '',
        username_attribute: cfg.ldap_username_attribute || 'sAMAccountName',
        email_attribute: cfg.ldap_email_attribute || 'mail',
        display_name_attribute: cfg.ldap_display_name_attribute || 'displayName',
        group_sync_enabled: cfg.ldap_group_sync_enabled === true,
        group_base_dn: cfg.ldap_group_base_dn || '', group_filter: cfg.ldap_group_filter || '',
        group_name_attribute: cfg.ldap_group_name_attribute || 'cn',
      }, username, b.password);
      if (!result.ok) {
        await failed();
        await auditFailure(result.reason);
        if (result.reason === 'invalid') throw problems.invalidCredentials();
        throw new ProblemException(502, 'internal_error', { detail: 'The LDAP directory cannot be reached. Try again later.' });
      }
      const attr = (name: string): string => (result.attributes[name.toLowerCase()]?.[0] ?? '').trim();
      const externalId = (attr(cfg.ldap_username_attribute || 'sAMAccountName') || username).toLowerCase();
      const email = (attr(cfg.ldap_email_attribute || 'mail') || (username.includes('@') ? username : '')).toLowerCase();
      const displayName = attr(cfg.ldap_display_name_attribute || 'displayName') || username;
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        await failed();
        await auditFailure('no_email');
        throw problems.invalidCredentials();
      }
      const domains = (cfg.allowed_domains ?? []) as string[];
      if (domains.length > 0 && !domains.includes(email.split('@')[1] ?? '')) {
        await failed();
        await auditFailure('domain_refused');
        throw problems.invalidCredentials();
      }
      let linked: Json;
      try {
        linked = await this.doorJob(
          Prisma.sql`SELECT sso_identity_provision(${'ldap'}::text, ${externalId}::text, ${email}::text, ${displayName}::text, ${cfg.jit_provision === true}::boolean) AS r`,
          'sso_callback',
        );
      } catch (e) {
        await failed();
        await auditFailure(e instanceof ProblemException && e.code === 'conflict' ? 'already_linked' : 'provision_failed');
        throw problems.invalidCredentials();
      }
      if (typeof linked.user_id !== 'string' || typeof linked.status !== 'string'
        || (linked.status !== 'active' && linked.status !== 'pending_assignment')) {
        await failed();
        await auditFailure(typeof linked.status === 'string' ? 'account_disabled' : 'not_linked');
        throw problems.invalidCredentials();
      }
      const userId = linked.user_id;
      if (cfg.ldap_group_sync_enabled === true) {
        // Fail closed: a session with stale group memberships is worse than a refused sign-in.
        try {
          await this.doorJob(
            Prisma.sql`SELECT sso_ldap_groups_sync(${userId}::uuid, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(result.groups)}::jsonb))) AS r`,
            'sso_callback',
          );
        } catch {
          await auditFailure('group_sync_failed');
          throw new ProblemException(502, 'internal_error', { detail: 'LDAP group mapping failed. Try again later.' });
        }
      }
      const ctx = {
        ip, userAgent: userAgent ? userAgent.slice(0, UA_MAX) : null, requestId: requestId ?? null,
        sessionId: null, authMethod: 'oidc' as const, via: 'manual' as const,
      };
      try {
        const created = await this.db.client.$transaction(async (tx) => {
          await applyContext(tx, { ...ctx, userId });
          await tx.$executeRaw`SELECT auth_sso_result(${userId}::uuid, ${'ldap'}::text, ${externalId}::text)`;
          return this.db.runIn(tx, async () => {
            const blocked = await tx.$queryRaw<{ b: boolean }[]>`SELECT signin_block_refused() AS b`;
            if (blocked[0]?.b === true) {
              throw problems.forbidden('sign_in_paused', 'Sign-ins are paused for maintenance. A System Admin can still sign in.');
            }
            const session = await this.sessions.createSso(userId, ip, userAgent);
            await tx.$executeRaw`SELECT sso_signin_audit(${userId}::uuid, ${'ldap'}::text, ${externalId}::text, ${'success'}::text, ${''}::text)`;
            return session;
          });
        });
        return {
          token: created.token,
          body: {
            authenticated: true, auth_method: 'ldap', status: linked.status,
            user: { id: userId, display_name: typeof linked.display_name === 'string' ? linked.display_name : displayName },
          },
        };
      } catch (e) {
        if (e instanceof ProblemException && e.code === 'sign_in_paused') {
          await auditFailure('sign_in_paused');
          throw e;
        }
        await auditFailure('session_failed');
        throw problems.invalidCredentials();
      }
    } finally {
      release();
    }
  }

  // ---- SAML (boundary: settings + metadata only) ----
  /** GET /auth/sso/saml/metadata: the SP metadata Entra needs for the app registration (public, no secrets in it). */
  async samlMetadata(ip: string | null): Promise<string> {
    const wait = await this.limiter.hit(`sso:saml:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_verify');
    const base = this.config.appBaseUrl?.replace(/\/$/, '') ?? '';
    const entityId = cfg.saml_entity_id || (base ? `${base}/api/v1/auth/sso/saml` : 'sham-pmis');
    const acs = base ? `${base}/api/v1/auth/sso/saml/acs` : '/api/v1/auth/sso/saml/acs';
    const esc = (v: string): string => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    return `<?xml version="1.0" encoding="UTF-8"?>\n<md:EntityDescriptor xmlns:md="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${esc(entityId)}">\n`
      + `  <md:SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol">\n`
      + `    <md:NameIDFormat>${esc(cfg.saml_nameid_format || 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress')}</md:NameIDFormat>\n`
      + `    <md:AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${esc(acs)}" index="0" isDefault="true" />\n`
      + `  </md:SPSSODescriptor>\n</md:EntityDescriptor>\n`;
  }

  /** POST /auth/sso/saml/acs: SAML sign-in is not available yet (migration 9632 boundary), so this always refuses. */
  async samlAcs(ip: string | null): Promise<void> {
    const wait = await this.limiter.hit(`sso:saml:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_verify');
    if (!cfg.enabled || !cfg.saml_enabled) {
      throw problems.forbidden('action_forbidden', 'SAML sign-in is off. A System Admin turns it on in Settings first.');
    }
    throw problems.forbidden('action_forbidden', 'SAML sign-in is not available yet (migration 9632 boundary): no SAML response validation exists. Save the SAML configuration with SAML off and register the app from the metadata.');
  }
}
