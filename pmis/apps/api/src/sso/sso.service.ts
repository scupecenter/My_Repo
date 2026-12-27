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
import { isEmailLike, parse } from '../common/zod';
import { APP_CONFIG, AppConfig } from '../config/config';
import { DbDoorService } from '../platform/db-door';
import { applyContext, jobContext, UA_MAX } from '../common/context';
import { buildOidcAuthorizationUrl, buildOidcLogoutUrl, checkDiscovery, entraIssuerTenant, exchangeOidcCode, fetchDiscovery, fetchGenericDiscovery, fetchOidcUserinfo, newNonce, newPkce, newState, probeOidcClientSecret } from './oidc';
import type { OidcDiscovery } from './oidc';
import { ldapAuthenticate, ldapBindTest, ldapStableId } from './ldap';
import { buildAuthnRedirectUrl, buildLogoutResponse, buildSamlLogoutRedirectUrl, buildSpMetadata, mapSamlGroups, newSamlRequestId, parseIdpMetadata, verifySamlLogoutRequest, verifySamlResponse } from './saml';
import type { SamlGroupMapping } from './saml';
import { X509Certificate } from 'node:crypto';
import { requestPinnedHttpsBody, resolveWebhookUrl } from '../integrations/pinned-https';
import { makeVault } from '../integrations/framework/secret-vault';
import { loginLimits } from '../common/ops-limits';
import { createSocket } from 'node:dgram';
import { connect as netConnect } from 'node:net';
import { ssoActivationVerdict, ssoCertificateDaysLeft, ssoDeletePlan, ssoFingerprint, type SsoGateConfig } from './sso-activation-gate';
import { SSO_CATALOG, mapSsoInboundRow, ssoConflictDecision, ssoReportRows, ssoMobileStatus, ssoRetryDecision } from './sso-inbound';
import {
  aaaActivationVerdict, aaaAuditEvent, aaaConfigProblems, aaaDeletePlan, aaaFingerprint, aaaRetryPlan,
  AAA_CONNECTOR_REGISTRATION, AAA_DEFAULT_PORT, TACACS_ACCT, TACACS_AUTHOR,
  buildRadiusAccessRequest, buildRadiusAccountingRequest, buildTacacsAccountingRequest,
  buildTacacsAuthenStart, buildTacacsAuthorRequest, parseRadiusAttributes, parseTacacsReply,
  verifyRadiusResponse, type AaaConfig,
} from './radius-tacacs';

export { SSO_CONNECTOR_REGISTRATION } from './sso-activation-gate';
export { AAA_CONNECTOR_REGISTRATION } from './radius-tacacs';

type Json = Record<string, unknown>;

const SSO_PUBLIC_LIMIT = 120;
export const SSO_STATE_COOKIE = 'sham_sso_state';
/** The SAML AuthnRequest cookie: the ACS is a cross-site form post from the IdP, so it needs SameSite=None (with Secure) in production. */
export const SAML_STATE_COOKIE = 'sham_saml_state';
/** One integration engine: SSO registers in the connector registry (#3862, kind sso, identity-owned);
 *  SCIM provisioning stays the ext-integrations kind scim (ext_enabled/ext_require_enabled), and this
 *  carrier only adds the group side over the same doors — no second SCIM config or token store. */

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
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Certificate fingerprint/expiry (9634 gap 6): computed server-side on save/import/test; the
 *  certificate itself stays sealed and is never returned. */
function certInfo(pem: string): { cert_fingerprint: string; cert_expires_at: string } {
  const cert = new X509Certificate(pem);
  return {
    cert_fingerprint: cert.fingerprint256.replace(/:/g, '').toLowerCase(),
    cert_expires_at: new Date(cert.validTo).toISOString(),
  };
}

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
  // Identity completion (9633): enforce SSO, admin-consent linking, Microsoft 365 preset SCIM choice
  enforce_sso: z.boolean().optional(),
  link_consent_required: z.boolean().optional(),
  scim_enabled: z.boolean().optional(),
  reason,
}).strict();

const testBody = z.object({
  provider: z.enum(['oidc', 'saml', 'scim', 'ldap']),
  reason: reason.optional(),
}).strict();
const aaaSaveBody = z.object({
  protocol: z.enum(['radius', 'tacacs']),
  enabled: z.boolean(),
  host: z.string().trim().max(253),
  port: z.number().int().min(1).max(65535).optional(),
  allowlist: z.array(z.string().trim().min(1).max(253)).max(20),
  secret: z.string().min(8).max(500).optional(),
  clear_secret: z.boolean().optional(),
  reason,
}).strict();
const aaaTestBody = z.object({
  protocol: z.enum(['radius', 'tacacs']),
  username: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(500),
  reason,
}).strict();
const aaaDeleteBody = z.object({ protocol: z.enum(['radius', 'tacacs']), reason }).strict();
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
  enforce_sso: boolean;
  link_consent_required: boolean;
  scim_enabled: boolean;
}

export interface SsoSettingsDto extends Record<string, unknown> {
  redirect_uris: Record<string, string> | null;
}

type SsoErrorCode = 'invalid_state' | 'access_denied' | 'provider_error' | 'token_failed' | 'not_linked' | 'domain_refused' | 'account_disabled' | 'sign_in_paused' | 'already_linked' | 'sso_off';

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

  /** A void public door (state create, sign-in audit) as its signed job. */
  private async doorJobExecute(sql: Prisma.Sql, job: string): Promise<void> {
    if (this.doorSvc.underlyingDb().inRequestTx) {
      throw new ProblemException(500, 'internal_error', { detail: 'A public SSO door was called inside a request transaction.' });
    }
    await this.doorSvc.doorExecuteInOwnTransaction(
      (tx) => applyContext(tx, jobContext(job)), sql,
    );
  }

  /**
   * Issue the proof-checked SSO session shared by the OIDC, LDAP and SAML carriers: the same
   * context shape and the same auth_sso_result proof, differing only in provider, external id
   * and the optional success-audit door. Returns the session token; callers keep their own
   * failure mapping around it.
   */
  private async issueSsoSession(args: {
    ip: string | null; userAgent: string | undefined; requestId: string | undefined;
    userId: string; provider: 'oidc' | 'ldap' | 'saml'; externalId: string; audit: Prisma.Sql | null;
  }): Promise<string> {
    const ctx = {
      ip: args.ip, userAgent: args.userAgent ? args.userAgent.slice(0, UA_MAX) : null,
      requestId: args.requestId ?? null, sessionId: null, authMethod: 'oidc' as const, via: 'manual' as const,
    };
    const created = await this.doorSvc.proofCheckedSessionInOwnTransaction(
      (tx) => applyContext(tx, { ...ctx, userId: args.userId }),
      Prisma.sql`SELECT auth_sso_result(${args.userId}::uuid, ${args.provider}::text, ${args.externalId}::text)`,
      args.audit,
      () => this.sessions.createSso(args.userId, args.ip, args.userAgent),
      () => problems.forbidden('sign_in_paused', 'Sign-ins are paused for maintenance. A System Admin can still sign in.'),
    );
    return created.token;
  }

  /** The stored configuration with its encrypted secrets (server only): a signed job, or a System Admin in person. */
  private async settingsForJob(job: 'sso_login' | 'sso_callback' | 'sso_verify'): Promise<SsoStored> {
    return (await this.doorJob(Prisma.sql`SELECT sso_settings_for() AS r`, job)) as unknown as SsoStored;
  }

  private async settingsForActor(): Promise<SsoStored> {
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT sso_settings_for() AS r`);
    return (rows[0]?.r ?? {}) as unknown as SsoStored;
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
      oidc_logout: `${base}/api/v1/auth/sso/oidc/sign-out`,
      oidc_rp_logout: `${base}/api/v1/auth/sso/oidc/rp-logout`,
      oidc_post_logout: `${base}/login`,
      saml_slo: `${base}/api/v1/auth/sso/saml/slo`,
      saml_logout: `${base}/api/v1/auth/sso/saml/sign-out`,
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
    return { ...state, saml_idp_cert_expires_at: samlCertExpiresAt, saml_idp_cert_days_left: ssoCertificateDaysLeft(samlCertExpiresAt), ldap_ca_certificate_expires_at: ldapCaExpiresAt, ldap_ca_certificate_days_left: ssoCertificateDaysLeft(ldapCaExpiresAt), redirect_uris: this.redirectUris() };
  }

  /** PUT /settings/sso: System Admin (or a settings-edit delegate for all regions), a reason, a step-up, If-Match. */
  async set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<SsoSettingsDto> {
    const b = parse(putBody, raw);
    await this.access.requireAdmin('settings', 'edit');
    // A generic issuer on a private/loopback address can never be probed or fetched
    // through the pinned public-only transport; refuse it at save, not at first sign-in.
    const issuerUrl = (b.oidc_issuer_url ?? '').trim();
    if (issuerUrl) {
      let host = '';
      try { host = new URL(issuerUrl).hostname.toLowerCase(); } catch { /* the door refuses a non-URL */ }
      const privateHost = host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
        || host.endsWith('.internal') || host === '::1' || /^127\./.test(host) || /^10\./.test(host)
        || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host) || /^169\.254\./.test(host)
        || /^0\./.test(host);
      if (privateHost) {
        throw new ProblemException(422, 'validation_failed', { detail: 'The OIDC issuer URL must be a public https address; a private or loopback issuer cannot be reached safely.' });
      }
    }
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
    // Package 10 gate: enabling a protocol, or changing it while enabled,
    // needs a fresh recorded Test Connection for the exact fingerprint.
    if (b.enabled) {
      const stored = await this.settingsForActor();
      const merged: SsoStored = { ...stored, ...(body as Partial<SsoStored>) } as SsoStored;
      if (body.oidc_client_secret_enc) merged.oidc_client_secret_enc = String(body.oidc_client_secret_enc);
      if (body.saml_idp_cert_enc) merged.saml_idp_cert_enc = String(body.saml_idp_cert_enc);
      if (body.ldap_bind_password_enc) merged.ldap_bind_password_enc = String(body.ldap_bind_password_enc);
      if (clear_client_secret) merged.oidc_client_secret_enc = null;
      if (clear_saml_cert) merged.saml_idp_cert_enc = null;
      if (clear_ldap_bind_password) merged.ldap_bind_password_enc = null;
      const checks: Array<['oidc' | 'saml' | 'ldap', boolean, boolean]> = [
        ['oidc', b.oidc_enabled, stored.enabled && stored.oidc_enabled],
        ['saml', b.saml_enabled, stored.enabled && stored.saml_enabled],
        ['ldap', b.ldap_enabled ?? stored.ldap_enabled, stored.enabled && stored.ldap_enabled],
      ];
      for (const [protocol, on, wasOn] of checks) {
        if (!on) continue;
        const gate = this.gateConfig(protocol, merged, true);
        const before = this.gateConfig(protocol, stored, true);
        if (wasOn && ssoFingerprint(gate) === ssoFingerprint(before)) continue;
        const last = await this.lastSsoTest(protocol);
        const verdict = ssoActivationVerdict({
          cfg: gate, testedFingerprint: last.fingerprint, testOk: last.ok,
        });
        if (!verdict.allowed && protocol === 'saml') {
          // Multi-IdP installs serve SAML through enabled IdPs, each gated
          // by its own recorded test at save; that satisfies this door.
          const idps = await this.doorSvc.doorRows<{ r: Json }>(
            Prisma.sql`SELECT saml_idps_json() AS r`);
          const items = ((idps[0]?.r?.items as Json[]) ?? []);
          if (items.some((i) => i.enabled === true)) continue;
        }
        if (!verdict.allowed) {
          throw new ProblemException(422, 'validation_failed', {
            detail: `${protocol.toUpperCase()} activation refused (${verdict.reason}): save off, run Test Connection on the exact configuration, then enable.`,
          });
        }
      }
    }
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
    // Package 10 complete delete: identity links, pending states, sign-in
    // proofs, group links, used assertions and recorded tests go too;
    // local users, local groups, SCIM provisioning and the audit log stay.
    const purged = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT sso_config_delete(${b.reason}::text) AS r`);
    return { ...(rows[0]?.r ?? {}), deleted: true, purged: purged[0]?.r ?? {}, delete_plan: { oidc: ssoDeletePlan('oidc'), saml: ssoDeletePlan('saml'), ldap: ssoDeletePlan('ldap') }, redirect_uris: this.redirectUris() };
  }

  /** Gate shape for one SSO protocol from the stored configuration; no secret value inside. */
  private gateConfig(protocol: 'oidc' | 'saml' | 'ldap', cfg: SsoStored, enabled: boolean): SsoGateConfig {
    // The fingerprint covers every non-secret field (mapping, domains, JIT,
    // group sync, URLs, bind mode): changing any while enabled needs a fresh
    // recorded test. Secret envelopes enter only as their own digest.
    const all = cfg as unknown as Record<string, unknown>;
    const prefixes = protocol === 'oidc' ? ['oidc_', 'tenant_id', 'issuer_template']
      : protocol === 'saml' ? ['saml_'] : ['ldap_'];
    const plain: Record<string, unknown> = {
      enabled: all.enabled, jit_provision: all.jit_provision,
      allowed_domains: all.allowed_domains, enforce_sso: all.enforce_sso,
      link_consent_required: all.link_consent_required,
    };
    for (const [k, v] of Object.entries(all)) {
      if (k.endsWith('_enc')) continue;
      if (prefixes.some((pre) => k.startsWith(pre))) plain[k] = v;
    }
    const configDigest = sha256Hex(JSON.stringify(plain, Object.keys(plain).sort()));
    if (protocol === 'oidc') return {
      protocol, enabled, endpoint: (cfg.oidc_issuer_url ?? '').trim() || (cfg.tenant_id ? `https://login.microsoftonline.com/${cfg.tenant_id}` : ''),
      clientId: cfg.oidc_client_id ?? '', secretSealed: Boolean(cfg.oidc_client_secret_enc),
      secretDigest: cfg.oidc_client_secret_enc ? sha256Hex(cfg.oidc_client_secret_enc) : '',
      configDigest,
      envFallback: false,
      certificateExpiresAt: (cfg.oidc_client_secret_expires_at ?? '').trim() || null,
    };
    if (protocol === 'saml') {
      let expires: string | null = null;
      const pem = cfg.saml_idp_cert_enc ? this.secret(cfg.saml_idp_cert_enc, 'sso:saml') : null;
      if (pem) { try { expires = new Date(new X509Certificate(pem).validTo).toISOString(); } catch { expires = 'invalid'; } }
      return {
        protocol, enabled, endpoint: cfg.saml_idp_sso_url ?? '', clientId: cfg.saml_idp_entity_id ?? '',
        secretSealed: Boolean(cfg.saml_idp_cert_enc),
        secretDigest: cfg.saml_idp_cert_enc ? sha256Hex(cfg.saml_idp_cert_enc) : '',
      configDigest,
        envFallback: false, certificateExpiresAt: expires,
      };
    }
    let ldapExpires: string | null = null;
    const caPem = cfg.ldap_ca_certificate_enc
      ? this.secret(cfg.ldap_ca_certificate_enc, 'sso:ldap-ca') : null;
    if (caPem) {
      try { ldapExpires = new Date(new X509Certificate(caPem).validTo).toISOString(); }
      catch { ldapExpires = 'invalid'; }
    }
    return {
      protocol, enabled, endpoint: cfg.ldap_url ?? '', clientId: cfg.ldap_bind_dn ?? '',
      secretSealed: Boolean(cfg.ldap_bind_password_enc) || !cfg.ldap_bind_dn,
      secretDigest: cfg.ldap_bind_password_enc ? sha256Hex(cfg.ldap_bind_password_enc) : '',
      configDigest,
      envFallback: false, certificateExpiresAt: ldapExpires,
    };
  }

  private async recordSsoTest(protocol: string, fingerprint: string, ok: boolean, reasonText: string): Promise<void> {
    await this.doorSvc.doorRows(Prisma.sql`SELECT sso_record_test(${protocol}::text, ${fingerprint}::text, ${ok}::boolean, ${reasonText}::text) AS r`);
  }

  private async lastSsoTest(protocol: string): Promise<{ fingerprint: string | null; ok: boolean }> {
    const rows = await this.doorSvc.doorRows<{ r: { fingerprint?: string; ok?: boolean; at?: string } | null }>(Prisma.sql`SELECT sso_last_test(${protocol}::text) AS r`);
    const t = rows[0]?.r;
    const fresh = Boolean(t?.at && Date.now() - Date.parse(t.at) < 24 * 3600 * 1000);
    return { fingerprint: fresh ? (t?.fingerprint ?? null) : null, ok: t?.ok === true };
  }

  // ---- RADIUS / TACACS+ (package 57) ----
  async aaaConfig(): Promise<Json> {
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT aaa_config_json() AS r`);
    return { ...(rows[0]?.r ?? {}), catalog: AAA_CONNECTOR_REGISTRATION };
  }

  async saveAaa(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const b = parse(aaaSaveBody, raw);
    const payload: Json = {
      protocol: b.protocol, enabled: b.enabled, host: b.host,
      port: b.port ?? AAA_DEFAULT_PORT[b.protocol], allowlist: b.allowlist,
    };
    if (b.secret) payload.secret_enc = encryptSecret(this.encKey(), `aaa:${b.protocol}`, Buffer.from(b.secret, 'utf8'));
    else if (b.clear_secret) payload.secret_enc = null;
    if (b.enabled) {
      const storedRows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT aaa_config_for_test(${b.protocol}::text) AS r`);
      const envelope = b.secret ? String(payload.secret_enc)
        : b.clear_secret ? null : (storedRows[0]?.r?.secret_enc as string | undefined) ?? null;
      const cfg: AaaConfig = {
        protocol: b.protocol, host: b.host, port: Number(payload.port),
        secretSealed: Boolean(envelope),
        secretDigest: envelope ? sha256Hex(envelope) : '',
        enabled: true, timeoutMs: 5000, allowlist: b.allowlist,
      };
      const last = await this.lastSsoTest(b.protocol);
      const verdict = aaaActivationVerdict({
        cfg, allowlist: b.allowlist, testedFingerprint: last.fingerprint, testOk: last.ok,
      });
      if (!verdict.allowed) {
        throw new ProblemException(422, 'validation_failed', {
          detail: `AAA activation refused (${verdict.reason}): save off, run Test Connection, then enable.`,
        });
      }
    }
    if (b.enabled) {
      const envelope2 = b.secret ? String(payload.secret_enc)
        : b.clear_secret ? null : undefined;
      const stored2 = envelope2 === undefined
        ? (await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT aaa_config_for_test(${b.protocol}::text) AS r`))[0]?.r?.secret_enc as string | undefined
        : envelope2;
      payload.test_fingerprint = aaaFingerprint({
        protocol: b.protocol, host: b.host, port: Number(payload.port),
        secretSealed: Boolean(stored2), secretDigest: stored2 ? sha256Hex(stored2) : '',
        enabled: true, timeoutMs: 5000, allowlist: b.allowlist,
      });
    }
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT aaa_config_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
    return rows[0]?.r ?? {};
  }

  async deleteAaa(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const b = parse(aaaDeleteBody, raw);
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT aaa_config_delete(${b.protocol}::text, ${b.reason}::text) AS r`);
    return { ...(rows[0]?.r ?? {}), delete_plan: aaaDeletePlan(b.protocol) };
  }

  /**
   * AAA Test Connection / authentication probe: RADIUS Access-Request over
   * UDP with response-authenticator verification, TACACS+ authen START over
   * TCP with reply de-obfuscation. Host must be allowlisted before any
   * packet leaves; the secret is unsealed in-server only and never audited.
   */
  async testAaa(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(aaaTestBody, raw);
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT aaa_config_for_test(${b.protocol}::text) AS r`);
    const stored = rows[0]?.r ?? {};
    const allowlist = Array.isArray(stored.allowlist) ? stored.allowlist.map(String) : [];
    const cfg: AaaConfig = {
      protocol: b.protocol, host: String(stored.host ?? ''),
      port: Number(stored.port ?? AAA_DEFAULT_PORT[b.protocol]),
      secretSealed: Boolean(stored.secret_enc),
      secretDigest: stored.secret_enc ? sha256Hex(String(stored.secret_enc)) : '',
      enabled: stored.enabled === true, timeoutMs: 5000, allowlist,
    };
    const fingerprint = aaaFingerprint(cfg);
    const problems = aaaConfigProblems(cfg, allowlist);
    let ok = false;
    let detail = problems.length ? `Configuration refused (${problems[0]}).` : '';
    let accounting = 'not_attempted';
    let authorization = 'not_attempted';
    let attributes: number[] = [];
    if (!problems.length) {
      const secret = this.secret(String(stored.secret_enc), `aaa:${b.protocol}`) ?? '';
      try {
        const accepted = b.protocol === 'radius'
          ? await this.radiusProbe(cfg, secret, b.username, b.password)
          : await this.tacacsProbe(cfg, secret, b.username, b.password);
        attributes = accepted.attributes;
        detail = accepted.ok ? 'The AAA server accepted the test credentials.'
          : 'The AAA server answered and rejected the test credentials (secret and host verified).';
        if (accepted.ok) {
          // AAA completion on the same allowlisted host/secret: TACACS+
          // authorization, then accounting start+stop for the test session
          // (RADIUS accounting on the standard port+1). A refusal here is
          // reported, never hidden, and does not undo the verified auth.
          const sessionId = `test-${fingerprint.slice(0, 16)}`;
          try {
            if (b.protocol === 'tacacs') {
              authorization = await this.tacacsAuthor(cfg, secret, b.username) ? 'accepted' : 'rejected';
            }
            accounting = await this.aaaAccounting(cfg, secret, b.username, sessionId)
              ? 'accepted' : 'rejected';
          } catch (e) {
            accounting = `failed: ${e instanceof Error ? e.message.slice(0, 120) : 'unreachable'}`;
          }
        }
        // A verified reject still proves host+secret reachability for activation.
        ok = true;
      } catch (e) {
        detail = e instanceof Error ? e.message.slice(0, 200) : 'The AAA server could not be reached.';
      }
    }
    await this.recordSsoTest(b.protocol, fingerprint, ok, b.reason);
    return { ok, protocol: b.protocol, fingerprint, detail, accounting, authorization,
      attribute_types: attributes, audit: aaaAuditEvent(cfg, b.username, ok) };
  }

  private async radiusProbe(cfg: AaaConfig, secret: string, username: string, password: string): Promise<{ ok: boolean; attributes: number[] }> {
    const req = buildRadiusAccessRequest({ username, password, secret, nasIdentifier: 'telecom-alm' });
    const plan = aaaRetryPlan('radius', username, aaaFingerprint(cfg));
    let lastError: Error = new Error('RADIUS server timed out');
    for (let attempt = 0; attempt < plan.attempts; attempt++) {
      try {
        return await new Promise<{ ok: boolean; attributes: number[] }>((resolve, reject) => {
          const socket = createSocket('udp4');
          const timer = setTimeout(() => { socket.close(); reject(new Error('RADIUS server timed out')); }, cfg.timeoutMs);
          socket.on('error', (e) => { clearTimeout(timer); socket.close(); reject(e); });
          socket.on('message', (msg, rinfo) => {
            // A reply from any other source is not the allowlisted server.
            if (/^\d+\.\d+\.\d+\.\d+$/.test(cfg.host) && rinfo.address !== cfg.host) return;
            clearTimeout(timer); socket.close();
            const code = verifyRadiusResponse(msg, req.authenticator, secret, req.identifier);
            if (code === null) reject(new Error('RADIUS response authenticator invalid'));
            else resolve({ ok: code === 2,
              attributes: parseRadiusAttributes(msg).map((a) => a.type) });
          });
          // Retransmit the identical packet: same identifier + authenticator,
          // so the server dedupes instead of double-authenticating.
          socket.send(req.packet, cfg.port, cfg.host, (e) => {
            if (e) { clearTimeout(timer); socket.close(); reject(e); }
          });
        });
      } catch (e) {
        lastError = e instanceof Error ? e : lastError;
        const wait = plan.backoffMs[attempt];
        if (wait) await new Promise((r) => setTimeout(r, wait));
      }
    }
    throw lastError;
  }

  private async tacacsProbe(cfg: AaaConfig, secret: string, username: string, password: string): Promise<{ ok: boolean; attributes: number[] }> {
    const plan = aaaRetryPlan('tacacs', username, aaaFingerprint(cfg));
    let lastError: Error = new Error('TACACS+ server timed out');
    for (let attempt = 0; attempt < plan.attempts; attempt++) {
      try { return { ok: await this.tacacsProbeOnce(cfg, secret, username, password), attributes: [] }; }
      catch (e) {
        lastError = e instanceof Error ? e : lastError;
        const wait = plan.backoffMs[attempt];
        if (wait) await new Promise((r) => setTimeout(r, wait));
      }
    }
    throw lastError;
  }

  private tacacsProbeOnce(cfg: AaaConfig, secret: string, username: string, password: string): Promise<boolean> {
    const req = buildTacacsAuthenStart({ username, password, secret });
    return new Promise<boolean>((resolve, reject) => {
      const socket = netConnect({ host: cfg.host, port: cfg.port });
      const chunks: Buffer[] = [];
      socket.setTimeout(cfg.timeoutMs, () => { socket.destroy(); reject(new Error('TACACS+ server timed out')); });
      socket.on('error', reject);
      socket.on('data', (c: Buffer) => {
        chunks.push(c);
        const buf = Buffer.concat(chunks);
        if (buf.length >= 12 && buf.length >= 12 + buf.readUInt32BE(8)) {
          socket.end();
          const reply = parseTacacsReply(buf, secret, req.sessionId);
          if (!reply) reject(new Error('TACACS+ reply invalid'));
          else resolve(reply.status === 1);
        }
      });
      socket.on('connect', () => socket.write(req.packet));
    });
  }

  /** One RADIUS Accounting-Request (start/stop) to the accounting port
   * (auth port + 1, RFC 2866) on the same allowlisted host; the
   * Accounting-Response authenticator is verified like an Access reply. */
  private radiusAccountingOnce(cfg: AaaConfig, secret: string, username: string,
    sessionId: string, statusType: 1 | 2): Promise<boolean> {
    const req = buildRadiusAccountingRequest({
      username, secret, statusType, sessionId, nasIdentifier: 'telecom-alm' });
    return new Promise<boolean>((resolve, reject) => {
      const socket = createSocket('udp4');
      const timer = setTimeout(() => { socket.close(); reject(new Error('RADIUS accounting timed out')); }, cfg.timeoutMs);
      socket.on('error', (e) => { clearTimeout(timer); socket.close(); reject(e); });
      socket.on('message', (msg, rinfo) => {
        if (/^\d+\.\d+\.\d+\.\d+$/.test(cfg.host) && rinfo.address !== cfg.host) return;
        clearTimeout(timer); socket.close();
        const code = verifyRadiusResponse(msg, req.authenticator, secret, req.identifier);
        if (code === null) reject(new Error('RADIUS accounting response authenticator invalid'));
        else resolve(code === 5);
      });
      socket.send(req.packet, cfg.port + 1, cfg.host, (e) => {
        if (e) { clearTimeout(timer); socket.close(); reject(e); }
      });
    });
  }

  /** One TACACS+ author/accounting exchange over TCP on the allowlisted host. */
  private tacacsExchange(cfg: AaaConfig, secret: string,
    req: { packet: Buffer; sessionId: number }, expectedType: number): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      const socket = netConnect({ host: cfg.host, port: cfg.port });
      const chunks: Buffer[] = [];
      socket.setTimeout(cfg.timeoutMs, () => { socket.destroy(); reject(new Error('TACACS+ server timed out')); });
      socket.on('error', reject);
      socket.on('data', (c: Buffer) => {
        chunks.push(c);
        const buf = Buffer.concat(chunks);
        if (buf.length >= 12 && buf.length >= 12 + buf.readUInt32BE(8)) {
          socket.end();
          const reply = parseTacacsReply(buf, secret, req.sessionId, expectedType);
          if (!reply) reject(new Error('TACACS+ reply invalid'));
          else resolve(reply.status);
        }
      });
      socket.on('connect', () => socket.write(req.packet));
    });
  }

  /** TACACS+ authorization for the test session (shell service, no command). */
  private async tacacsAuthor(cfg: AaaConfig, secret: string, username: string): Promise<boolean> {
    const req = buildTacacsAuthorRequest({
      username, secret, args: ['service=shell', 'cmd='] });
    const status = await this.tacacsExchange(cfg, secret, req, TACACS_AUTHOR);
    return status === 1 || status === 2; // PASS_ADD / PASS_REPL
  }

  /** Accounting start+stop for one session, RADIUS or TACACS+. */
  private async aaaAccounting(cfg: AaaConfig, secret: string, username: string,
    sessionId: string): Promise<boolean> {
    if (cfg.protocol === 'radius') {
      const start = await this.radiusAccountingOnce(cfg, secret, username, sessionId, 1);
      const stop = await this.radiusAccountingOnce(cfg, secret, username, sessionId, 2);
      return start && stop;
    }
    const args = [`task_id=${sessionId}`, 'service=shell'];
    const start = buildTacacsAccountingRequest({
      username, secret, flags: 2, args });
    const startStatus = await this.tacacsExchange(cfg, secret, start, TACACS_ACCT);
    const stop = buildTacacsAccountingRequest({
      username, secret, flags: 4, args });
    const stopStatus = await this.tacacsExchange(cfg, secret, stop, TACACS_ACCT);
    return startStatus === 1 && stopStatus === 1;
  }

  /** GET /settings/sso/public (no session): only which carriers are on and where the OIDC login starts. */
  async publicConfig(ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`sso:public:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_verify');
    const on = cfg.enabled === true;
    const samlOn = on && cfg.saml_enabled === true;
    const providers = samlOn
      ? ((await this.doorJob(Prisma.sql`SELECT saml_idps_public_json() AS r`, 'sso_verify')) as Json).items ?? []
      : [];
    // Only what the sign-in page renders for a carrier that is actually on: a carrier that is
    // off names nothing here (no availability flag, no button text, no login URL).
    // Gap 5 (9634): the default button exists only when the single-IdP settings are ready;
    // in a multi-IdP install each enabled provider carries its own button and login address.
    const defaultReady = samlOn && this.samlReady(cfg);
    return {
      oidc_enabled: on && cfg.oidc_enabled === true,
      saml_enabled: samlOn,
      ldap_enabled: on && cfg.ldap_enabled === true,
      saml_login_url: defaultReady ? '/api/v1/auth/sso/saml/sign-in' : null,
      saml_button_text_en: defaultReady ? (cfg.saml_button_text_en || 'Sign in with SAML') : null,
      saml_button_text_ar: defaultReady ? (cfg.saml_button_text_ar || 'تسجيل الدخول عبر SAML') : null,
      oidc_login_url: on && cfg.oidc_enabled === true ? '/api/v1/auth/sso/oidc/sign-in' : null,
      ldap_login_url: on && cfg.ldap_enabled === true ? '/api/v1/auth/sso/ldap/sign-in' : null,
      saml_providers: providers,
      enforce_sso: on && cfg.enforce_sso === true,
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
    // Package 10: record the result for the exact configuration fingerprint;
    // enabling later is refused without this fresh recorded pass.
    if (b.provider !== 'scim') {
      const cfg = await this.settingsForActor();
      const fingerprint = ssoFingerprint(this.gateConfig(b.provider, cfg, true));
      out.fingerprint = fingerprint;
      await this.recordSsoTest(b.provider, fingerprint, r.ok === true,
        b.reason ?? 'SSO test connection');
    } else {
      // SCIM is a door too: record its test for the exact stored config +
      // sealed-token envelope digest, like every other protocol.
      const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT ext_setting_for(${'scim'}::text) AS r`);
      const ext = rows[0]?.r ?? {};
      const enc = typeof ext.secret_enc === 'string' ? ext.secret_enc : '';
      const fingerprint = ssoFingerprint({
        protocol: 'scim', enabled: true, endpoint: '/api/v1/scim/v2', clientId: '',
        secretSealed: Boolean(enc), secretDigest: enc ? sha256Hex(enc) : '',
        configDigest: sha256Hex(JSON.stringify(ext.config ?? {})),
        envFallback: false,
      });
      out.fingerprint = fingerprint;
      await this.recordSsoTest('scim', fingerprint, r.ok === true,
        b.reason ?? 'SCIM test connection');
    }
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
        const probe = await probeOidcClientSecret(d.discovery, cfg.oidc_client_id, clientSecret, redirectUri);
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
    let tokenValid: boolean;
    try {
      // The SCIM token is sealed by the integrations vault (9991, v2 envelope;
      // legacy v1 ext:scim envelopes stay readable through the same vault).
      const stored = makeVault(this.config.fileEnc, this.encKey()).decrypt('scim', secretEnc);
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
  /** GET /auth/sso/oidc/sign-in: builds the Entra authorization URL (PKCE, state + nonce in a 10-minute server row). */
  async oidcLogin(ip: string | null, redirectAfter: string, loginHint?: string): Promise<{ url: string; state: string }> {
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
    const { verifier, challenge } = await newPkce();
    const state = newState();
    const nonce = newNonce();
    await this.doorJobExecute(
      Prisma.sql`SELECT sso_state_create(${sha256Hex(state)}::text, ${'oidc'}::text, ${nonce}::text, ${verifier}::text, ${redirectAfter}::text)`,
      'sso_login',
    );
    const hint = (loginHint ?? '').trim().slice(0, 254);
    const url = buildOidcAuthorizationUrl(discovery, {
      clientId: cfg.oidc_client_id,
      redirectUri: `${this.appBaseUrl()}/api/v1/auth/sso/oidc/callback`,
      scope: cfg.oidc_scopes || 'openid profile email', state, nonce,
      codeChallenge: challenge,
    });
    return {
      url: hint && isEmailLike(hint)
        ? `${url}${url.includes('?') ? '&' : '?'}login_hint=${encodeURIComponent(hint)}` : url,
      state,
    };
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
    const fail = (code: SsoErrorCode): { token: null; redirect: string } => ({ token: null, redirect: `/login?sso_error=${code}` });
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
    let verified: Awaited<ReturnType<typeof exchangeOidcCode>>;
    try {
      // strix-ssrf: token_endpoint and jwks_uri come from verified discovery (Entra host-pinned
      // or generic https public) and the library's exchange itself runs over the pinned-HTTPS
      // transport (resolved once, public addresses only, no redirect followed), so DNS
      // rebinding cannot steer the client secret to a private address. The certified library
      // validates the id_token (RS256/JWKS, issuer, audience, expiry, nonce, azp); the tid
      // check reads the GUID from the verified discovery issuer, because a domain tenant
      // entry (contoso.onmicrosoft.com) never equals the token's tid GUID.
      verified = await exchangeOidcCode(discovery, {
        clientId: cfg.oidc_client_id, clientSecret, code, state, nonce,
        codeVerifier,
        redirectUri: `${this.appBaseUrl()}/api/v1/auth/sso/oidc/callback`,
        tenantId: (cfg.oidc_issuer_url ?? '').trim() ? '' : entraIssuerTenant(discovery.issuer),
      });
    } catch {
      return fail('token_failed');
    }
    // UserInfo (when the provider advertises it) must agree on the subject
    // and fills the name/groups the id_token omitted; a failure is a failed
    // sign-in, never a silent skip.
    if (verified.accessToken
      && (discovery.userinfo_endpoint || discovery.metadata.userinfo_endpoint)) {
      try {
        const info = await fetchOidcUserinfo(discovery, verified.accessToken, verified.sub);
        if (!verified.name && typeof info.name === 'string') verified.name = info.name;
        if (verified.groups.length === 0 && Array.isArray(info.groups)) {
          verified.groups = info.groups.filter((g): g is string => typeof g === 'string');
        }
      } catch {
        return fail('token_failed');
      }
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
    try {
      const token = await this.issueSsoSession({
        ip, userAgent, requestId, userId, provider: 'oidc', externalId: verified.sub, audit: null,
      });
      return { token, redirect: redirectAfter };
    } catch (e) {
      if (e instanceof ProblemException && e.code === 'sign_in_paused') return fail('sign_in_paused');
      if (e instanceof ProblemException) return fail('token_failed');
      throw e;
    }
  }

  // ---- LDAP sign-in ----
  /**
   * POST /auth/sso/ldap/sign-in: verifies the password against the directory (search + bind, or direct bind,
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
    let ipWait: number;
    let idWait: number;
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
      await this.doorJobExecute(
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
      try {
        const token = await this.issueSsoSession({
          ip, userAgent, requestId, userId, provider: 'ldap', externalId,
          audit: Prisma.sql`SELECT sso_signin_audit(${userId}::uuid, ${'ldap'}::text, ${externalId}::text, ${'success'}::text, ${''}::text)`,
        });
        return {
          token,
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

  /** GET /auth/sso/saml/sign-in: starts SP-initiated sign-in; the AuthnRequest id is the single-use state (10 minutes, cookie-bound). */
  async samlLogin(ip: string | null, redirectAfter: string, idpId?: string): Promise<{ url: string; state: string }> {
    const wait = await this.limiter.hit(`sso:saml:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    const cfg = await this.settingsForJob('sso_login');
    if (!cfg.enabled || !cfg.saml_enabled) {
      throw problems.forbidden('action_forbidden', 'SAML sign-in is off. A System Admin turns it on in Settings first.');
    }
    let idpSsoUrl = cfg.saml_idp_sso_url;
    let nameIdFormat = cfg.saml_nameid_format || 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress';
    if (idpId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idpId)) {
        throw problems.notFound('SAML identity provider');
      }
      const idp = await this.doorJob(
        Prisma.sql`SELECT saml_idp_for_login(${idpId}::uuid) AS r`, 'sso_login') as Json;
      if (!idp || typeof idp.sso_url !== 'string' || !idp.sso_url || !idp.cert_enc) {
        throw new ProblemException(500, 'internal_error', { detail: 'SAML sign-in is not fully configured.' });
      }
      idpSsoUrl = idp.sso_url;
      if (typeof idp.nameid_format === 'string' && idp.nameid_format) nameIdFormat = idp.nameid_format;
    } else if (!this.samlReady(cfg)) {
      throw new ProblemException(500, 'internal_error', { detail: 'SAML sign-in is not fully configured.' });
    }
    const requestId = newSamlRequestId();
    // Gap 4 (9634): the state is bound to the IdP that started sign-in (null = single-IdP settings).
    await this.doorJobExecute(
      Prisma.sql`SELECT sso_state_create_idp(${sha256Hex(requestId)}::text, ${'saml'}::text, ${requestId}::text, ${'saml'}::text, ${redirectAfter}::text, ${idpId ?? null}::uuid)`,
      'sso_login',
    );
    return {
      state: requestId,
      url: await buildAuthnRedirectUrl({
        idpSsoUrl, requestId, spEntityId: this.samlEntityId(cfg),
        acsUrl: this.samlAcsUrl(cfg),
        nameIdFormat,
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
    const fail = (code: SsoErrorCode): { token: null; redirect: string } =>
      ({ token: null, redirect: `/login?sso_error=${code}` });
    const auditFailure = async (reason: string, identifier: string): Promise<void> => {
      await this.doorJobExecute(
        Prisma.sql`SELECT sso_signin_audit(NULL::uuid, ${'saml'}::text, ${sha256Hex(identifier.toLowerCase())}::text, ${'failure'}::text, ${reason}::text)`,
        'sso_callback',
      ).catch(() => undefined);
    };
    const cfg = await this.settingsForJob('sso_callback');
    if (!cfg.enabled || !cfg.saml_enabled) return fail('sso_off');
    const encoded = typeof body.SAMLResponse === 'string' ? body.SAMLResponse : '';
    if (!encoded || encoded.length > 512_000) { await auditFailure('missing_response', ip ?? 'unknown'); return fail('token_failed'); }
    const xml = Buffer.from(encoded, 'base64').toString('utf8');
    // Gap 4 (9634): the ACS answer is bound to the IdP that started sign-in. The state cookie
    // names that IdP; an answer from another issuer, an unknown issuer, or a disabled IdP is
    // refused before any trust is placed in it. The single-IdP settings answer only a state
    // that started there (saml_idp_id null) with exactly their entity id as issuer.
    if (!stateCookie) { await auditFailure('state_cookie_missing', ip ?? 'unknown'); return fail('invalid_state'); }
    const peeked = await this.doorJob(
      Prisma.sql`SELECT sso_state_peek(${sha256Hex(stateCookie)}::text) AS r`, 'sso_callback') as Json;
    if (!peeked || peeked.provider !== 'saml') {
      await auditFailure('state_replayed_or_expired', ip ?? 'unknown');
      return fail('invalid_state');
    }
    const issuer = (xml.match(/<(?:[A-Za-z0-9_-]+:)?Issuer[^>]*>([^<]+)</)?.[1] ?? '').trim();
    let idp: Json | null = null;
    const boundIdpId = typeof peeked.saml_idp_id === 'string' ? peeked.saml_idp_id : null;
    if (boundIdpId) {
      const found = await this.doorJob(
        Prisma.sql`SELECT saml_idp_for_login(${boundIdpId}::uuid) AS r`, 'sso_callback') as Json;
      if (!found || typeof found.id !== 'string' || found.entity_id !== issuer) {
        await auditFailure('issuer_not_bound_idp', issuer || (ip ?? 'unknown'));
        return fail('token_failed');
      }
      idp = found;
    } else if (!issuer || issuer !== cfg.saml_idp_entity_id || !this.samlReady(cfg)) {
      await auditFailure('issuer_unknown_or_disabled', issuer || (ip ?? 'unknown'));
      return fail('token_failed');
    }
    const certPem = this.secret(
      (idp?.cert_enc as string | null | undefined) ?? cfg.saml_idp_cert_enc, 'sso:saml');
    if (!certPem) return fail('token_failed');
    const expectedIssuer = (idp?.entity_id as string | undefined) ?? cfg.saml_idp_entity_id;
    let assertion;
    try {
      assertion = await verifySamlResponse({
        xml, expectedIssuer, expectedAudience: this.samlEntityId(cfg),
        acsUrl: this.samlAcsUrl(cfg), certificatePem: certPem,
        requireSignedAssertion: idp
          ? idp.require_signed_assertions !== false
          : cfg.saml_require_signed_assertions !== false,
        clockSkewMs: ((idp?.clock_skew_seconds as number | undefined) ?? cfg.saml_clock_skew_seconds ?? 300) * 1000,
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
    if (consumed.provider !== 'saml' || typeof consumed.redirect_after !== 'string'
      || (typeof consumed.saml_idp_id === 'string' ? consumed.saml_idp_id : null) !== boundIdpId) {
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
    const emailAttr = (idp?.email_attribute as string | undefined) || cfg.saml_email_attribute || 'email';
    const nameAttr = (idp?.display_name_attribute as string | undefined) || cfg.saml_display_name_attribute || 'displayName';
    const email = (attr(emailAttr)
      || (assertion.nameId.includes('@') ? assertion.nameId : '')).toLowerCase();
    // Gap 6 (9634): first/last-name attributes compose the display name when no display-name
    // attribute answers.
    const firstAttr = (idp?.first_name_attribute as string | undefined) || 'givenName';
    const lastAttr = (idp?.last_name_attribute as string | undefined) || 'surname';
    const composedName = [attr(firstAttr), attr(lastAttr)].filter(Boolean).join(' ').trim();
    const displayName = attr(nameAttr) || composedName || email.split('@')[0] || assertion.nameId;
    const emailParts = email.split('@');
      const emailDomain = emailParts.length === 2 ? emailParts[1]! : '';
      const emailOk = emailParts.length === 2 && emailParts[0]!.length > 0 && !/\s/.test(email)
        && emailDomain.includes('.') && !emailDomain.startsWith('.') && !emailDomain.endsWith('.');
      if (!emailOk) {
      await auditFailure('no_email', assertion.nameId);
      return fail('not_linked');
    }
    // Gap 7 (9634) domain/JIT semantics, one reading everywhere: allowed_domains names the
    // domains this IdP may provision. With jit_require_allowed_domain on (the default), an
    // answer outside the list is refused outright, and an empty list provisions nobody new.
    // With it off, sign-in and JIT are not domain-bound (the list is then documentation only).
    const domains = ((idp?.allowed_domains as string[] | undefined) ?? cfg.allowed_domains ?? []) as string[];
    const domainListed = domains.length > 0 && domains.includes(email.split('@')[1] ?? '');
    const requireDomain = idp ? idp.jit_require_allowed_domain !== false
      : cfg.saml_jit_require_allowed_domain !== false;
    if (requireDomain && domains.length > 0 && !domainListed) {
      await auditFailure('domain_refused', assertion.nameId);
      return fail('domain_refused');
    }
    const jit = idp ? idp.jit_provision === true
      : cfg.saml_jit_enabled === true || cfg.jit_provision === true;
    const jitAllowed = jit && (!requireDomain || domainListed);
    let linked: Json;
    try {
      linked = await this.doorJob(
        Prisma.sql`SELECT sso_identity_provision_idp(${'saml'}::text, ${assertion.nameId}::text, ${email}::text, ${displayName}::text, ${jitAllowed}::boolean, ${(idp?.id as string | undefined) ?? null}::uuid) AS r`,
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
    const groupSync = idp ? idp.group_sync_enabled === true : cfg.saml_group_sync_enabled === true;
    if (groupSync) {
      const groupsAttr = (idp?.groups_attribute as string | undefined) || cfg.saml_groups_attribute || 'groups';
      const mapping = (idp?.group_mapping as SamlGroupMapping[] | undefined) ?? cfg.saml_group_mapping;
      const groups = mapSamlGroups(
        assertion.attributesAll[groupsAttr] ?? [],
        Array.isArray(mapping) ? mapping : []);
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
    try {
      const token = await this.issueSsoSession({
        ip, userAgent, requestId, userId, provider: 'saml', externalId: assertion.nameId,
        audit: Prisma.sql`SELECT sso_signin_audit(${userId}::uuid, ${'saml'}::text, ${assertion.nameId}::text, ${'success'}::text, ${''}::text)`,
      });
      return { token, redirect: redirectAfter };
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
  /** GET /auth/sso/oidc/sign-out?iss&sid: Entra front-channel logout. The issuer must be this tenant's;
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
    let discovery: OidcDiscovery | null;
    try {
      discovery = await this.discovery(cfg);
    } catch { discovery = null; }
    const endSession = discovery?.end_session_endpoint ?? '';
    await this.doorJob(
      Prisma.sql`SELECT sso_logout_revoke(${'oidc'}::text, ${externalId}::text, ${sid}::text) AS r`, 'sso_verify');
    if (!endSession || !cfg.oidc_client_id) return { url: '/login' };
    const base = this.config.appBaseUrl?.replace(/\/$/, '') ?? '';
    return { url: buildOidcLogoutUrl(discovery!, cfg.oidc_client_id, base ? `${base}/login` : '') };
  }

  /**
   * GET /auth/sso/saml/sign-out (signed-in): SP-initiated single logout. The person's local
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
    // Gap 3 (9634): SLO goes to the IdP the account is linked at, with its SLO URL and NameID
    // format; the single-IdP settings answer only an unscoped link.
    const idpId = typeof rows[0]?.r?.saml_idp_id === 'string' ? rows[0].r.saml_idp_id : null;
    const sloUrl = (typeof rows[0]?.r?.slo_url === 'string' && rows[0].r.slo_url)
      ? rows[0].r.slo_url : cfg.saml_idp_slo_url;
    const nameIdFormat = (typeof rows[0]?.r?.nameid_format === 'string' && rows[0].r.nameid_format)
      ? rows[0].r.nameid_format : cfg.saml_nameid_format;
    if (!cfg.enabled || !cfg.saml_enabled || !sloUrl || !nameId) {
      return { url: '/login' };
    }
    await this.doorJob(
      Prisma.sql`SELECT sso_logout_revoke_idp(${'saml'}::text, ${nameId}::text, ${''}::text, ${idpId}::uuid) AS r`, 'sso_verify');
    return {
      url: await buildSamlLogoutRedirectUrl({
        idpSloUrl: sloUrl, requestId: newSamlRequestId(),
        spEntityId: this.samlEntityId(cfg), nameId,
        nameIdFormat, relayState: '/login',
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
    if (!cfg.enabled || !cfg.saml_enabled || !encoded || encoded.length > 512_000) {
      throw problems.forbidden('action_forbidden', 'SAML single logout is not available.');
    }
    let xml: string;
    try {
      xml = Buffer.from(encoded, 'base64').toString('utf8');
    } catch {
      throw problems.forbidden('action_forbidden', 'The logout request cannot be read.');
    }
    // Gap 3 (9634): the LogoutRequest issuer selects the IdP; an unknown or disabled issuer
    // revokes nothing. The single-IdP settings answer only their own entity id.
    const issuer = (xml.match(/<(?:[A-Za-z0-9_-]+:)?Issuer[^>]*>([^<]+)</)?.[1] ?? '').trim();
    let idp: Json | null = null;
    if (issuer && issuer !== cfg.saml_idp_entity_id) {
      const found = await this.doorJob(
        Prisma.sql`SELECT saml_idp_for_issuer(${issuer}::text) AS r`, 'sso_verify') as Json;
      if (!found || typeof found.id !== 'string') {
        throw problems.forbidden('action_forbidden', 'SAML single logout is not available.');
      }
      idp = found;
    } else if (!issuer || !this.samlReady(cfg)) {
      throw problems.forbidden('action_forbidden', 'SAML single logout is not available.');
    }
    const certPem = this.secret(
      (idp?.cert_enc as string | null | undefined) ?? cfg.saml_idp_cert_enc, 'sso:saml');
    if (!certPem) throw problems.forbidden('action_forbidden', 'SAML single logout is not available.');
    const expectedIssuer = (idp?.entity_id as string | undefined) ?? cfg.saml_idp_entity_id;
    const idpSloUrl = (idp?.slo_url as string | undefined) || cfg.saml_idp_slo_url;
    const base = this.config.appBaseUrl?.replace(/\/$/, '') ?? '';
    let req: Awaited<ReturnType<typeof verifySamlLogoutRequest>>;
    try {
      req = await verifySamlLogoutRequest({
        xml, expectedIssuer,
        sloUrl: base ? `${base}/api/v1/auth/sso/saml/slo` : '', certificatePem: certPem,
      });
    } catch {
      throw problems.forbidden('action_forbidden', 'The logout request signature does not verify.');
    }
    await this.doorJob(
      Prisma.sql`SELECT sso_logout_revoke_idp(${'saml'}::text, ${req.nameId}::text, ${''}::text, ${(idp?.id as string | undefined) ?? null}::uuid) AS r`, 'sso_verify');
    const relay = typeof body.RelayState === 'string' ? body.RelayState.slice(0, 500) : '';
    if (!idpSloUrl) return { html: '<!doctype html><title>Signed out</title><p>Signed out.</p>' };
    const response = buildLogoutResponse({
      idpSloUrl, spEntityId: this.samlEntityId(cfg), inResponseTo: req.requestId,
    });
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
    return {
      html: `<!doctype html><title>Signed out</title><form method="post" action="${esc(idpSloUrl)}">`
        + `<input type="hidden" name="SAMLResponse" value="${esc(response)}" />`
        + (relay ? `<input type="hidden" name="RelayState" value="${esc(relay)}" />` : '')
        + '<noscript><button type="submit">Continue</button></noscript></form>'
        + '<script>document.forms[0].submit()</script>',
    };
  }

  // ---- Identity completion (9633): preset, multiple SAML IdPs, consent linking, Identity page ----

  /** GET /settings/sso/identity: the four Identity panels in one read (preset, OIDC/SAML settings, SP + IdPs, SCIM). */
  /** Central catalogue tab 3 + report rows + mobile status (packages 10/57). */
  async catalogue(): Promise<Json> {
    await this.access.requireAdmin('settings', 'view');
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT sso_report_json() AS r`);
    const report = rows[0]?.r ?? {};
    const states = (report.states ?? {}) as Record<string, { enabled?: boolean; deadLetters?: number }>;
    return { tab: 3, tab_key: 'identity_security',
      tab_label_en: 'Identity & security', tab_label_ar: 'الهوية والأمن',
      packages: SSO_CATALOG, report_rows: ssoReportRows(states),
      mobile_status: ssoMobileStatus(states, 'en'), mobile_status_ar: ssoMobileStatus(states, 'ar'),
      report };
  }

  /** Inbound identity row: custom field map + FK links + conflict policy,
   * applied through the database door on the one outbox. */
  async inboundApply(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const b = parse(z.object({
      reason: z.string().trim().min(3).max(500),
      protocol: z.enum(['oidc', 'saml', 'ldap', 'entra', 'radius', 'tacacs']),
      external_id: z.string().trim().min(1).max(200),
      row: z.record(z.string().max(80), z.unknown()),
      field_map: z.array(z.object({
        source: z.string().trim().min(1).max(200), target: z.string().trim().min(1).max(120),
        required: z.boolean().optional(), transform: z.enum(['trim', 'lower', 'upper']).optional(),
        fk_entity: z.string().trim().min(1).max(80).optional(),
        default_value: z.unknown().optional(),
      }).strict()).min(1).max(100),
      conflict_policy: z.enum(['manual', 'external_wins', 'local_wins', 'newest_wins']).default('manual'),
      local: z.record(z.string().max(80), z.unknown()).nullable().optional(),
      provider_updated_at: z.string().datetime().nullable().optional(),
      local_updated_at: z.string().datetime().nullable().optional(),
      fk_links: z.record(z.string().max(80), z.record(z.string().max(200), z.string().max(200))).default({}),
      user_id: z.string().uuid().nullable().optional(),
      attempt: z.number().int().min(1).max(100).default(1),
    }).strict(), raw);
    const { mapped, warnings, error } = mapSsoInboundRow(b.field_map, b.row,
      (entity, externalId) => b.fk_links[entity]?.[externalId] ?? null);
    if (error) throw problems.validation([{ path: '/field_map', code: 'invalid', message: error }]);
    const status = ssoConflictDecision(b.conflict_policy, {
      local: b.local ?? null,
      provider_updated_at: b.provider_updated_at ?? null,
      local_updated_at: b.local_updated_at ?? null,
    }, mapped);
    // A conflict retries on the one automation_event_outbox, then dead-letters.
    const retry = ssoRetryDecision({ attempt: b.attempt, retryable: status === 'conflict' });
    const outboxStatus = status === 'conflict'
      ? (retry.action === 'retry' ? 'pending' : 'dead') : 'done';
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`
      SELECT sso_inbound_apply(${b.protocol}::text, ${b.external_id}::text,
        ${JSON.stringify(mapped)}::jsonb, ${b.conflict_policy}::text,
        ${status}::text, ${outboxStatus}::text, ${retry.delaySeconds}::int,
        ${b.attempt}::int, ${b.user_id ?? null}::uuid, ${b.reason}::text) AS r`);
    return { ...(rows[0]?.r ?? {}), mapped, warnings };
  }

  async identityState(): Promise<Json> {
    await this.access.requireAdmin('settings', 'view');
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT sso_identity_state() AS r`);
    return { ...(rows[0]?.r ?? {}), redirect_uris: this.redirectUris() };
  }

  /** GET /settings/m365-sso: the Microsoft 365 / Entra ID preset (record of tenant + carrier choices). */
  async m365Get(): Promise<Json> {
    await this.access.requireAdmin('settings', 'view');
    const rows = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT m365_sso_state() AS r`);
    return rows[0]?.r ?? {};
  }

  /** PUT /settings/m365-sso: System Admin, reason, step-up, If-Match; merges into the full SSO settings. */
  async m365Set(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(z.object({
      config: z.object({
        enabled: z.boolean(), tenant_id: tenantId, issuer_template: z.string().trim().max(300),
        oidc_enabled: z.boolean(), saml_enabled: z.boolean(), scim_enabled: z.boolean(),
        jit_provision: z.boolean(), allowed_domains: z.array(domain).max(50),
      }).strict(),
      reason,
    }).strict(), raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    // Package 10 gate on the preset door too: enabling OIDC/SAML here needs
    // the same fresh recorded Test Connection for the exact fingerprint.
    if (b.config.enabled && (b.config.oidc_enabled || b.config.saml_enabled)) {
      const stored = await this.settingsForActor();
      const merged: SsoStored = {
        ...stored, tenant_id: b.config.tenant_id,
      } as SsoStored;
      const checks: Array<['oidc' | 'saml', boolean, boolean]> = [
        ['oidc', b.config.oidc_enabled, stored.enabled && stored.oidc_enabled],
        ['saml', b.config.saml_enabled, stored.enabled && stored.saml_enabled],
      ];
      for (const [protocol, on, wasOn] of checks) {
        if (!on) continue;
        const gate = this.gateConfig(protocol, merged, true);
        const before = this.gateConfig(protocol, stored, true);
        if (wasOn && ssoFingerprint(gate) === ssoFingerprint(before)) continue;
        const last = await this.lastSsoTest(protocol);
        const verdict = ssoActivationVerdict({
          cfg: gate, testedFingerprint: last.fingerprint, testOk: last.ok,
        });
        if (!verdict.allowed) {
          throw new ProblemException(422, 'validation_failed', {
            detail: `${protocol.toUpperCase()} activation refused (${verdict.reason}): save off, run Test Connection on the exact configuration, then enable.`,
          });
        }
      }
    }
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT admin_set_m365_sso(${JSON.stringify(b.config)}::jsonb, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]?.r ?? {};
  }

  /** GET /settings/integrations/saml: the SP half plus every configured IdP (certificate never returned). */
  async samlOverview(): Promise<Json> {
    await this.access.requireAdmin('settings', 'view');
    const sp = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT saml_sp_json() AS r`);
    const items = await this.doorSvc.doorRows<{ r: Json }>(Prisma.sql`SELECT saml_idps_json() AS r`);
    return { sp: sp[0]?.r ?? {}, items: (items[0]?.r ?? {}).items ?? [] };
  }

  /** PUT /settings/integrations/saml/sp: SP entity id, ACS URL and the SAML switch. */
  async samlSpSet(auth: AuthContext, ifMatch: string | undefined, raw: unknown): Promise<Json> {
    const b = parse(z.object({
      entity_id: z.string().trim().max(500), acs_url: httpsUrl, enabled: z.boolean(), reason,
    }).strict(), raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT admin_set_saml_sp(${b.entity_id}::text, ${b.acs_url}::text, ${b.enabled}::boolean, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]?.r ?? {};
  }

  /** PUT /settings/integrations/saml/idps/:id ('new' creates): one IdP with complete settings. The
   *  certificate is write-only (sealed here); metadata XML/URL import fills entity, URLs and certificate. */
  async samlIdpSave(auth: AuthContext, ifMatch: string | undefined, id: string, raw: unknown): Promise<Json> {
    const b = parse(z.object({
      label: z.string().trim().min(1).max(120),
      label_ar: z.string().trim().max(120).optional(),
      sort_order: z.number().int().min(-10000).max(10000).optional(),
      entity_id: z.string().trim().min(1).max(500),
      sso_url: httpsUrl, slo_url: httpsUrl.optional(), certificate: z.string().min(100).max(8000).optional(),
      clear_cert: z.boolean().optional(), nameid_format: nameidFormat,
      email_attribute: samlAttrName, display_name_attribute: samlAttrName, groups_attribute: samlAttrName,
      group_sync_enabled: z.boolean().optional(),
      group_mapping: z.array(z.object({
        idp_group: z.string().trim().min(1).max(200), local_group: z.string().trim().min(1).max(200),
      }).strict()).max(100).optional(),
      jit_provision: z.boolean(), jit_require_allowed_domain: z.boolean().optional(),
      enforce_sso: z.boolean(), allowed_domains: z.array(domain).max(20), enabled: z.boolean(),
      require_signed_assertions: z.boolean().optional(),
      clock_skew_seconds: z.number().int().min(0).max(900).optional(),
      metadata_url: httpsUrl.optional(), metadata_xml: z.string().max(200_000).optional(),
      import_from_metadata_url: z.boolean().optional(),
      button_text_en: z.string().trim().min(1).max(100).optional(),
      button_text_ar: z.string().trim().min(1).max(100).optional(),
      first_name_attribute: samlAttrName.optional(), last_name_attribute: samlAttrName.optional(),
      reason,
    }).strict(), raw);
    await this.access.requireAdmin('settings', 'edit');
    // Creating an IdP has no prior version to match; editing one requires If-Match.
    const etag = id === 'new' ? null : parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const { reason: rsn, certificate, metadata_xml, import_from_metadata_url, ...rest } = b;
    const body: Json = { ...rest, slo_url: b.slo_url ?? '', metadata_url: b.metadata_url ?? '' };
    let xml = metadata_xml;
    if (import_from_metadata_url === true) {
      const url = (b.metadata_url ?? '').trim();
      if (!url) throw new ProblemException(422, 'validation_failed', { detail: 'Enter the IdP metadata URL first, then import from it.' });
      xml = await fetchIdpMetadata(url);
    }
    if (xml !== undefined && xml.trim() !== '') {
      let meta;
      try { meta = parseIdpMetadata(xml); } catch {
        throw new ProblemException(422, 'validation_failed', { detail: 'The IdP metadata XML cannot be read: an EntityDescriptor with an IDPSSODescriptor, a SingleSignOnService and a signing certificate is needed.' });
      }
      body.metadata_xml = xml.trim();
      body.entity_id = meta.entityId;
      body.sso_url = meta.ssoUrl;
      if (meta.sloUrl) body.slo_url = meta.sloUrl;
      body.cert_enc = encryptSecret(this.encKey(), 'sso:saml', Buffer.from(meta.certificatePem, 'utf8'));
      Object.assign(body, certInfo(meta.certificatePem));
    } else if (xml !== undefined) {
      body.metadata_xml = '';
    }
    if (certificate !== undefined) {
      try { new X509Certificate(certificate); } catch {
        throw new ProblemException(422, 'validation_failed', { detail: 'The IdP signing certificate is not a readable X.509 certificate (PEM).' });
      }
      body.cert_enc = encryptSecret(this.encKey(), 'sso:saml', Buffer.from(certificate, 'utf8'));
      Object.assign(body, certInfo(certificate));
    }
    if (b.clear_cert === true && certificate === undefined && !(xml !== undefined && xml.trim() !== '')) {
      body.cert_fingerprint = '';
      body.cert_expires_at = '';
    }
    // Package 10 gate: enabling one IdP needs a fresh recorded Test
    // Connection for its exact fingerprint (samlIdpTest records it). An
    // already-enabled IdP saved unchanged needs no fresh test.
    if (b.enabled) {
      let certEnc = body.cert_enc ? String(body.cert_enc) : '';
      let storedCertExpiresAt = '';
      let unchangedEnabled = false;
      if (id !== 'new') {
        const cur = await this.doorSvc.doorRows<{ r: Json }>(
          Prisma.sql`SELECT saml_idp_for_test(${id}::uuid) AS r`);
        const curIdp = cur[0]?.r ?? {};
        if (!certEnc && curIdp.cert_enc) certEnc = String(curIdp.cert_enc);
        storedCertExpiresAt = String(curIdp.cert_expires_at ?? '');
        unchangedEnabled = curIdp.enabled === true && !body.cert_enc
          && String(curIdp.sso_url ?? '') === String(body.sso_url ?? '')
          && String(curIdp.entity_id ?? '') === String(body.entity_id ?? '');
      }
      if (!unchangedEnabled) {
        const gate: SsoGateConfig = {
          protocol: 'saml', enabled: true,
          endpoint: String(body.sso_url ?? ''), clientId: String(body.entity_id ?? ''),
          secretSealed: Boolean(certEnc),
          secretDigest: certEnc ? sha256Hex(certEnc) : '',
          envFallback: false,
          certificateExpiresAt: String(body.cert_expires_at ?? '') || storedCertExpiresAt || null,
        };
        const last = await this.lastSsoTest('saml');
        const verdict = ssoActivationVerdict({
          cfg: gate, testedFingerprint: last.fingerprint, testOk: last.ok,
        });
        if (!verdict.allowed) {
          throw new ProblemException(422, 'validation_failed', {
            detail: `SAML IdP activation refused (${verdict.reason}): save the IdP off, run its Test Connection on the exact configuration, then enable.`,
          });
        }
      }
    }
    const idpId = id === 'new' ? null : id;
    if (idpId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idpId)) {
      throw problems.notFound('SAML identity provider');
    }
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT saml_idp_save(${idpId}::uuid, ${JSON.stringify(body)}::jsonb, ${rsn}::text, ${etag}::int) AS r`);
    return rows[0]?.r ?? {};
  }

  /** DELETE /settings/integrations/saml/idps/:id: refused while accounts link to the IdP. */
  async samlIdpDelete(auth: AuthContext, ifMatch: string | undefined, id: string, raw: unknown): Promise<Json> {
    if (!UUID_RE.test(id)) throw problems.notFound('SAML identity provider');
    const b = parse(z.object({ reason }).strict(), raw);
    await this.access.requireAdmin('settings', 'edit');
    const etag = parseIfMatch(ifMatch);
    await this.stepUp.require(auth);
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT saml_idp_delete(${id}::uuid, ${b.reason}::text, ${etag}::int) AS r`);
    return rows[0]?.r ?? {};
  }

  /** POST /settings/integrations/saml/idps/:id/test-connection (9634 gap 2): a System Admin
   *  tests one IdP on its saved data, disabled included, before activation: certificate
   *  readable and unexpired (fingerprint/expiry reported), metadata URL drift, and the SSO/SLO
   *  endpoints answering live. The structured result is audited like the carrier tests. */
  async samlIdpTest(auth: AuthContext, id: string): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    if (!UUID_RE.test(id)) throw problems.notFound('SAML identity provider');
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT saml_idp_for_test(${id}::uuid) AS r`);
    const idp = rows[0]?.r;
    if (!idp || typeof idp.id !== 'string') throw problems.notFound('SAML identity provider');
    const label = String(idp.label ?? '');
    const finish = async (r: Json): Promise<Json> => {
      const fingerprint = ssoFingerprint({
        protocol: 'saml', enabled: true,
        endpoint: String(idp.sso_url ?? ''), clientId: String(idp.entity_id ?? ''),
        secretSealed: Boolean(idp.cert_enc),
        secretDigest: idp.cert_enc ? sha256Hex(String(idp.cert_enc)) : '',
        envFallback: false,
        certificateExpiresAt: String(idp.cert_expires_at ?? '') || null,
      });
      const out: Json = { provider: 'saml', idp_id: id, label, ...r, fingerprint, checked_at: new Date().toISOString() };
      await this.recordSsoTest('saml', fingerprint, r.ok === true, 'SAML IdP test connection');
      try {
        await this.doorSvc.doorRows(Prisma.sql`SELECT sso_test_audit(${'saml'}::text, ${r.ok === true}::boolean, ${String(r.detail ?? '').slice(0, 500)}::text) AS r`);
      } catch { /* the recorded result never blocks the answer */ }
      return out;
    };
    const missing = [
      ...(idp.sso_url ? [] : ['IdP SSO URL']),
      ...(idp.entity_id ? [] : ['IdP entity id']),
      ...(idp.cert_enc ? [] : ['IdP signing certificate']),
    ];
    if (missing.length > 0) {
      return finish({ ok: false, detail: `${label} is not fully configured: missing ${missing.join(', ')}. Paste the IdP metadata XML or fill it in.` });
    }
    const certPem = this.secret(idp.cert_enc as string, 'sso:saml') ?? '';
    let info: { cert_fingerprint: string; cert_expires_at: string };
    try {
      info = certInfo(certPem);
    } catch {
      return finish({ ok: false, detail: `The stored signing certificate of ${label} cannot be read. Import the IdP metadata again.` });
    }
    if (new Date(info.cert_expires_at).getTime() <= Date.now()) {
      return finish({ ok: false, ...info, detail: `The signing certificate of ${label} expired on ${info.cert_expires_at}. Import the current IdP metadata.` });
    }
    const certDetail = `certificate valid until ${info.cert_expires_at}, fingerprint ${info.cert_fingerprint.slice(0, 16)}…`;
    if (typeof idp.metadata_url === 'string' && idp.metadata_url) {
      try {
        const meta = parseIdpMetadata(await fetchIdpMetadata(idp.metadata_url));
        const drift = meta.entityId !== idp.entity_id || meta.ssoUrl !== idp.sso_url
          || certInfo(meta.certificatePem).cert_fingerprint !== info.cert_fingerprint;
        return finish({ ok: !drift, ...info, detail: drift
          ? `The metadata URL of ${label} answers, but its entity id, SSO URL or certificate differs from the saved settings. Import from the metadata URL to refresh them.`
          : `The metadata URL of ${label} answers and matches the saved settings; ${certDetail}.` });
      } catch (e) {
        return finish({ ok: false, ...info, detail: e instanceof Error ? e.message : `The metadata URL of ${label} cannot be reached.` });
      }
    }
    const ssoProbe = await probeIdpEndpoint(String(idp.sso_url));
    if (!ssoProbe.ok) {
      return finish({ ok: false, code: 'idp_unreachable', ...info, detail: `The SSO URL of ${label} cannot be reached (${ssoProbe.detail}). Check the address from the IdP metadata, then test again.` });
    }
    if (typeof idp.slo_url === 'string' && idp.slo_url) {
      const sloProbe = await probeIdpEndpoint(idp.slo_url);
      if (!sloProbe.ok) {
        return finish({ ok: false, code: 'idp_unreachable', ...info, detail: `The single-logout URL of ${label} cannot be reached (${sloProbe.detail}). Check it against the IdP metadata, then test again.` });
      }
    }
    return finish({ ok: true, code: 'ok', ...info,
      detail: `${label} is complete, its SSO endpoint answers live (${ssoProbe.detail}); ${certDetail}.`
        + (idp.enabled === true ? '' : ' This provider is still disabled; enable it to let people sign in.') });
  }

  /** GET /auth/saml/providers: enabled IdPs for the sign-in page (label + login address only). */
  async samlProviders(ip: string | null): Promise<Json> {
    const wait = await this.limiter.hit(`sso:saml:ip:${ip ?? 'unknown'}`, SSO_PUBLIC_LIMIT);
    if (wait) throw problems.rateLimited(wait);
    return this.doorJob(Prisma.sql`SELECT saml_idps_public_json() AS r`, 'sso_verify');
  }

  /** PUT /settings/sso/users/:user_id/link: a System Admin allows (or withdraws) the one-time consent
   *  for an existing account to link at its next SSO sign-in. Step-up, reason, audited in the door. */
  async linkAllow(auth: AuthContext, userId: string, raw: unknown): Promise<Json> {
    if (!UUID_RE.test(userId)) throw problems.notFound('user');
    const b = parse(z.object({
      provider: z.enum(['oidc', 'saml', 'ldap']), allow: z.boolean(), reason,
    }).strict(), raw);
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT admin_allow_sso_link(${userId}::uuid, ${b.provider}::text, ${b.allow}::boolean, ${b.reason}::text) AS r`);
    return rows[0]?.r ?? {};
  }

  /** GET /settings/sso/users/:user_id/link: consent flags and current links of one account. */
  async linkState(userId: string): Promise<Json> {
    if (!UUID_RE.test(userId)) throw problems.notFound('user');
    await this.access.requireAdmin('settings', 'view');
    const rows = await this.doorSvc.doorRows<{ r: Json }>(
      Prisma.sql`SELECT sso_link_state(${userId}::uuid) AS r`);
    return rows[0]?.r ?? {};
  }

}

/**
 * Live reachability of one IdP endpoint (SAML SSO/SLO) when no metadata URL is configured:
 * https only, resolved once, connected only to the checked public addresses, no redirect
 * followed, 10 seconds. The body is discarded; the status alone is the proof.
 */
async function probeIdpEndpoint(url: string): Promise<{ ok: boolean; detail: string }> {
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
async function fetchIdpMetadata(url: string): Promise<string> {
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
