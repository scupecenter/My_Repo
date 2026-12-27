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
import { applyContext, jobContext, UA_MAX } from '../common/context';
import { checkDiscovery, fetchDiscovery, newNonce, newPkce, newState, verifyIdToken } from './oidc';
import type { OidcDiscovery } from './oidc';
import { ldapAuthenticate, ldapBindTest } from './ldap';
import { buildAuthnRedirectUrl, buildSpMetadata, mapSamlGroups, newSamlRequestId, parseIdpMetadata, verifySamlResponse } from './saml';
import type { SamlGroupMapping } from './saml';
import { X509Certificate } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { loginLimits } from '../common/ops-limits';
import { createSocket } from 'node:dgram';
import { connect as netConnect } from 'node:net';
import { ssoActivationVerdict, ssoFingerprint, type SsoGateConfig } from './sso-activation-gate';
import {
  aaaActivationVerdict, aaaAuditEvent, aaaConfigProblems, aaaFingerprint, AAA_CONNECTOR_REGISTRATION,
  buildRadiusAccessRequest, buildTacacsAuthenStart, parseTacacsReply,
  verifyRadiusResponse, type AaaConfig,
} from './radius-tacacs';

type Json = Record<string, unknown>;

const SSO_PUBLIC_LIMIT = 120;
export const SSO_STATE_COOKIE = 'sham_sso_state';
/** The SAML AuthnRequest cookie: the ACS is a cross-site form post from the IdP, so it needs SameSite=None (with Secure) in production. */
export const SAML_STATE_COOKIE = 'sham_saml_state';
/** One integration engine: SSO registers in the connector registry (#3862, kind sso, identity-owned);
 *  SCIM provisioning stays the ext-integrations kind scim (ext_enabled/ext_require_enabled), and this
 *  carrier only adds the group side over the same doors — no second SCIM config or token store. */
export { SSO_CONNECTOR_REGISTRATION } from './sso-activation-gate';
export { AAA_CONNECTOR_REGISTRATION } from './radius-tacacs';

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
const ssoDeleteBody = z.object({ reason }).strict();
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
  saml_jit_enabled: boolean;
  saml_jit_require_allowed_domain: boolean;
  saml_button_text_en: string;
  saml_button_text_ar: string;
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
 * provisioning off by default, local sign-in stays the fallback), the SAML 2.0 carrier (SP-initiated redirect,
 * signed-assertion ACS validation, metadata URL/XML import, attribute + group mapping, SAML JIT provisioning,
 * replay refusal), and the test-connection checks. Secrets are stored only as the AES-256-GCM envelopes made with the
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
    const { reason, client_secret, saml_idp_cert, clear_client_secret, clear_saml_cert, ldap_bind_password, clear_ldap_bind_password,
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
    // Package 10 gate: enabling a protocol, or changing it while enabled,
    // needs a fresh recorded Test Connection for the exact fingerprint.
    if (b.enabled) {
      const stored = await this.settingsForActor();
      const merged: SsoStored = { ...stored, ...(body as Partial<SsoStored>) } as SsoStored;
      if (body.oidc_client_secret_enc) merged.oidc_client_secret_enc = String(body.oidc_client_secret_enc);
      if (body.saml_idp_cert_enc) merged.saml_idp_cert_enc = String(body.saml_idp_cert_enc);
      if (body.ldap_bind_password_enc) merged.ldap_bind_password_enc = String(body.ldap_bind_password_enc);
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
        if (!verdict.allowed) {
          throw new ProblemException(422, 'validation_failed', {
            detail: `${protocol.toUpperCase()} activation refused (${verdict.reason}): save off, run Test Connection on the exact configuration, then enable.`,
          });
        }
      }
    }
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT admin_set_sso_settings(${JSON.stringify(body)}::jsonb, ${reason}::text, ${etag}::int) AS r`);
    return { ...(rows[0]?.r ?? {}), redirect_uris: this.redirectUris() };
  }


  /** Gate shape for one SSO protocol from the stored configuration; no secret value inside. */
  private gateConfig(protocol: 'oidc' | 'saml' | 'ldap', cfg: SsoStored, enabled: boolean): SsoGateConfig {
    if (protocol === 'oidc') return {
      protocol, enabled, endpoint: cfg.tenant_id ? `https://login.microsoftonline.com/${cfg.tenant_id}` : '',
      clientId: cfg.oidc_client_id ?? '', secretSealed: Boolean(cfg.oidc_client_secret_enc),
      secretDigest: cfg.oidc_client_secret_enc ? sha256Hex(cfg.oidc_client_secret_enc) : '',
      envFallback: false, certificateExpiresAt: null,
    };
    if (protocol === 'saml') {
      let expires: string | null = null;
      const pem = cfg.saml_idp_cert_enc ? this.secret(cfg.saml_idp_cert_enc, 'sso:saml') : null;
      if (pem) { try { expires = new Date(new X509Certificate(pem).validTo).toISOString(); } catch { expires = 'invalid'; } }
      return {
        protocol, enabled, endpoint: cfg.saml_idp_sso_url ?? '', clientId: cfg.saml_idp_entity_id ?? '',
        secretSealed: Boolean(cfg.saml_idp_cert_enc),
        secretDigest: cfg.saml_idp_cert_enc ? sha256Hex(cfg.saml_idp_cert_enc) : '',
        envFallback: false, certificateExpiresAt: expires,
      };
    }
    return {
      protocol, enabled, endpoint: cfg.ldap_url ?? '', clientId: cfg.ldap_bind_dn ?? '',
      secretSealed: Boolean(cfg.ldap_bind_password_enc) || !cfg.ldap_bind_dn,
      secretDigest: cfg.ldap_bind_password_enc ? sha256Hex(cfg.ldap_bind_password_enc) : '',
      envFallback: false, certificateExpiresAt: null,
    };
  }

  private async recordSsoTest(protocol: string, fingerprint: string, ok: boolean, reasonText: string): Promise<void> {
    await this.db.tx.$queryRaw(Prisma.sql`SELECT sso_record_test(${protocol}::text, ${fingerprint}::text, ${ok}::boolean, ${reasonText}::text) AS r`);
  }

  private async lastSsoTest(protocol: string): Promise<{ fingerprint: string | null; ok: boolean }> {
    const rows = await this.db.tx.$queryRaw<{ r: { fingerprint?: string; ok?: boolean; at?: string } | null }[]>(
      Prisma.sql`SELECT sso_last_test(${protocol}::text) AS r`);
    const t = rows[0]?.r;
    const fresh = Boolean(t?.at && Date.now() - Date.parse(t.at) < 24 * 3600 * 1000);
    return { fingerprint: fresh ? (t?.fingerprint ?? null) : null, ok: t?.ok === true };
  }

  /** DELETE /settings/sso: complete delete — configuration, sealed secrets,
   * identity links, states, proofs and group links; users/groups/audit stay. */
  async deleteSso(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const b = parse(ssoDeleteBody, raw);
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
      Prisma.sql`SELECT sso_config_delete(${b.reason}::text) AS r`);
    return rows[0]?.r ?? {};
  }

  // ---- RADIUS / TACACS+ (package 57) ----
  async aaaConfig(): Promise<Json> {
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(Prisma.sql`SELECT aaa_config_json() AS r`);
    return { ...(rows[0]?.r ?? {}), catalog: AAA_CONNECTOR_REGISTRATION };
  }

  async saveAaa(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const b = parse(aaaSaveBody, raw);
    const payload: Json = {
      protocol: b.protocol, enabled: b.enabled, host: b.host,
      port: b.port ?? (b.protocol === 'radius' ? 1812 : 49), allowlist: b.allowlist,
    };
    if (b.secret) payload.secret_enc = encryptSecret(this.encKey(), `aaa:${b.protocol}`, Buffer.from(b.secret, 'utf8'));
    else if (b.clear_secret) payload.secret_enc = null;
    if (b.enabled) {
      const storedRows = await this.db.tx.$queryRaw<{ r: Json }[]>(
        Prisma.sql`SELECT aaa_config_for_test(${b.protocol}::text) AS r`);
      const envelope = b.secret ? String(payload.secret_enc)
        : b.clear_secret ? null : (storedRows[0]?.r?.secret_enc as string | undefined) ?? null;
      const cfg: AaaConfig = {
        protocol: b.protocol, host: b.host, port: Number(payload.port),
        secretSealed: Boolean(envelope),
        secretDigest: envelope ? sha256Hex(envelope) : '',
        enabled: true, timeoutMs: 5000,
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
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
      Prisma.sql`SELECT aaa_config_save(${JSON.stringify(payload)}::jsonb, ${b.reason}::text) AS r`);
    return rows[0]?.r ?? {};
  }

  async deleteAaa(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    await this.stepUp.require(auth);
    const b = parse(aaaDeleteBody, raw);
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
      Prisma.sql`SELECT aaa_config_delete(${b.protocol}::text, ${b.reason}::text) AS r`);
    return rows[0]?.r ?? {};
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
    const rows = await this.db.tx.$queryRaw<{ r: Json }[]>(
      Prisma.sql`SELECT aaa_config_for_test(${b.protocol}::text) AS r`);
    const stored = rows[0]?.r ?? {};
    const cfg: AaaConfig = {
      protocol: b.protocol, host: String(stored.host ?? ''),
      port: Number(stored.port ?? (b.protocol === 'radius' ? 1812 : 49)),
      secretSealed: Boolean(stored.secret_enc),
      secretDigest: stored.secret_enc ? sha256Hex(String(stored.secret_enc)) : '',
      enabled: stored.enabled === true, timeoutMs: 5000,
    };
    const allowlist = Array.isArray(stored.allowlist) ? stored.allowlist.map(String) : [];
    const fingerprint = aaaFingerprint(cfg);
    const problems = aaaConfigProblems(cfg, allowlist);
    let ok = false;
    let detail = problems.length ? `Configuration refused (${problems[0]}).` : '';
    if (!problems.length) {
      const secret = this.secret(String(stored.secret_enc), `aaa:${b.protocol}`) ?? '';
      try {
        ok = b.protocol === 'radius'
          ? await this.radiusProbe(cfg, secret, b.username, b.password)
          : await this.tacacsProbe(cfg, secret, b.username, b.password);
        detail = ok ? 'The AAA server accepted the test credentials.'
          : 'The AAA server answered and rejected the test credentials (secret and host verified).';
        // A verified reject still proves host+secret reachability for activation.
        ok = true;
      } catch (e) {
        detail = e instanceof Error ? e.message.slice(0, 200) : 'The AAA server could not be reached.';
      }
    }
    await this.recordSsoTest(b.protocol, fingerprint, ok, b.reason);
    return { ok, protocol: b.protocol, fingerprint, detail, audit: aaaAuditEvent(cfg, b.username, ok) };
  }

  private radiusProbe(cfg: AaaConfig, secret: string, username: string, password: string): Promise<boolean> {
    const req = buildRadiusAccessRequest({ username, password, secret, nasIdentifier: 'sham' });
    return new Promise<boolean>((resolve, reject) => {
      const socket = createSocket('udp4');
      const timer = setTimeout(() => { socket.close(); reject(new Error('RADIUS server timed out')); }, cfg.timeoutMs);
      socket.on('error', (e) => { clearTimeout(timer); socket.close(); reject(e); });
      socket.on('message', (msg) => {
        clearTimeout(timer); socket.close();
        const code = verifyRadiusResponse(msg, req.authenticator, secret, req.identifier);
        if (code === null) reject(new Error('RADIUS response authenticator invalid'));
        else resolve(code === 2);
      });
      socket.send(req.packet, cfg.port, cfg.host, (e) => {
        if (e) { clearTimeout(timer); socket.close(); reject(e); }
      });
    });
  }

  private tacacsProbe(cfg: AaaConfig, secret: string, username: string, password: string): Promise<boolean> {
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
      saml_available: true,
      saml_login_url: on && cfg.saml_enabled === true ? '/api/v1/auth/sso/saml/login' : null,
      saml_button_text_en: cfg.saml_button_text_en || 'Sign in with SAML',
      saml_button_text_ar: cfg.saml_button_text_ar || 'تسجيل الدخول عبر SAML',
      oidc_login_url: on && cfg.oidc_enabled === true ? '/api/v1/auth/sso/oidc/login' : null,
      ldap_login_url: on && cfg.ldap_enabled === true ? '/api/v1/auth/sso/ldap/login' : null,
    };
  }

  /** POST /settings/sso/test-connection: a System Admin checks one carrier without changing anything. */
  async testConnection(auth: AuthContext, raw: unknown): Promise<Json> {
    const out = await this.testConnectionInner(auth, raw);
    const b = parse(testBody, raw);
    if (b.provider !== 'scim') {
      const cfg = await this.settingsForActor();
      const fingerprint = ssoFingerprint(this.gateConfig(b.provider, cfg, true));
      await this.recordSsoTest(b.provider, fingerprint, out.ok === true,
        b.reason ?? 'SSO test connection');
      return { ...out, fingerprint };
    }
    return out;
  }

  private async testConnectionInner(auth: AuthContext, raw: unknown): Promise<Json> {
    await this.access.requireAdmin('settings', 'edit');
    const b = parse(testBody, raw);
    if (b.provider === 'oidc') {
      const cfg = await this.settingsForActor();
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
      return { provider: 'saml', ok: true, metadata_url: this.redirectUris()?.saml_metadata ?? null,
        detail: `The SAML settings are complete; ${certDetail}.` };
    }
    if (b.provider === 'ldap') {
      const cfg = await this.settingsForActor();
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
    return buildSpMetadata(this.samlEntityId(cfg), acs,
      cfg.saml_nameid_format || 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
      cfg.saml_require_signed_assertions !== false);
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
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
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
      const created = await this.db.client.$transaction(async (tx) => {
        await applyContext(tx, { ...ctx, userId });
        await tx.$executeRaw`SELECT auth_sso_result(${userId}::uuid, ${'saml'}::text, ${assertion.nameId}::text)`;
        return this.db.runIn(tx, async () => {
          const blocked = await tx.$queryRaw<{ b: boolean }[]>`SELECT signin_block_refused() AS b`;
          if (blocked[0]?.b === true) {
            throw problems.forbidden('sign_in_paused', 'Sign-ins are paused for maintenance. A System Admin can still sign in.');
          }
          const session = await this.sessions.createSso(userId, ip, userAgent);
          await tx.$executeRaw`SELECT sso_signin_audit(${userId}::uuid, ${'saml'}::text, ${assertion.nameId}::text, ${'success'}::text, ${''}::text)`;
          return session;
        });
      });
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

}

/** True for loopback/private/link-local/reserved addresses (the metadata URL must never reach the inside network). */
function isPrivateAddress(address: string): boolean {
  const a = address.toLowerCase();
  if (a === '::1' || a.startsWith('fe80:') || a.startsWith('fc') || a.startsWith('fd') || a === '::') return true;
  const parts = a.replace(/^::ffff:/, '').split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
  const [x, y] = parts as [number, number, number, number];
  return x === 0 || x === 10 || x === 127 || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31)
    || (x === 192 && y === 168) || (x === 100 && y >= 64 && y <= 127) || x >= 224;
}

/**
 * Fetches IdP metadata from the admin-configured URL: https only, the host must resolve only to public
 * addresses, no redirects, 10 seconds, 512 KB. (DNS is checked before the fetch; a rebinding race between the
 * check and the connect remains a known residual, so the URL stays an admin-only, step-up-guarded setting.)
 */
export async function fetchIdpMetadata(url: string): Promise<string> {
  let parsed: URL;
  try { parsed = new URL(url); } catch {
    throw new ProblemException(422, 'validation_failed', { detail: 'The IdP metadata URL is not a valid URL.' });
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new ProblemException(422, 'validation_failed', { detail: 'The IdP metadata URL must be an https URL without a user name or password.' });
  }
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new ProblemException(422, 'validation_failed', { detail: 'The IdP metadata URL must be a public https address.' });
  }
  let addresses: Array<{ address: string }>;
  try { addresses = await lookup(host, { all: true }); } catch {
    throw new ProblemException(502, 'internal_error', { detail: 'The IdP metadata host cannot be resolved.' });
  }
  if (addresses.length === 0 || addresses.some((a) => isPrivateAddress(a.address))) {
    throw new ProblemException(422, 'validation_failed', { detail: 'The IdP metadata URL resolves to a private address and is refused.' });
  }
  let res: Response;
  try {
    res = await fetch(parsed, { signal: AbortSignal.timeout(10_000), redirect: 'error', headers: { Accept: 'application/xml, text/xml' } });
  } catch {
    throw new ProblemException(502, 'internal_error', { detail: 'The IdP metadata URL cannot be reached.' });
  }
  if (!res.ok) throw new ProblemException(502, 'internal_error', { detail: `The IdP metadata URL answered ${res.status}.` });
  const text = await res.text();
  if (text.length > 512_000) throw new ProblemException(502, 'internal_error', { detail: 'The IdP metadata is too large.' });
  return text;
}
