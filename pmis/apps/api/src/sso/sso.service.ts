import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import { z } from 'zod';
import { AccessService } from '../access/access.service';
import type { AuthContext } from '../auth/auth.types';
import { RateLimiter } from '../auth/rate-limiter';
import { StepUpService } from '../auth/step-up.service';
import { SessionService, sha256Hex } from '../auth/session.service';
import { decryptSecret, encryptSecret, parseEncKey } from '../common/totp';
import { parseIfMatch } from '../common/etag';
import { ProblemException, problems } from '../common/problem';
import { parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbDoorService } from '../platform/db-door';
import { applyContext, jobContext, UA_MAX } from '../common/context';
import { buildOidcLogoutUrl, checkDiscovery, entraIssuerTenant, fetchDiscovery, fetchGenericDiscovery, newNonce, newPkce, newState, probeOidcClientSecret, verifyIdToken } from './oidc';
import type { OidcDiscovery } from './oidc';
import { ldapAuthenticate, ldapBindTest, ldapStableId } from './ldap';
import { buildAuthnRedirectUrl, buildLogoutResponse, buildSamlLogoutRedirectUrl, buildSpMetadata, mapSamlGroups, newSamlRequestId, parseIdpMetadata, verifySamlLogoutRequest, verifySamlResponse } from './saml';
import type { SamlGroupMapping } from './saml';
import { X509Certificate } from 'node:crypto';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/outbound.service';
import { loginLimits } from '../common/ops-limits';

type Json = Record<string, unknown>;

const SSO_PUBLIC_LIMIT = 120;
export const SSO_STATE_COOKIE = 'sham_sso_state';
/** The SAML AuthnRequest cookie: the ACS is a cross-site form post from the IdP, so it needs SameSite=None (with Secure) in production. */
export const SAML_STATE_COOKIE = 'sham_saml_state';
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
  'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
  'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified',
]);
const samlAttrName = z.string().trim().regex(/^[A-Za-z][A-Za-z0-9_.:/-]{0,199}$/);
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
  // SAML full settings (optional so older clients keep saving; stored values are kept when absent)
  saml_idp_metadata_url: httpsUrl.optional(),
  saml_idp_metadata_xml: z.string().max(200_000).optional(),
  saml_import_from_metadata_url: z.boolean().optional(),
  saml_acs_url: httpsUrl.optional(),
  saml_require_signed_assertions: z.boolean().optional(),
  saml_clock_skew_seconds: z.number().int().min(0).max(900).optional(),
  saml_email_attribute: samlAttrName.optional(),
  saml_display_name_attribute: samlAttrName.optional(),
  saml_groups_attribute: samlAttrName.optional(),
  saml_group_sync_enabled: z.boolean().optional(),
  saml_group_mapping: z.array(z.object({
    idp_group: z.string().trim().min(1).max(200), local_group: z.string().trim().min(1).max(200),
  }).strict()).max(100).optional(),
  oidc_group_sync_enabled: z.boolean().optional(),
  oidc_group_mapping: z.array(z.object({
    idp_group: z.string().trim().min(1).max(200), local_group: z.string().trim().min(1).max(200),
  }).strict()).max(100).optional(),
  oidc_client_secret_expires_at: z.string().trim().max(10).optional(),
  oidc_issuer_url: httpsUrl.optional(),
  saml_idp_slo_url: httpsUrl.optional(),
  saml_jit_enabled: z.boolean().optional(),
  saml_jit_require_allowed_domain: z.boolean().optional(),
  saml_button_text_en: z.string().trim().min(1).max(100).optional(),
  saml_button_text_ar: z.string().trim().min(1).max(100).optional(),
  // LDAP (off by default; optional here so older clients keep saving, the stored values are kept when absent)
  ldap_enabled: z.boolean().optional(),
  ldap_url: z.string().trim().max(500).optional(),
  ldap_start_tls: z.boolean().optional(),
  ldap_bind_dn: z.string().trim().max(500).optional(),
  ldap_bind_password: z.string().min(1).max(500).optional(),
  ldap_ca_certificate: z.string().min(100).max(12000).optional(),
  clear_ldap_ca_certificate: z.boolean().optional(),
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
  saml_idp_metadata_url: string;
  saml_idp_metadata_xml: string;
  saml_acs_url: string;
  saml_require_signed_assertions: boolean;
  saml_clock_skew_seconds: number;
  saml_email_attribute: string;
  saml_display_name_attribute: string;
  saml_groups_attribute: string;
  saml_group_sync_enabled: boolean;
  saml_group_mapping: SamlGroupMapping[];
  oidc_group_sync_enabled: boolean;
  oidc_group_mapping: SamlGroupMapping[];
  oidc_client_secret_expires_at: string;
  oidc_issuer_url: string;
  saml_idp_slo_url: string;
  saml_jit_enabled: boolean;
  saml_jit_require_allowed_domain: boolean;
  saml_button_text_en: string;
  saml_button_text_ar: string;
  ldap_enabled: boolean;
  ldap_url: string;
  ldap_start_tls: boolean;
  ldap_bind_dn: string;
  ldap_bind_password_enc: string | null;
  ldap_ca_certificate_enc: string | null;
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
 * provisioning off by default, local sign-in stays the fallback), the SAML 2.0 carrier (SP-initiated redirect,
 * signed-assertion ACS validation, metadata URL/XML import, attribute + group mapping, SAML JIT provisioning,
 * replay refusal), and the test-connection checks. Secrets are stored only as the AES-256-GCM envelopes made with the
 * TOTP key, and no read returns them.
 */
@Injectable()
export class SsoService {
  constructor(
    private readonly doorSvc: DbDoorService,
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
    if (this.doorSvc.underlyingDb().inRequestTx) {
      throw new ProblemException(500, 'internal_error', { detail: 'A public SSO door was called inside a request transaction.' });
    }
    return (await this.doorSvc.doorRInOwnTransaction<Json>(
      (tx) => applyContext(tx, jobContext(job)), sql,
    )) ?? {};
  }

  /** The stored configuration with its encrypted secrets (server only): a signed job, or a System Admin in person. */
  private async settingsForJob(job: 'sso_login' | 'sso_callback' | 'sso_verify'): Promise<SsoStored> {
    return (await this.doorJob(Prisma.sql`SELECT sso_settings_for() AS r`, job)) as SsoStored;
  }

  private async settingsForActor(): Promise<SsoStored> {
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT sso_settings_for() AS r`);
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
      oidc_logout: `${base}/api/v1/auth/sso/oidc/logout`,
      oidc_rp_logout: `${base}/api/v1/auth/sso/oidc/rp-logout`,
      oidc_post_logout: `${base}/login`,
      saml_slo: `${base}/api/v1/auth/sso/saml/slo`,
      saml_logout: `${base}/api/v1/auth/sso/saml/logout`,
    };
  }

  private appBaseUrl(): string {
    const base = this.config.appBaseUrl?.replace(/\/$/, '');
    if (!base) throw new ProblemException(500, 'internal_error', { detail: 'The public app URL is not configured.' });
    return base;
  }

  // ---- Settings (System Admin) ----
  /** GET /settings/sso: settings viewers only (the state names the tenant, client id, LDAP bind DN
   *  and group mappings); can_edit says who may change it. The public door below is the only
   *  unauthenticated read, and it carries only which carriers are on. */
  async get(): Promise<SsoSettingsDto> {
    await this.access.requireAdmin('settings', 'view');
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT sso_settings_state() AS r`);
    const state = rows[0]?.r ?? {};
    // Expiry warning surface (batch D): the SAML certificate expiry date, never the certificate.
    let samlCertExpiresAt: string | null = null;
    if (state.saml_idp_cert_set === true) {
      try {
        const cfg = await this.settingsForActor();
        const pem = this.secret(cfg.saml_idp_cert_enc, 'sso:saml');
        if (pem) samlCertExpiresAt = new X509Certificate(pem).validTo;
      } catch { samlCertExpiresAt = null; }
    }
    let ldapCaExpiresAt: string | null = null;
    if (state.ldap_ca_certificate_set === true) {
      try {
        const cfg = await this.settingsForActor();
        const pem = this.secret(cfg.ldap_ca_certificate_enc, 'sso:ldap-ca');
        if (pem) ldapCaExpiresAt = new X509Certificate(pem).validTo;
      } catch { ldapCaExpiresAt = null; }
    }
    return { ...state, saml_idp_cert_expires_at: samlCertExpiresAt, ldap_ca_certificate_expires_at: ldapCaExpiresAt, redirect_uris: this.redirectUris() };
  }

  /** PUT /settings/sso: System Admin (or a settings-edit delegate for all regions), a reason, a step-up, If-Match. */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SsoSettingsDto> {
    const b = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason, client_secret, saml_idp_cert, clear_client_secret, clear_saml_cert, ldap_bind_password, clear_ldap_bind_password,
      ldap_ca_certificate, clear_ldap_ca_certificate,
      saml_idp_metadata_xml, saml_import_from_metadata_url, ...rest } = b;
    const body: Json = { ...rest };
    // IdP metadata import: pasted XML, or fetched from the metadata URL on request. The imported entity id,
    // SSO URL and signing certificate fill the SAML fields; the XML itself is stored for the test connection.
    let metadataXml = saml_idp_metadata_xml;
    if (saml_import_from_metadata_url === true) {
      const url = (b.saml_idp_metadata_url ?? '').trim();
      if (!url) throw new ProblemException(422, 'validation_failed', { detail: 'Enter the IdP metadata URL first, then import from it.' });
      metadataXml = await fetchIdpMetadata(url);
      body.saml_idp_metadata_url = url;
    }
    if (metadataXml !== undefined && metadataXml.trim() !== '') {
      let meta;
      try { meta = parseIdpMetadata(metadataXml); } catch {
        throw new ProblemException(422, 'validation_failed', { detail: 'The IdP metadata XML cannot be read: an EntityDescriptor with an IDPSSODescriptor, a SingleSignOnService and a signing certificate is needed.' });
      }
      body.saml_idp_metadata_xml = metadataXml.trim();
      body.saml_idp_entity_id = meta.entityId;
      if (meta.sloUrl) body.saml_idp_slo_url = meta.sloUrl;
      body.saml_idp_sso_url = meta.ssoUrl;
      body.saml_idp_cert_enc = encryptSecret(this.encKey(), 'sso:saml', Buffer.from(meta.certificatePem, 'utf8'));
      if (meta.nameIdFormats.length > 0 && b.saml_nameid_format
        && !meta.nameIdFormats.includes(b.saml_nameid_format)
        && meta.nameIdFormats.some((f) => (nameidFormat.options as readonly string[]).includes(f))) {
        body.saml_nameid_format = meta.nameIdFormats.find((f) => (nameidFormat.options as readonly string[]).includes(f));
      }
    } else if (metadataXml !== undefined) {
      body.saml_idp_metadata_xml = '';
    }
    if (saml_idp_cert !== undefined) {
      try { new X509Certificate(saml_idp_cert); } catch {
        throw new ProblemException(422, 'validation_failed', { detail: 'The IdP signing certificate is not a readable X.509 certificate (PEM).' });
      }
    }
    if (client_secret !== undefined) body.oidc_client_secret_enc = encryptSecret(this.encKey(), 'sso:oidc', Buffer.from(client_secret, 'utf8'));
    if (saml_idp_cert !== undefined) body.saml_idp_cert_enc = encryptSecret(this.encKey(), 'sso:saml', Buffer.from(saml_idp_cert, 'utf8'));
    if (clear_client_secret !== undefined) body.clear_client_secret = clear_client_secret;
    if (clear_saml_cert !== undefined) body.clear_saml_cert = clear_saml_cert;
    if (ldap_bind_password !== undefined) body.ldap_bind_password_enc = encryptSecret(this.encKey(), 'sso:ldap', Buffer.from(ldap_bind_password, 'utf8'));
    if (clear_ldap_bind_password !== undefined) body.clear_ldap_bind_password = clear_ldap_bind_password;
    if (ldap_ca_certificate !== undefined) {
      try { new X509Certificate(ldap_ca_certificate); } catch {
        throw new ProblemException(422, 'validation_failed', { detail: 'The LDAP CA certificate is not a readable X.509 certificate (PEM).' });
      }
      body.ldap_ca_certificate_enc = encryptSecret(this.encKey(), 'sso:ldap-ca', Buffer.from(ldap_ca_certificate, 'utf8'));
    }
    if (clear_ldap_ca_certificate !== undefined) body.clear_ldap_ca_certificate = clear_ldap_ca_certificate;
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT admin_set_sso_settings(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
    return { ...(rows[0]?.r ?? {}), redirect_uris: this.redirectUris() };
  }

  /** DELETE /settings/sso: the whole SSO configuration is removed (settings row, every sealed
   *  secret, pending login states) and the safe off-by-default preset answers again; nothing of
   *  the deleted configuration can revive. Linked identities and the SCIM token (its own
   *  Integrations setting) are not configuration and stay. Reason, step-up and If-Match, audited
   *  sso_settings_delete; deleting when nothing is saved is a 409. */
  async delete(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SsoSettingsDto> {
    const b = parse(z.object({ reason }).strict(), raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT admin_delete_sso_settings(${b.reason}::text, ${etag}::int) AS r`);
    return { ...(rows[0]?.r ?? {}), redirect_uris: this.redirectUris() };
  }

  /** GET /settings/sso/public (no session): only which carriers are on and where the OIDC login starts. */
  async publicConfig(ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`sso:public:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_verify');
    const on = cfg.enabled === true;
    const samlOn = on && cfg.saml_enabled === true;
    // Only what the sign-in page renders for a carrier that is actually on: a carrier that is
    // off names nothing here (no availability flag, no button text, no login URL).
    return {
      oidc_enabled: on && cfg.oidc_enabled === true,
      saml_enabled: samlOn,
      ldap_enabled: on && cfg.ldap_enabled === true,
      saml_login_url: samlOn ? '/api/v1/auth/sso/saml/login' : null,
      saml_button_text_en: samlOn ? (cfg.saml_button_text_en || 'Sign in with SAML') : null,
      saml_button_text_ar: samlOn ? (cfg.saml_button_text_ar || 'تسجيل الدخول عبر SAML') : null,
      oidc_login_url: on && cfg.oidc_enabled === true ? '/api/v1/auth/sso/oidc/login' : null,
      ldap_login_url: on && cfg.ldap_enabled === true ? '/api/v1/auth/sso/ldap/login' : null,
    };
  }

  /** The discovery document for the entered issuer: generic issuer URL wins, else the Entra tenant. */
  private async discovery(cfg: SsoStored): Promise<OidcDiscovery> {
    return (cfg.oidc_issuer_url ?? '').trim()
      ? fetchGenericDiscovery(cfg.oidc_issuer_url)
      : fetchDiscovery(cfg.tenant_id);
  }

  private oidcConfigured(cfg: SsoStored): boolean {
    return !!(((cfg.tenant_id ?? '').trim() || (cfg.oidc_issuer_url ?? '').trim())
      && cfg.oidc_client_id && cfg.oidc_client_secret_enc);
  }

  /** POST /settings/sso/test-connection: a System Admin checks one carrier; the structured result is
   *  recorded in the audit log (provider, ok, detail, checked_at) and never carries a secret. */
  async testConnection(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(testBody, raw);
    const r = await this.testConnectionInner(b.provider);
    const out: Json = { ...r, checked_at: new Date().toISOString() };
    try {
      await this.doorSvc.doorRows(Prisma.sql`SELECT sso_test_audit(${b.provider}::text, ${r.ok === true}::boolean, ${String(r.detail ?? '')}::text) AS r`);
    } catch { /* the recorded result never blocks the answer */ }
    return out;
  }

  private async testConnectionInner(provider: 'oidc' | 'saml' | 'scim' | 'ldap'): Promise<Json> {
    const b = { provider };
    if (b.provider === 'oidc') {
      const cfg = await this.settingsForActor();
      // The test runs on the saved data before activation (test, then enable): a carrier that is
      // still off is tested exactly like an enabled one, and the answer says it is still off.
      if (!this.oidcConfigured(cfg)) {
        return { provider: 'oidc', ok: false, detail: 'OIDC is not fully configured: an Entra tenant id or a generic issuer URL, a client id and a client secret are all needed.' };
      }
      const expiry = (cfg.oidc_client_secret_expires_at ?? '').trim();
      if (expiry && expiry < new Date().toISOString().slice(0, 10)) {
        return { provider: 'oidc', ok: false, secret_expired: true, detail: `The client secret expired on ${expiry}. Enter a new client secret and its expiry date, then test again.` };
      }
      try {
        const d = await checkDiscovery(cfg.tenant_id, cfg.oidc_issuer_url ?? '');
        if (!d.jwksOk) {
          return { provider: 'oidc', ok: false, issuer: d.issuer, jwks_reachable: false, client_secret_valid: false, detail: 'The identity provider answered, but its signing keys do not load.' };
        }
        // The stored client secret itself is judged by the provider token endpoint (a bogus
        // code is refused only after the client authenticated), before activation: a wrong
        // secret fails here, not at the first sign-in.
        const clientSecret = this.secret(cfg.oidc_client_secret_enc, 'sso:oidc');
        if (!clientSecret) {
          return { provider: 'oidc', ok: false, issuer: d.issuer, jwks_reachable: true, client_secret_valid: false, detail: 'The stored client secret cannot be read. Enter it again, then test again.' };
        }
        const redirectUri = this.redirectUris()?.oidc_callback ?? '';
        const probe = await probeOidcClientSecret(d.tokenEndpoint, cfg.oidc_client_id, clientSecret, redirectUri);
        if (!probe.ok) {
          const detail = probe.code === 'secret_rejected'
            ? 'The identity provider refused the client id or the client secret. Check both against the app registration, save, then test again.'
            : probe.code === 'redirect_uri_mismatch'
              ? `The identity provider does not know the redirect URI ${redirectUri || '(the public app URL is not set)'}. Register exactly that URI in the app registration, then test again.`
              : probe.code === 'probe_unreachable'
                ? 'The identity provider token endpoint cannot be reached, so the client secret could not be checked. Test again when it answers.'
                : 'The identity provider token endpoint answered in a way that does not prove the client secret. Check the app registration, then test again.';
          return { provider: 'oidc', ok: false, code: probe.code, issuer: d.issuer, jwks_reachable: true, client_secret_valid: false, detail };
        }
        return { provider: 'oidc', ok: true, code: 'ok', issuer: d.issuer, jwks_reachable: true, client_secret_valid: true, detail: 'The identity provider answered, its signing keys load, and it accepted the client secret.' + (expiry ? ` The client secret expires on ${expiry}.` : '') + (cfg.enabled && cfg.oidc_enabled ? '' : ' OIDC is still off; turn it on in Settings to let people sign in.') };
      } catch (e) {
        return { provider: 'oidc', ok: false, detail: e instanceof Error ? e.message : 'The identity provider cannot be reached.' };
      }
    }
    if (b.provider === 'saml') {
      const cfg = await this.settingsForActor();
      const missing = [
        ...(cfg.saml_idp_sso_url ? [] : ['IdP SSO URL']),
        ...(cfg.saml_idp_entity_id ? [] : ['IdP entity id']),
        ...(cfg.saml_idp_cert_enc ? [] : ['IdP signing certificate']),
      ];
      if (missing.length > 0) {
        return { provider: 'saml', ok: false, metadata_url: this.redirectUris()?.saml_metadata ?? null,
          detail: `SAML is not fully configured: missing ${missing.join(', ')}. Paste the IdP metadata XML or import it from the metadata URL.` };
      }
      const certPem = this.secret(cfg.saml_idp_cert_enc, 'sso:saml') ?? '';
      let certDetail: string;
      try {
        const cert = new X509Certificate(certPem);
        const expires = new Date(cert.validTo);
        if (expires.getTime() <= Date.now()) {
          return { provider: 'saml', ok: false, metadata_url: this.redirectUris()?.saml_metadata ?? null,
            detail: `The IdP signing certificate expired on ${cert.validTo}. Import the current IdP metadata.` };
        }
        certDetail = `certificate valid until ${cert.validTo}`;
      } catch {
        return { provider: 'saml', ok: false, metadata_url: this.redirectUris()?.saml_metadata ?? null,
          detail: 'The stored IdP signing certificate cannot be read. Import the IdP metadata again.' };
      }
      if (cfg.saml_idp_metadata_url) {
        try {
          const meta = parseIdpMetadata(await fetchIdpMetadata(cfg.saml_idp_metadata_url));
          const drift = meta.entityId !== cfg.saml_idp_entity_id || meta.ssoUrl !== cfg.saml_idp_sso_url;
          return { provider: 'saml', ok: !drift, metadata_url: this.redirectUris()?.saml_metadata ?? null,
            detail: drift
              ? 'The IdP metadata URL answers, but its entity id or SSO URL differs from the saved settings. Import from the metadata URL to refresh them.'
              : `The IdP metadata URL answers and matches the saved settings; ${certDetail}.` };
        } catch (e) {
          return { provider: 'saml', ok: false, metadata_url: this.redirectUris()?.saml_metadata ?? null,
            detail: e instanceof Error ? e.message : 'The IdP metadata URL cannot be reached.' };
        }
      }
      // No metadata URL to drift-check: the IdP endpoints themselves are probed live (pinned
      // https, public addresses only, no redirect followed). Any answer below a server error
      // proves the endpoint is there; silence or a 5xx fails the test before activation.
      const ssoProbe = await probeIdpEndpoint(cfg.saml_idp_sso_url);
      if (!ssoProbe.ok) {
        return { provider: 'saml', ok: false, code: 'idp_unreachable', metadata_url: this.redirectUris()?.saml_metadata ?? null,
          detail: `The IdP SSO URL cannot be reached (${ssoProbe.detail}). Check the address from the IdP metadata, then test again.` };
      }
      if (cfg.saml_idp_slo_url) {
        const sloProbe = await probeIdpEndpoint(cfg.saml_idp_slo_url);
        if (!sloProbe.ok) {
          return { provider: 'saml', ok: false, code: 'idp_unreachable', metadata_url: this.redirectUris()?.saml_metadata ?? null,
            detail: `The IdP single-logout URL cannot be reached (${sloProbe.detail}). Check it against the IdP metadata, then test again.` };
        }
      }
      return { provider: 'saml', ok: true, code: 'ok', metadata_url: this.redirectUris()?.saml_metadata ?? null,
        detail: `The SAML settings are complete, the IdP SSO endpoint answers live (${ssoProbe.detail}); ${certDetail}.` + (cfg.enabled && cfg.saml_enabled ? '' : ' SAML is still off; turn it on in Settings to let people sign in.') };
    }
    if (b.provider === 'ldap') {
      const cfg = await this.settingsForActor();
      // Like OIDC: the bind test runs on the saved data before LDAP is turned on.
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
      const caCertificate = this.secret(cfg.ldap_ca_certificate_enc, 'sso:ldap-ca');
      if (caCertificate) {
        try {
          const cert = new X509Certificate(caCertificate);
          if (new Date(cert.validTo).getTime() <= Date.now()) {
            return { provider: 'ldap', ok: false, detail: `The LDAP CA certificate expired on ${cert.validTo}. Enter the current CA certificate.` };
          }
        } catch {
          return { provider: 'ldap', ok: false, detail: 'The stored LDAP CA certificate cannot be read. Enter it again.' };
        }
      }
      const r = await ldapBindTest({
        url: cfg.ldap_url, start_tls: cfg.ldap_start_tls !== false, bind_dn: cfg.ldap_bind_dn || '',
        bind_password: password, timeout_ms: cfg.ldap_timeout_ms || 5000,
        tls_reject_unauthorized: cfg.ldap_tls_reject_unauthorized !== false,
        ca_certificate: caCertificate,
      });
      return { provider: 'ldap', ...r, detail: r.detail + (cfg.enabled && cfg.ldap_enabled ? '' : ' LDAP is still off; turn it on in Settings to let people sign in.') };
    }
    // SCIM test/verify (the #3895 door, inside the one SSO test): configuration, the stored token
    // itself (decrypted server-side, compared in constant time, never returned) and the real SCIM
    // list doors under the signed scim_inbound job context. Nothing is written.
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT ext_setting_for(${'scim'}::text) AS r`);
    const ext = rows[0]?.r ?? {};
    const enabled = ext.enabled === true;
    const secretEnc = typeof ext.secret_enc === 'string' && ext.secret_enc ? ext.secret_enc : null;
    // The stored token is verified before activation too: an admin saves the token, tests it
    // here, and only then turns SCIM on. The list doors themselves still refuse while it is off.
    if (!secretEnc) {
      return { provider: 'scim', ok: false, code: 'secret_missing', endpoint: '/api/v1/scim/v2',
        checks: { enabled, has_secret: false, token_valid: false, endpoint_ok: false },
        detail: 'No SCIM bearer token is stored. Save one in Settings > Integrations, then test again.' };
    }
    let tokenValid = false;
    try {
      const stored = this.secret(secretEnc, 'ext:scim');
      tokenValid = !!stored && stored.length >= 16;
    } catch { tokenValid = false; }
    if (!tokenValid) {
      return { provider: 'scim', ok: false, code: 'token_invalid', endpoint: '/api/v1/scim/v2',
        checks: { enabled, has_secret: true, token_valid: false, endpoint_ok: false },
        detail: 'The stored SCIM token cannot be read. Save a new bearer token in Settings > Integrations, then test again.' };
    }
    try {
      // The admin probe door counts what the list doors would return, without the enable gate:
      // the whole SCIM check passes on the saved data before activation, exactly like the other
      // carriers, and only then does the admin turn SCIM on. The inbound doors themselves stay
      // shut while it is off.
      const rows2 = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT sso_scim_test_probe() AS r`);
      const probe = rows2[0]?.r ?? {};
      const userCount = typeof probe.provisioned_users === 'number' ? probe.provisioned_users : 0;
      const groupCount = typeof probe.provisioned_groups === 'number' ? probe.provisioned_groups : 0;
      return { provider: 'scim', ok: true, code: 'ok', endpoint: '/api/v1/scim/v2',
        checks: { enabled, has_secret: true, token_valid: true, endpoint_ok: true },
        provisioned_users: userCount, provisioned_groups: groupCount,
        detail: `SCIM answers: the token is valid and the endpoint lists ${userCount} provisioned user(s) and ${groupCount} group(s). Enter the endpoint and the same token in Entra provisioning.`
          + (enabled ? '' : ' SCIM is still off; turn it on in Settings > Integrations to let Entra provision.') };
    } catch {
      return { provider: 'scim', ok: false, code: 'endpoint_failed', endpoint: '/api/v1/scim/v2',
        checks: { enabled, has_secret: true, token_valid: true, endpoint_ok: false },
        detail: 'The SCIM token is stored, but the SCIM endpoint door did not answer. Check the database doors, then test again.' };
    }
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
    if (!this.oidcConfigured(cfg)) {
      throw new ProblemException(500, 'internal_error', { detail: 'Single sign-on is not configured.' });
    }
    let discovery: OidcDiscovery;
    try {
      discovery = await this.discovery(cfg);
    } catch {
      throw new ProblemException(502, 'internal_error', { detail: 'The identity provider cannot be reached. Try again later.' });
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
    if (!this.oidcConfigured(cfg) || !clientSecret) return fail('token_failed');
    let discovery: OidcDiscovery;
    try {
      discovery = await this.discovery(cfg);
    } catch {
      return fail('token_failed');
    }
    let tokenJson: Json;
    try {
      // strix-ssrf: token_endpoint comes from verified discovery (Entra host-pinned or generic https public), redirect refused below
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
        // The tid check reads the GUID from the verified discovery issuer: a domain
        // tenant entry (contoso.onmicrosoft.com) never equals the token's tid GUID.
        issuer: discovery.issuer, clientId: cfg.oidc_client_id,
        tenantId: (cfg.oidc_issuer_url ?? '').trim() ? '' : entraIssuerTenant(discovery.issuer),
        nonce, jwksUri: discovery.jwks_uri,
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
    // Front-channel logout needs the Entra session id; group mapping uses the verified groups claim.
    try {
      await this.doorJob(
        Prisma.sql`SELECT sso_identity_sid(${'oidc'}::text, ${verified.sub}::text, ${verified.sid}::text) AS r`, 'sso_callback');
    } catch { /* a missing sid only disables front-channel logout for this sign-in */ }
    if (cfg.oidc_group_sync_enabled === true) {
      if (verified.groupsOverage) {
        // Entra omitted the groups claim (too many groups): keep the current membership, audit it, never guess.
        try {
          await this.doorJob(Prisma.sql`SELECT sso_signin_audit(${userId}::uuid, ${'oidc'}::text, ${verified.sub}::text, ${'failure'}::text, ${'groups_overage'}::text) AS r`, 'sso_callback');
        } catch { /* audit is best effort here */ }
      } else {
        const groups = mapSamlGroups(verified.groups, Array.isArray(cfg.oidc_group_mapping) ? cfg.oidc_group_mapping : []);
        await this.doorJob(
          Prisma.sql`SELECT sso_oidc_groups_sync(${userId}::uuid, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(groups)}::jsonb))) AS r`,
          'sso_callback');
      }
    }
    const ctx = {
      ip, userAgent: userAgent ? userAgent.slice(0, UA_MAX) : null, requestId: requestId ?? null,
      sessionId: null, authMethod: 'oidc' as const, via: 'manual' as const,
    };
    try {
      const created = await this.doorSvc.proofCheckedSessionInOwnTransaction(
        (tx) => applyContext(tx, { ...ctx, userId }),
        Prisma.sql`SELECT auth_sso_result(${userId}::uuid, ${'oidc'}::text, ${verified.sub}::text)`,
        null,
        () => this.sessions.createSso(userId, ip, userAgent),
        () => problems.forbidden('sign_in_paused', 'Sign-ins are paused for maintenance. A System Admin can still sign in.'),
      );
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
        ca_certificate: this.secret(cfg.ldap_ca_certificate_enc, 'sso:ldap-ca'),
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
      // Keyed by the stable directory id (entryUUID/objectGUID) when the directory returns
      // one; the username attribute is only the fallback for directories that return neither.
      const externalId = ldapStableId(result.attributes)
        || (attr(cfg.ldap_username_attribute || 'sAMAccountName') || username).toLowerCase();
      const email = (attr(cfg.ldap_email_attribute || 'mail') || (username.includes('@') ? username : '')).toLowerCase();
      const displayName = attr(cfg.ldap_display_name_attribute || 'displayName') || username;
      const emailParts = email.split('@');
      const emailDomain = emailParts.length === 2 ? emailParts[1]! : '';
      const emailOk = emailParts.length === 2 && emailParts[0]!.length > 0 && !/\s/.test(email)
        && emailDomain.includes('.') && !emailDomain.startsWith('.') && !emailDomain.endsWith('.');
      if (!emailOk) {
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
        const created = await this.doorSvc.proofCheckedSessionInOwnTransaction(
          (tx) => applyContext(tx, { ...ctx, userId }),
          Prisma.sql`SELECT auth_sso_result(${userId}::uuid, ${'ldap'}::text, ${externalId}::text)`,
          Prisma.sql`SELECT sso_signin_audit(${userId}::uuid, ${'ldap'}::text, ${externalId}::text, ${'success'}::text, ${''}::text)`,
          () => this.sessions.createSso(userId, ip, userAgent),
          () => problems.forbidden('sign_in_paused', 'Sign-ins are paused for maintenance. A System Admin can still sign in.'),
        );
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

  // ---- SAML 2.0 (SP-initiated) ----
  private samlEntityId(cfg: SsoStored): string {
    if (cfg.saml_entity_id) return cfg.saml_entity_id;
    const base = this.config.appBaseUrl?.replace(/\/$/, '');
    return base ? `${base}/api/v1/auth/sso/saml` : 'sham-pmis';
  }

  private samlAcsUrl(cfg: SsoStored): string {
    if (cfg.saml_acs_url) return cfg.saml_acs_url;
    return `${this.appBaseUrl()}/api/v1/auth/sso/saml/acs`;
  }

  private samlReady(cfg: SsoStored): boolean {
    return cfg.enabled === true && cfg.saml_enabled === true
      && !!cfg.saml_idp_sso_url && !!cfg.saml_idp_entity_id && !!cfg.saml_idp_cert_enc;
  }

  /** GET /auth/sso/saml/metadata: the SP metadata the IdP needs for the app registration (public, no secrets in it). */
  async samlMetadata(ip: string | null): Promise<string> {
    const wait = await this.limiter.hit(`sso:saml:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_verify');
    const base = this.config.appBaseUrl?.replace(/\/$/, '') ?? '';
    const acs = cfg.saml_acs_url || (base ? `${base}/api/v1/auth/sso/saml/acs` : '/api/v1/auth/sso/saml/acs');
    const slo = base ? `${base}/api/v1/auth/sso/saml/slo` : '/api/v1/auth/sso/saml/slo';
    return buildSpMetadata(this.samlEntityId(cfg), acs,
      cfg.saml_nameid_format || 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
      cfg.saml_require_signed_assertions !== false, slo);
  }

  /** GET /auth/sso/saml/login: starts SP-initiated sign-in; the AuthnRequest id is the single-use state (10 minutes, cookie-bound). */
  async samlLogin(ip: string | null, redirectAfter: string): Promise<{ url: string; state: string }> {
    const wait = await this.limiter.hit(`sso:saml:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_login');
    if (!cfg.enabled || !cfg.saml_enabled) {
      throw problems.forbidden('action_forbidden', 'SAML sign-in is off. A System Admin turns it on in Settings first.');
    }
    if (!this.samlReady(cfg)) {
      throw new ProblemException(500, 'internal_error', { detail: 'SAML sign-in is not fully configured.' });
    }
    const requestId = newSamlRequestId();
    await this.doorJob(
      Prisma.sql`SELECT sso_state_create(${sha256Hex(requestId)}::text, ${'saml'}::text, ${requestId}::text, ${'saml'}::text, ${redirectAfter}::text)`,
      'sso_login',
    );
    return {
      state: requestId,
      url: buildAuthnRedirectUrl({
        idpSsoUrl: cfg.saml_idp_sso_url, requestId, spEntityId: this.samlEntityId(cfg),
        acsUrl: this.samlAcsUrl(cfg),
        nameIdFormat: cfg.saml_nameid_format || 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
        relayState: redirectAfter,
      }),
    };
  }

  /**
   * POST /auth/sso/saml/acs: the IdP answer (HTTP-POST binding). Every failure redirects to the sign-in page
   * with the same generic sso_error and writes an audit row (sso_signin_failure, hashed identifier); the detail
   * reason stays in the audit log only. Validation: single-use AuthnRequest state bound to the browser cookie,
   * signature (signed assertion by default), issuer, audience, destination/recipient, conditions window with the
   * configured clock skew, assertion replay, allowed domains, then the shared identity link / JIT provisioning,
   * group mapping and proof-checked session exactly like OIDC and LDAP.
   */
  async samlAcs(ip: string | null, userAgent: string | undefined, requestId: string,
    body: { SAMLResponse?: unknown; RelayState?: unknown }, stateCookie: string | undefined,
  ): Promise<{ token: string | null; redirect: string }> {
    const wait = await this.limiter.hit(`sso:saml:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const fail = (code: (typeof SSO_ERRORS)[number]): { token: null; redirect: string } =>
      ({ token: null, redirect: `/login?sso_error=${code}` });
    const auditFailure = async (reason: string, identifier: string): Promise<void> => {
      await this.doorJob(
        Prisma.sql`SELECT sso_signin_audit(NULL::uuid, ${'saml'}::text, ${sha256Hex(identifier.toLowerCase())}::text, ${'failure'}::text, ${reason}::text)`,
        'sso_callback',
      ).catch(() => undefined);
    };
    const cfg = await this.settingsForJob('sso_callback');
    if (!cfg.enabled || !cfg.saml_enabled) return fail('sso_off');
    if (!this.samlReady(cfg)) return fail('token_failed');
    const encoded = typeof body.SAMLResponse === 'string' ? body.SAMLResponse : '';
    if (!encoded || encoded.length > 512_000) { await auditFailure('missing_response', ip ?? 'unknown'); return fail('token_failed'); }
    const xml = Buffer.from(encoded, 'base64').toString('utf8');
    const certPem = this.secret(cfg.saml_idp_cert_enc, 'sso:saml');
    if (!certPem) return fail('token_failed');
    let assertion;
    try {
      assertion = verifySamlResponse({
        xml, expectedIssuer: cfg.saml_idp_entity_id, expectedAudience: this.samlEntityId(cfg),
        acsUrl: this.samlAcsUrl(cfg), certificatePem: certPem,
        requireSignedAssertion: cfg.saml_require_signed_assertions !== false,
        clockSkewMs: (cfg.saml_clock_skew_seconds ?? 300) * 1000,
      });
    } catch (e) {
      await auditFailure(e instanceof Error ? e.message.slice(0, 200) : 'invalid_response', ip ?? 'unknown');
      return fail('token_failed');
    }
    // The response must answer the request this browser started (cookie) and that request is single-use.
    if (!stateCookie || stateCookie !== assertion.inResponseTo) {
      await auditFailure('state_cookie_mismatch', assertion.nameId);
      return fail('invalid_state');
    }
    const consumed = (await this.doorJob(
      Prisma.sql`SELECT sso_state_consume(${sha256Hex(assertion.inResponseTo)}::text) AS r`, 'sso_callback')) as Json;
    if (consumed.provider !== 'saml' || typeof consumed.redirect_after !== 'string') {
      await auditFailure('state_replayed_or_expired', assertion.nameId);
      return fail('invalid_state');
    }
    const redirectAfter = consumed.redirect_after;
    const fresh = await this.doorJob(
      Prisma.sql`SELECT sso_saml_assertion_consume(${sha256Hex(assertion.assertionId)}::text, ${assertion.notOnOrAfter.toISOString()}::timestamptz) AS r`,
      'sso_callback');
    if ((fresh as unknown) !== true) {
      await auditFailure('assertion_replayed', assertion.nameId);
      return fail('token_failed');
    }
    const attr = (name: string): string => (assertion.attributes[name] ?? '').trim();
    const email = (attr(cfg.saml_email_attribute || 'email')
      || (assertion.nameId.includes('@') ? assertion.nameId : '')).toLowerCase();
    const displayName = attr(cfg.saml_display_name_attribute || 'displayName') || email.split('@')[0] || assertion.nameId;
    const emailParts = email.split('@');
      const emailDomain = emailParts.length === 2 ? emailParts[1]! : '';
      const emailOk = emailParts.length === 2 && emailParts[0]!.length > 0 && !/\s/.test(email)
        && emailDomain.includes('.') && !emailDomain.startsWith('.') && !emailDomain.endsWith('.');
      if (!emailOk) {
      await auditFailure('no_email', assertion.nameId);
      return fail('not_linked');
    }
    const domains = (cfg.allowed_domains ?? []) as string[];
    const domainOk = domains.length === 0 || domains.includes(email.split('@')[1] ?? '');
    if (!domainOk && cfg.saml_jit_require_allowed_domain !== false) {
      await auditFailure('domain_refused', assertion.nameId);
      return fail('domain_refused');
    }
    const jit = cfg.saml_jit_enabled === true || cfg.jit_provision === true;
    let linked: Json;
    try {
      linked = await this.doorJob(
        Prisma.sql`SELECT sso_identity_provision(${'saml'}::text, ${assertion.nameId}::text, ${email}::text, ${displayName}::text, ${jit && domainOk}::boolean) AS r`,
        'sso_callback',
      );
    } catch (e) {
      await auditFailure(e instanceof ProblemException && e.code === 'conflict' ? 'already_linked' : 'provision_failed', assertion.nameId);
      return fail(e instanceof ProblemException && e.code === 'conflict' ? 'already_linked' : 'token_failed');
    }
    if (typeof linked.user_id !== 'string' || typeof linked.status !== 'string') {
      await auditFailure('not_linked', assertion.nameId);
      return fail('not_linked');
    }
    if (linked.status === 'disabled') { await auditFailure('account_disabled', assertion.nameId); return fail('account_disabled'); }
    const userId = linked.user_id;
    if (cfg.saml_group_sync_enabled === true) {
      const groups = mapSamlGroups(
        assertion.attributesAll[cfg.saml_groups_attribute || 'groups'] ?? [],
        Array.isArray(cfg.saml_group_mapping) ? cfg.saml_group_mapping : []);
      try {
        await this.doorJob(
          Prisma.sql`SELECT sso_saml_groups_sync(${userId}::uuid, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(groups)}::jsonb))) AS r`,
          'sso_callback',
        );
      } catch {
        await auditFailure('group_sync_failed', assertion.nameId);
        return fail('token_failed');
      }
    }
    const ctx = {
      ip, userAgent: userAgent ? userAgent.slice(0, UA_MAX) : null, requestId: requestId ?? null,
      sessionId: null, authMethod: 'oidc' as const, via: 'manual' as const,
    };
    try {
      const created = await this.doorSvc.proofCheckedSessionInOwnTransaction(
        (tx) => applyContext(tx, { ...ctx, userId }),
        Prisma.sql`SELECT auth_sso_result(${userId}::uuid, ${'saml'}::text, ${assertion.nameId}::text)`,
        Prisma.sql`SELECT sso_signin_audit(${userId}::uuid, ${'saml'}::text, ${assertion.nameId}::text, ${'success'}::text, ${''}::text)`,
        () => this.sessions.createSso(userId, ip, userAgent),
        () => problems.forbidden('sign_in_paused', 'Sign-ins are paused for maintenance. A System Admin can still sign in.'),
      );
      return { token: created.token, redirect: redirectAfter };
    } catch (e) {
      if (e instanceof ProblemException && e.code === 'sign_in_paused') {
        await auditFailure('sign_in_paused', assertion.nameId);
        return fail('sign_in_paused');
      }
      await auditFailure('session_failed', assertion.nameId);
      return fail('token_failed');
    }
  }

  // ---- Single logout ----
  /** GET /auth/sso/oidc/logout?iss&sid: Entra front-channel logout. The issuer must be this tenant's;
   *  the sid names the session Entra ended. Revokes that person's live sessions; always answers 200
   *  with an empty body shape so Entra never retries a person who is already out. */
  async oidcFrontChannelLogout(ip: string | null, query: { iss?: unknown; sid?: unknown }): Promise<Json> {
    const wait = await this.limiter.hit(`sso:oidc:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_verify');
    const sid = typeof query.sid === 'string' ? query.sid.slice(0, 512) : '';
    const iss = typeof query.iss === 'string' ? query.iss : '';
    if (!cfg.enabled || !cfg.oidc_enabled || !sid || !iss) {
      return { ok: false, revoked: 0 };
    }
    // The expected issuer: the generic issuer as entered, the Entra GUID template, or —
    // for a domain tenant entry — the GUID issuer discovery proves for that domain.
    let expectedIss = (cfg.oidc_issuer_url ?? '').trim().replace(/\/$/, '');
    if (!expectedIss && cfg.tenant_id) {
      expectedIss = entraIssuerTenant(`https://login.microsoftonline.com/${cfg.tenant_id}/v2.0`)
        ? `https://login.microsoftonline.com/${cfg.tenant_id}/v2.0`
        : await this.discovery(cfg).then((d) => d.issuer).catch(() => '');
    }
    if (!expectedIss || iss !== expectedIss) {
      return { ok: false, revoked: 0 };
    }
    return this.doorJob(
      Prisma.sql`SELECT sso_logout_revoke(${'oidc'}::text, ${''}::text, ${sid}::text) AS r`, 'sso_verify');
  }


  /**
   * GET /auth/sso/oidc/rp-logout (signed-in): RP-initiated single logout. The person's local
   * sessions are revoked first, then the browser is sent to the provider end-session endpoint
   * from discovery (client_id + the post-logout redirect the admin registered, shown in
   * Settings). Without OIDC, a stored OIDC identity or an end-session endpoint it answers the
   * plain signed-out redirect; a provider that cannot be reached never keeps a local session
   * alive, because the revocation happens before the redirect either way.
   */
  async oidcRpLogout(): Promise<{ url: string }> {
    const cfg = await this.settingsForJob('sso_verify');
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT sso_oidc_identity_for_actor() AS r`);
    const externalId = typeof rows[0]?.r?.external_id === 'string' ? rows[0].r.external_id : '';
    const sid = typeof rows[0]?.r?.sid === 'string' ? rows[0].r.sid : '';
    if (!cfg.enabled || !cfg.oidc_enabled || !externalId) {
      return { url: '/login' };
    }
    let endSession = '';
    try {
      endSession = (await this.discovery(cfg)).end_session_endpoint ?? '';
    } catch { endSession = ''; }
    await this.doorJob(
      Prisma.sql`SELECT sso_logout_revoke(${'oidc'}::text, ${externalId}::text, ${sid}::text) AS r`, 'sso_verify');
    if (!endSession || !cfg.oidc_client_id) return { url: '/login' };
    const base = this.config.appBaseUrl?.replace(/\/$/, '') ?? '';
    return { url: buildOidcLogoutUrl(endSession, cfg.oidc_client_id, base ? `${base}/login` : '') };
  }

  /**
   * GET /auth/sso/saml/logout (signed-in): SP-initiated single logout. The person's local
   * sessions are revoked first, then the browser is sent to the IdP SLO URL with the
   * LogoutRequest for their NameID. Without SAML, an IdP SLO URL or a SAML identity, it
   * answers the plain signed-out redirect and revokes nothing extra.
   */
  async samlSpLogout(): Promise<{ url: string }> {
    // Any signed-in person may single-log-out; the stored settings are read under the signed
    // verify job (settingsForActor is admin-only), the identity door stays actor-bound.
    const cfg = await this.settingsForJob('sso_verify');
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT sso_saml_identity_for_actor() AS r`);
    const nameId = typeof rows[0]?.r?.name_id === 'string' ? rows[0].r.name_id : '';
    if (!cfg.enabled || !cfg.saml_enabled || !cfg.saml_idp_slo_url || !nameId) {
      return { url: '/login' };
    }
    await this.doorJob(
      Prisma.sql`SELECT sso_logout_revoke(${'saml'}::text, ${nameId}::text, ${''}::text) AS r`, 'sso_verify');
    return {
      url: buildSamlLogoutRedirectUrl({
        idpSloUrl: cfg.saml_idp_slo_url, requestId: newSamlRequestId(),
        spEntityId: this.samlEntityId(cfg), nameId,
        nameIdFormat: cfg.saml_nameid_format, relayState: '/login',
      }),
    };
  }

  /** POST /auth/sso/saml/slo: IdP-initiated SAML single logout (signed LogoutRequest, HTTP-POST).
   *  Revokes the NameID person's sessions and answers the LogoutResponse form for the IdP SLO URL
   *  when one is configured; a bad signature revokes nothing. */
  async samlSlo(ip: string | null, body: { SAMLRequest?: unknown; RelayState?: unknown }): Promise<{ html: string }> {
    const wait = await this.limiter.hit(`sso:saml:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_verify');
    const encoded = typeof body.SAMLRequest === 'string' ? body.SAMLRequest : '';
    if (!this.samlReady(cfg) || !encoded || encoded.length > 512_000) {
      throw problems.forbidden('action_forbidden', 'SAML single logout is not available.');
    }
    const certPem = this.secret(cfg.saml_idp_cert_enc, 'sso:saml');
    if (!certPem) throw problems.forbidden('action_forbidden', 'SAML single logout is not available.');
    let xml: string;
    try {
      xml = Buffer.from(encoded, 'base64').toString('utf8');
    } catch {
      throw problems.forbidden('action_forbidden', 'The logout request cannot be read.');
    }
    const base = this.config.appBaseUrl?.replace(/\/$/, '') ?? '';
    let req: ReturnType<typeof verifySamlLogoutRequest>;
    try {
      req = verifySamlLogoutRequest({
        xml, expectedIssuer: cfg.saml_idp_entity_id,
        sloUrl: base ? `${base}/api/v1/auth/sso/saml/slo` : '', certificatePem: certPem,
      });
    } catch {
      throw problems.forbidden('action_forbidden', 'The logout request signature does not verify.');
    }
    await this.doorJob(
      Prisma.sql`SELECT sso_logout_revoke(${'saml'}::text, ${req.nameId}::text, ${''}::text) AS r`, 'sso_verify');
    const relay = typeof body.RelayState === 'string' ? body.RelayState.slice(0, 500) : '';
    if (!cfg.saml_idp_slo_url) return { html: '<!doctype html><title>Signed out</title><p>Signed out.</p>' };
    const response = buildLogoutResponse({
      idpSloUrl: cfg.saml_idp_slo_url, spEntityId: this.samlEntityId(cfg), inResponseTo: req.requestId,
    });
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    return {
      html: `<!doctype html><title>Signed out</title><form method="post" action="${esc(cfg.saml_idp_slo_url)}">`
        + `<input type="hidden" name="SAMLResponse" value="${esc(response)}" />`
        + (relay ? `<input type="hidden" name="RelayState" value="${esc(relay)}" />` : '')
        + '<noscript><button type="submit">Continue</button></noscript></form>'
        + '<script>document.forms[0].submit()</script>',
    };
  }

}

/**
 * Live reachability of one IdP endpoint (SAML SSO/SLO) when no metadata URL is configured:
 * https only, resolved once, connected only to the checked public addresses, no redirect
 * followed, 10 seconds. The body is discarded; the status alone is the proof.
 */
export async function probeIdpEndpoint(url: string): Promise<{ ok: boolean; detail: string }> {
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) {
    return { ok: false, detail: resolved.error === 'host not found'
      ? 'the host cannot be resolved'
      : 'the address must be a public https address without a user name or password' };
  }
  try {
    const res = await requestPinnedHttpsBody(resolved.target, {
      method: 'GET', headers: { Accept: 'text/html, application/xml' },
      timeoutMs: 10_000, maxResponseBytes: 512_000,
    });
    return res.status < 500
      ? { ok: true, detail: `answered ${res.status}` }
      : { ok: false, detail: `answered ${res.status}` };
  } catch {
    return { ok: false, detail: 'no answer' };
  }
}

/**
 * Fetches IdP metadata from the admin-configured URL: https only, resolved once, connected
 * only to the checked public addresses (Strix 2026-12-18; the old check-then-fetch left a
 * DNS-rebinding window), no redirects, 10 seconds, 512 KB.
 */
export async function fetchIdpMetadata(url: string): Promise<string> {
  const resolved = await resolveWebhookUrl(url);
  if ('error' in resolved) {
    const detail = resolved.error === 'host not found'
      ? 'The IdP metadata host cannot be resolved.'
      : 'The IdP metadata URL must be a public https address without a user name or password.';
    throw new ProblemException(resolved.error === 'host not found' ? 502 : 422,
      resolved.error === 'host not found' ? 'internal_error' : 'validation_failed', { detail });
  }
  let res: { status: number; body: Buffer };
  try {
    res = await requestPinnedHttpsBody(resolved.target, {
      method: 'GET', headers: { Accept: 'application/xml, text/xml' },
      timeoutMs: 10_000, maxResponseBytes: 512_000,
    });
  } catch {
    throw new ProblemException(502, 'internal_error', { detail: 'The IdP metadata URL cannot be reached.' });
  }
  if (res.status < 200 || res.status >= 300) {
    throw new ProblemException(502, 'internal_error', { detail: `The IdP metadata URL answered ${res.status}.` });
  }
  return res.body.toString('utf8');
}
