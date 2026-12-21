import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeleteSsoSettings, useSetSsoSettings, useSsoSettings, useTestSsoConnection } from '@/api/settings';
import { useDeleteSamlIdp, useIdentity, useM365Sso, useSaml, useSaveSamlIdp, useSetM365Sso } from '@/api/identity';
import type { SsoTestResult } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = {
  enabled: boolean; tenant_id: string; oidc_enabled: boolean; saml_enabled: boolean; jit_provision: boolean;
  allowed_domains: string; oidc_client_id: string; oidc_scopes: string; client_secret: string; clear_client_secret: boolean;
  saml_entity_id: string; saml_idp_sso_url: string; saml_idp_entity_id: string; saml_nameid_format: string;
  saml_idp_cert: string; clear_saml_cert: boolean;
  saml_idp_metadata_url: string; saml_idp_metadata_xml: string; saml_import_from_metadata_url: boolean;
  saml_acs_url: string; saml_require_signed_assertions: boolean; saml_clock_skew_seconds: number;
  saml_email_attribute: string; saml_display_name_attribute: string; saml_groups_attribute: string;
  saml_group_sync_enabled: boolean; saml_group_mapping: string; saml_jit_enabled: boolean;
  oidc_group_sync_enabled: boolean; oidc_group_mapping: string; oidc_client_secret_expires_at: string; oidc_issuer_url: string;
  saml_idp_slo_url: string;
  saml_jit_require_allowed_domain: boolean; saml_button_text_en: string; saml_button_text_ar: string;
  ldap_enabled: boolean; ldap_url: string; ldap_start_tls: boolean; ldap_bind_dn: string;
  ldap_bind_password: string; clear_ldap_bind_password: boolean; ldap_ca_certificate: string; clear_ldap_ca_certificate: boolean;
  ldap_base_dn: string; ldap_user_filter: string;
  ldap_username_attribute: string; ldap_email_attribute: string; ldap_display_name_attribute: string;
  ldap_group_base_dn: string; ldap_group_filter: string; ldap_timeout_ms: number; ldap_tls_reject_unauthorized: boolean;
  ldap_bind_mode: 'search' | 'direct'; ldap_direct_bind_dn: string;
  ldap_group_sync_enabled: boolean; ldap_group_name_attribute: string;
  enforce_sso: boolean; link_consent_required: boolean; scim_enabled: boolean;
};

const NAMEID_FORMATS = [
  'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
  'urn:oasis:names:tc:SAML:2.0:nameid-format:transient',
  'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified',
] as const;

/**
 * Settings > Security > SSO (migration 9632, audit gap #8): single sign-on with Microsoft 365 / Entra ID (OIDC),
 * SCIM provisioning, and SAML 2.0 sign-in against any IdP. Everything is off by default; local sign-in stays the
 * fallback. Secrets are write-only: they are stored encrypted and never shown again. A System Admin changes this
 * with a reason and a step-up (audited).
 */
export function SsoSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSsoSettings(), set = useSetSsoSettings(), test = useTestSsoConnection(), del = useDeleteSsoSettings();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [results, setResults] = useState<Partial<Record<'oidc' | 'saml' | 'scim' | 'ldap', SsoTestResult>>>({});
  if (!q.data) return <QueryFallback queries={[q]} testid="sso-loading" />;
  const cur = q.data;
  const v: Draft = draft ?? {
    enabled: cur.enabled, tenant_id: cur.tenant_id, oidc_enabled: cur.oidc_enabled, saml_enabled: cur.saml_enabled,
    jit_provision: cur.jit_provision, allowed_domains: cur.allowed_domains.join(', '), oidc_client_id: cur.oidc_client_id,
    oidc_scopes: cur.oidc_scopes, client_secret: '', clear_client_secret: false,
    saml_entity_id: cur.saml_entity_id, saml_idp_sso_url: cur.saml_idp_sso_url, saml_idp_entity_id: cur.saml_idp_entity_id,
    saml_nameid_format: cur.saml_nameid_format, saml_idp_cert: '', clear_saml_cert: false,
    saml_idp_metadata_url: cur.saml_idp_metadata_url, saml_idp_metadata_xml: '', saml_import_from_metadata_url: false,
    saml_acs_url: cur.saml_acs_url, saml_require_signed_assertions: cur.saml_require_signed_assertions,
    saml_clock_skew_seconds: cur.saml_clock_skew_seconds, saml_email_attribute: cur.saml_email_attribute,
    saml_display_name_attribute: cur.saml_display_name_attribute, saml_groups_attribute: cur.saml_groups_attribute,
    saml_group_sync_enabled: cur.saml_group_sync_enabled,
    saml_group_mapping: cur.saml_group_mapping.map((m) => `${m.idp_group} = ${m.local_group}`).join('\n'),
    saml_jit_enabled: cur.saml_jit_enabled, saml_jit_require_allowed_domain: cur.saml_jit_require_allowed_domain,
    oidc_group_sync_enabled: cur.oidc_group_sync_enabled,
    oidc_group_mapping: cur.oidc_group_mapping.map((m) => `${m.idp_group} = ${m.local_group}`).join('\n'),
    oidc_client_secret_expires_at: cur.oidc_client_secret_expires_at, oidc_issuer_url: cur.oidc_issuer_url ?? '', saml_idp_slo_url: cur.saml_idp_slo_url,
    saml_button_text_en: cur.saml_button_text_en, saml_button_text_ar: cur.saml_button_text_ar,
    ldap_enabled: cur.ldap_enabled, ldap_url: cur.ldap_url, ldap_start_tls: cur.ldap_start_tls, ldap_bind_dn: cur.ldap_bind_dn,
    ldap_bind_password: '', clear_ldap_bind_password: false, ldap_ca_certificate: '', clear_ldap_ca_certificate: false,
    ldap_base_dn: cur.ldap_base_dn, ldap_user_filter: cur.ldap_user_filter,
    ldap_username_attribute: cur.ldap_username_attribute, ldap_email_attribute: cur.ldap_email_attribute,
    ldap_display_name_attribute: cur.ldap_display_name_attribute, ldap_group_base_dn: cur.ldap_group_base_dn,
    ldap_group_filter: cur.ldap_group_filter, ldap_timeout_ms: cur.ldap_timeout_ms,
    ldap_tls_reject_unauthorized: cur.ldap_tls_reject_unauthorized,
    ldap_bind_mode: cur.ldap_bind_mode, ldap_direct_bind_dn: cur.ldap_direct_bind_dn,
    ldap_group_sync_enabled: cur.ldap_group_sync_enabled, ldap_group_name_attribute: cur.ldap_group_name_attribute,
    enforce_sso: cur.enforce_sso ?? false, link_consent_required: cur.link_consent_required ?? true,
    scim_enabled: cur.scim_enabled ?? false,
  };
  const domains = v.allowed_domains.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean);
  const clean = { ...v, tenant_id: v.tenant_id.trim(), oidc_client_id: v.oidc_client_id.trim(), oidc_scopes: v.oidc_scopes.trim(),
    saml_entity_id: v.saml_entity_id.trim(), saml_idp_sso_url: v.saml_idp_sso_url.trim(), saml_idp_entity_id: v.saml_idp_entity_id.trim() };
  const dirty = clean.enabled !== cur.enabled || clean.tenant_id !== cur.tenant_id || clean.oidc_enabled !== cur.oidc_enabled
    || clean.saml_enabled !== cur.saml_enabled || clean.jit_provision !== cur.jit_provision
    || domains.join(',') !== cur.allowed_domains.join(',')
    || clean.oidc_client_id !== cur.oidc_client_id || clean.oidc_scopes !== cur.oidc_scopes
    || clean.client_secret !== '' || clean.clear_client_secret
    || clean.saml_entity_id !== cur.saml_entity_id || clean.saml_idp_sso_url !== cur.saml_idp_sso_url
    || clean.saml_idp_entity_id !== cur.saml_idp_entity_id || clean.saml_nameid_format !== cur.saml_nameid_format
    || clean.saml_idp_cert !== '' || clean.clear_saml_cert
    || clean.saml_idp_metadata_url.trim() !== cur.saml_idp_metadata_url || clean.saml_idp_metadata_xml.trim() !== ''
    || clean.saml_import_from_metadata_url || clean.saml_acs_url.trim() !== cur.saml_acs_url
    || clean.saml_require_signed_assertions !== cur.saml_require_signed_assertions
    || clean.saml_clock_skew_seconds !== cur.saml_clock_skew_seconds
    || clean.saml_email_attribute.trim() !== cur.saml_email_attribute
    || clean.saml_display_name_attribute.trim() !== cur.saml_display_name_attribute
    || clean.saml_groups_attribute.trim() !== cur.saml_groups_attribute
    || clean.saml_group_sync_enabled !== cur.saml_group_sync_enabled
    || clean.saml_group_mapping.trim() !== cur.saml_group_mapping.map((m) => `${m.idp_group} = ${m.local_group}`).join('\n')
    || clean.saml_jit_enabled !== cur.saml_jit_enabled
    || clean.saml_jit_require_allowed_domain !== cur.saml_jit_require_allowed_domain
    || clean.saml_button_text_en.trim() !== cur.saml_button_text_en
    || clean.saml_button_text_ar.trim() !== cur.saml_button_text_ar
    || clean.ldap_enabled !== cur.ldap_enabled || clean.ldap_url.trim() !== cur.ldap_url
    || clean.ldap_start_tls !== cur.ldap_start_tls || clean.ldap_bind_dn.trim() !== cur.ldap_bind_dn
    || clean.ldap_bind_password !== '' || clean.clear_ldap_bind_password
    || clean.ldap_ca_certificate !== '' || clean.clear_ldap_ca_certificate
    || clean.oidc_issuer_url.trim() !== (cur.oidc_issuer_url ?? '')
    || clean.ldap_base_dn.trim() !== cur.ldap_base_dn || clean.ldap_user_filter.trim() !== cur.ldap_user_filter
    || clean.ldap_username_attribute.trim() !== cur.ldap_username_attribute
    || clean.ldap_email_attribute.trim() !== cur.ldap_email_attribute
    || clean.ldap_display_name_attribute.trim() !== cur.ldap_display_name_attribute
    || clean.ldap_group_base_dn.trim() !== cur.ldap_group_base_dn || clean.ldap_group_filter.trim() !== cur.ldap_group_filter
    || clean.ldap_timeout_ms !== cur.ldap_timeout_ms
    || clean.ldap_tls_reject_unauthorized !== cur.ldap_tls_reject_unauthorized
    || clean.ldap_bind_mode !== cur.ldap_bind_mode || clean.ldap_direct_bind_dn.trim() !== cur.ldap_direct_bind_dn
    || clean.ldap_group_sync_enabled !== cur.ldap_group_sync_enabled
    || clean.ldap_group_name_attribute.trim() !== cur.ldap_group_name_attribute
    || clean.oidc_group_sync_enabled !== cur.oidc_group_sync_enabled
    || clean.oidc_group_mapping.trim() !== cur.oidc_group_mapping.map((m) => `${m.idp_group} = ${m.local_group}`).join('\n')
    || clean.oidc_client_secret_expires_at !== cur.oidc_client_secret_expires_at
    || clean.saml_idp_slo_url.trim() !== cur.saml_idp_slo_url
    || clean.enforce_sso !== (cur.enforce_sso ?? false)
    || clean.link_consent_required !== (cur.link_consent_required ?? true)
    || clean.scim_enabled !== (cur.scim_enabled ?? false);
  const ro = !cur.can_edit;
  const ar = i18n.language === 'ar';
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const runTest = (provider: 'oidc' | 'saml' | 'scim' | 'ldap') =>
    test.mutate({ provider }, { onSuccess: (r) => setResults((prev) => ({ ...prev, [provider]: r })) });
  const save = (reason: string, done?: (ok: boolean) => void) => {
    const c = clean;
    set.mutate({
      version: cur.version, enabled: c.enabled, tenant_id: c.tenant_id, oidc_enabled: c.oidc_enabled,
      saml_enabled: c.saml_enabled, jit_provision: c.jit_provision, allowed_domains: domains,
      oidc_client_id: c.oidc_client_id, oidc_scopes: c.oidc_scopes,
      ...(c.client_secret ? { client_secret: c.client_secret } : {}),
      ...(c.clear_client_secret ? { clear_client_secret: true } : {}),
      saml_entity_id: c.saml_entity_id, saml_idp_sso_url: c.saml_idp_sso_url, saml_idp_entity_id: c.saml_idp_entity_id,
      saml_nameid_format: c.saml_nameid_format,
      ...(c.saml_idp_cert ? { saml_idp_cert: c.saml_idp_cert } : {}),
      ...(c.clear_saml_cert ? { clear_saml_cert: true } : {}),
      saml_idp_metadata_url: c.saml_idp_metadata_url.trim(),
      ...(c.saml_idp_metadata_xml.trim() ? { saml_idp_metadata_xml: c.saml_idp_metadata_xml.trim() } : {}),
      ...(c.saml_import_from_metadata_url ? { saml_import_from_metadata_url: true } : {}),
      saml_acs_url: c.saml_acs_url.trim(), saml_require_signed_assertions: c.saml_require_signed_assertions,
      saml_clock_skew_seconds: c.saml_clock_skew_seconds, saml_email_attribute: c.saml_email_attribute.trim(),
      saml_display_name_attribute: c.saml_display_name_attribute.trim(),
      saml_groups_attribute: c.saml_groups_attribute.trim(), saml_group_sync_enabled: c.saml_group_sync_enabled,
      saml_group_mapping: c.saml_group_mapping.split('\n').map((line) => line.split('='))
        .filter((parts) => parts.length >= 2 && parts[0]!.trim() && parts.slice(1).join('=').trim())
        .map((parts) => ({ idp_group: parts[0]!.trim(), local_group: parts.slice(1).join('=').trim() })),
      saml_jit_enabled: c.saml_jit_enabled, saml_jit_require_allowed_domain: c.saml_jit_require_allowed_domain,
      oidc_group_sync_enabled: c.oidc_group_sync_enabled,
      oidc_group_mapping: c.oidc_group_mapping.split('\n').map((line) => line.split('='))
        .filter((parts) => parts.length >= 2 && parts[0]!.trim() && parts.slice(1).join('=').trim())
        .map((parts) => ({ idp_group: parts[0]!.trim(), local_group: parts.slice(1).join('=').trim() })),
      oidc_client_secret_expires_at: c.oidc_client_secret_expires_at, oidc_issuer_url: c.oidc_issuer_url.trim(),
      saml_idp_slo_url: c.saml_idp_slo_url.trim(),
      saml_button_text_en: c.saml_button_text_en.trim(), saml_button_text_ar: c.saml_button_text_ar.trim(),
      ldap_enabled: c.ldap_enabled, ldap_url: c.ldap_url.trim(), ldap_start_tls: c.ldap_start_tls,
      ldap_bind_dn: c.ldap_bind_dn.trim(),
      ...(c.ldap_bind_password ? { ldap_bind_password: c.ldap_bind_password } : {}),
      ...(c.clear_ldap_bind_password ? { clear_ldap_bind_password: true } : {}),
      ...(c.ldap_ca_certificate ? { ldap_ca_certificate: c.ldap_ca_certificate } : {}),
      ...(c.clear_ldap_ca_certificate ? { clear_ldap_ca_certificate: true } : {}),
      ldap_base_dn: c.ldap_base_dn.trim(), ldap_user_filter: c.ldap_user_filter.trim(),
      ldap_username_attribute: c.ldap_username_attribute.trim(), ldap_email_attribute: c.ldap_email_attribute.trim(),
      ldap_display_name_attribute: c.ldap_display_name_attribute.trim(),
      ldap_group_base_dn: c.ldap_group_base_dn.trim(), ldap_group_filter: c.ldap_group_filter.trim(),
      ldap_timeout_ms: c.ldap_timeout_ms, ldap_tls_reject_unauthorized: c.ldap_tls_reject_unauthorized,
      ldap_bind_mode: c.ldap_bind_mode, ldap_direct_bind_dn: c.ldap_direct_bind_dn.trim(),
      ldap_group_sync_enabled: c.ldap_group_sync_enabled, ldap_group_name_attribute: c.ldap_group_name_attribute.trim(),
      enforce_sso: c.enforce_sso, link_consent_required: c.link_consent_required, scim_enabled: c.scim_enabled,
      reason,
    }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); }, onError: () => done?.(false) });
  };
  const uris = cur.redirect_uris;
  const testRow = (provider: 'oidc' | 'saml' | 'scim' | 'ldap', label: string) => {
    const r = results[provider];
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" data-testid={`sso-test-${provider}`} disabled={test.isPending || ro}
          onClick={() => runTest(provider)}>{label}</button>
        {r && (
          <span className="text-sm" data-testid={`sso-test-${provider}-result`} role="status">
            <span className={r.ok ? 'font-semibold text-state-done-fg' : 'font-semibold text-lateInk'}>{t(r.ok ? 'sso.test_ok' : 'sso.test_fail')}</span>
            {' '}{r.detail}
          </span>
        )}
        {test.isPending && test.variables?.provider === provider && <span className="text-sm text-mute">…</span>}
      </div>
    );
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-sso-settings">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><KeyRound size={16} aria-hidden />{t('sso.title')}</h2>
        <p className="text-sm text-mute">{t('sso.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="sso-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('sso.enabled')}</span><span className="block text-xs text-mute">{t('sso.enabled_note')}</span></span>
      </label>

      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t('sso.oidc_title')}</legend>
        <p className="mb-2 text-xs text-mute">{t('sso.oidc_note')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-tenant">{t('sso.tenant')}</label>
            <input id="sso-tenant" dir="ltr" maxLength={253} className="input mt-1 w-full" data-testid="sso-tenant" value={v.tenant_id}
              disabled={ro} placeholder={t('sso.tenant_placeholder')} onChange={(e) => patch({ tenant_id: e.target.value })} />
            <p className="mt-1 text-xs text-mute">{t('sso.tenant_note')}</p>
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-oidc-issuer">{t('sso.oidc_issuer_url')}</label>
            <input id="sso-oidc-issuer" dir="ltr" maxLength={500} className="input mt-1 w-full" data-testid="sso-oidc-issuer" value={v.oidc_issuer_url}
              disabled={ro} placeholder="https://idp.example.com/realms/main" onChange={(e) => patch({ oidc_issuer_url: e.target.value })} />
            <p className="mt-1 text-xs text-mute">{t('sso.oidc_issuer_url_note')}</p>
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-client-id">{t('sso.client_id')}</label>
            <input id="sso-client-id" dir="ltr" maxLength={200} className="input mt-1 w-full" data-testid="sso-client-id" value={v.oidc_client_id}
              disabled={ro} placeholder={t('sso.client_id_placeholder')} onChange={(e) => patch({ oidc_client_id: e.target.value })} />
            <p className="mt-1 text-xs text-mute">{t('sso.client_id_note')}</p>
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-client-secret">{t('sso.client_secret')}</label>
            <input id="sso-client-secret" dir="ltr" type="password" autoComplete="new-password" maxLength={500} className="input mt-1 w-full"
              data-testid="sso-client-secret" value={v.client_secret} disabled={ro} placeholder={t(cur.client_secret_set ? 'sso.client_secret_set' : 'sso.client_secret_empty')}
              onChange={(e) => patch({ client_secret: e.target.value, clear_client_secret: false })} />
            <p className="mt-1 text-xs text-mute">{t('sso.client_secret_note')}</p>
            {cur.client_secret_set && (
              <label className="mt-1 flex items-center gap-2 text-xs">
                <input type="checkbox" data-testid="sso-client-secret-clear" checked={v.clear_client_secret} disabled={ro || !!v.client_secret}
                  onChange={(e) => patch({ clear_client_secret: e.target.checked })} />
                {t('sso.client_secret_clear')}
              </label>
            )}
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-scopes">{t('sso.scopes')}</label>
            <input id="sso-scopes" dir="ltr" maxLength={200} className="input mt-1 w-full" data-testid="sso-scopes" value={v.oidc_scopes}
              disabled={ro} onChange={(e) => patch({ oidc_scopes: e.target.value })} />
            <p className="mt-1 text-xs text-mute">{t('sso.scopes_note')}</p>
          </div>
        </div>
        <div className="mt-3 space-y-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-oidc-enabled" checked={v.oidc_enabled} disabled={ro} onChange={(e) => patch({ oidc_enabled: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.oidc_enabled')}</span><span className="block text-xs text-mute">{t('sso.oidc_enabled_note')}</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-jit" checked={v.jit_provision} disabled={ro} onChange={(e) => patch({ jit_provision: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.jit')}</span><span className="block text-xs text-mute">{t('sso.jit_note')}</span></span>
          </label>
        </div>
        <div className="mt-3">
          <label className="block text-sm font-semibold" htmlFor="sso-domains">{t('sso.domains')}</label>
          <input id="sso-domains" dir="ltr" maxLength={500} className="input mt-1 w-full" data-testid="sso-domains" value={v.allowed_domains}
            disabled={ro} placeholder={t('sso.domains_placeholder')} onChange={(e) => patch({ allowed_domains: e.target.value })} />
          <p className="mt-1 text-xs text-mute">{t('sso.domains_note')}</p>
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-secret-expiry">{t('sso.secret_expiry')}</label>
            <input id="sso-secret-expiry" type="date" className="input mt-1 w-full" data-testid="sso-secret-expiry"
              value={v.oidc_client_secret_expires_at} disabled={ro}
              onChange={(e) => patch({ oidc_client_secret_expires_at: e.target.value })} />
            <p className="mt-1 text-xs text-mute">{t('sso.secret_expiry_note')}</p>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-oidc-group-sync" checked={v.oidc_group_sync_enabled}
              disabled={ro} onChange={(e) => patch({ oidc_group_sync_enabled: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.oidc_group_sync')}</span>
              <span className="block text-xs text-mute">{t('sso.oidc_group_sync_note')}</span></span>
          </label>
        </div>
        <div className="mt-3">
          <label className="block text-sm font-semibold" htmlFor="sso-oidc-group-mapping">{t('sso.oidc_group_mapping')}</label>
          <textarea id="sso-oidc-group-mapping" dir="ltr" rows={3} className="input mt-1 w-full"
            data-testid="sso-oidc-group-mapping" value={v.oidc_group_mapping} disabled={ro}
            onChange={(e) => patch({ oidc_group_mapping: e.target.value })} />
          <p className="mt-1 text-xs text-mute">{t('sso.oidc_group_mapping_note')}</p>
        </div>
        <div className="mt-3 space-y-2">
          {testRow('oidc', t('sso.test_oidc'))}
          {uris && (
            <a className="btn" data-testid="sso-test-signin" href="/api/v1/auth/sso/oidc/login?redirect_after=/admin/settings/security/sso">{t('sso.test_signin')}</a>
          )}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t('sso.redirect_title')}</legend>
        <p className="mb-2 text-xs text-mute">{t('sso.redirect_note')}</p>
        {uris ? (
          <dl className="space-y-1 text-sm">
            <div className="flex flex-wrap gap-2"><dt className="font-semibold">OIDC</dt><dd dir="ltr" data-testid="sso-redirect-oidc" className="break-all text-mute">{uris.oidc_callback}</dd></div>
            <div className="flex flex-wrap gap-2"><dt className="font-semibold">SAML ACS</dt><dd dir="ltr" data-testid="sso-redirect-saml-acs" className="break-all text-mute">{uris.saml_acs}</dd></div>
            <div className="flex flex-wrap gap-2"><dt className="font-semibold">SAML metadata</dt><dd dir="ltr" data-testid="sso-redirect-saml-metadata" className="break-all text-mute">{uris.saml_metadata}</dd></div>
            <div className="flex flex-wrap gap-2"><dt className="font-semibold">SCIM</dt><dd dir="ltr" data-testid="sso-redirect-scim" className="break-all text-mute">{uris.scim_users}</dd></div>
            {uris.oidc_logout && <div className="flex flex-wrap gap-2"><dt className="font-semibold">{t('sso.oidc_logout_url')}</dt><dd dir="ltr" data-testid="sso-redirect-oidc-logout" className="break-all text-mute">{uris.oidc_logout}</dd></div>}
            {uris.oidc_post_logout && <div className="flex flex-wrap gap-2"><dt className="font-semibold">{t('sso.oidc_post_logout_url')}</dt><dd dir="ltr" data-testid="sso-redirect-oidc-post-logout" className="break-all text-mute">{uris.oidc_post_logout}</dd></div>}
            {uris.saml_slo && <div className="flex flex-wrap gap-2"><dt className="font-semibold">{t('sso.saml_slo_url')}</dt><dd dir="ltr" data-testid="sso-redirect-saml-slo" className="break-all text-mute">{uris.saml_slo}</dd></div>}
          </dl>
        ) : (
          <p className="text-sm text-mute" data-testid="sso-redirect-missing">{t('sso.redirect_missing')}</p>
        )}
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t('sso.saml_title')}</legend>
        <p className="mb-2 text-xs text-mute">{t('sso.saml_note')}</p>
        <p className="mb-2 rounded-md bg-card2 p-3 text-sm" data-testid="sso-saml-note2">{t('sso.saml_ready_note')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-saml-entity">{t('sso.saml_entity_id')}</label>
            <input id="sso-saml-entity" dir="ltr" maxLength={500} className="input mt-1 w-full" data-testid="sso-saml-entity" value={v.saml_entity_id}
              disabled={ro} onChange={(e) => patch({ saml_entity_id: e.target.value })} />
            <p className="mt-1 text-xs text-mute">{t('sso.saml_entity_id_note')}</p>
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-saml-sso-url">{t('sso.saml_idp_sso_url')}</label>
            <input id="sso-saml-sso-url" dir="ltr" maxLength={500} className="input mt-1 w-full" data-testid="sso-saml-sso-url" value={v.saml_idp_sso_url}
              disabled={ro} onChange={(e) => patch({ saml_idp_sso_url: e.target.value })} />
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-saml-slo-url">{t('sso.saml_idp_slo_url')}</label>
            <input id="sso-saml-slo-url" dir="ltr" maxLength={500} className="input mt-1 w-full" data-testid="sso-saml-slo-url" value={v.saml_idp_slo_url}
              disabled={ro} onChange={(e) => patch({ saml_idp_slo_url: e.target.value })} />
            <p className="mt-1 text-xs text-mute">{t('sso.saml_idp_slo_url_note')}</p>
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-saml-idp-entity">{t('sso.saml_idp_entity_id')}</label>
            <input id="sso-saml-idp-entity" dir="ltr" maxLength={500} className="input mt-1 w-full" data-testid="sso-saml-idp-entity" value={v.saml_idp_entity_id}
              disabled={ro} onChange={(e) => patch({ saml_idp_entity_id: e.target.value })} />
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-saml-cert">{t('sso.saml_idp_cert')}</label>
            <textarea id="sso-saml-cert" dir="ltr" rows={3} maxLength={8000} className="input mt-1 w-full"
              data-testid="sso-saml-cert" value={v.saml_idp_cert} disabled={ro} placeholder={t(cur.saml_idp_cert_set ? 'sso.saml_idp_cert_set' : 'sso.saml_idp_cert_empty')}
              onChange={(e) => patch({ saml_idp_cert: e.target.value, clear_saml_cert: false })} />
            <p className="mt-1 text-xs text-mute">{t('sso.saml_idp_cert_note')}</p>
            {cur.saml_idp_cert_set && (
              <label className="mt-1 flex items-center gap-2 text-xs">
                <input type="checkbox" data-testid="sso-saml-cert-clear" checked={v.clear_saml_cert} disabled={ro || !!v.saml_idp_cert}
                  onChange={(e) => patch({ clear_saml_cert: e.target.checked })} />
                {t('sso.saml_idp_cert_clear')}
              </label>
            )}
          </div>
          {([
            ['saml_idp_metadata_url', 'saml_idp_metadata_url', 'https://idp.example.com/metadata.xml'],
            ['saml_acs_url', 'saml_acs_url', 'https://example.com/api/v1/auth/sso/saml/acs'],
            ['saml_email_attribute', 'saml_email_attribute', 'email'],
            ['saml_display_name_attribute', 'saml_display_name_attribute', 'displayName'],
            ['saml_groups_attribute', 'saml_groups_attribute', 'groups'],
            ['saml_button_text_en', 'saml_button_text_en', 'Sign in with SAML'],
            ['saml_button_text_ar', 'saml_button_text_ar', 'تسجيل الدخول عبر SAML'],
          ] as const).map(([field, key, ph]) => (
            <div key={field}>
              <label className="block text-sm font-semibold" htmlFor={`sso-${field}`}>{t(`sso.${key}`)}</label>
              <input id={`sso-${field}`} dir={field === 'saml_button_text_ar' ? 'rtl' : 'ltr'} maxLength={500} className="input mt-1 w-full"
                data-testid={`sso-${field}`} value={v[field]} disabled={ro} placeholder={ph}
                onChange={(e) => patch({ [field]: e.target.value } as Partial<Draft>)} />
            </div>
          ))}
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-saml-metadata-xml">{t('sso.saml_idp_metadata_xml')}</label>
            <textarea id="sso-saml-metadata-xml" dir="ltr" rows={3} maxLength={200000} className="input mt-1 w-full"
              data-testid="sso-saml-metadata-xml" value={v.saml_idp_metadata_xml} disabled={ro}
              placeholder={t(cur.saml_idp_metadata_xml_set ? 'sso.saml_idp_metadata_xml_set' : 'sso.saml_idp_metadata_xml_empty')}
              onChange={(e) => patch({ saml_idp_metadata_xml: e.target.value })} />
            <p className="mt-1 text-xs text-mute">{t('sso.saml_idp_metadata_xml_note')}</p>
            <label className="mt-1 flex items-center gap-2 text-xs">
              <input type="checkbox" data-testid="sso-saml-import-url" checked={v.saml_import_from_metadata_url} disabled={ro}
                onChange={(e) => patch({ saml_import_from_metadata_url: e.target.checked })} />
              {t('sso.saml_import_from_metadata_url')}
            </label>
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-saml-group-mapping">{t('sso.saml_group_mapping')}</label>
            <textarea id="sso-saml-group-mapping" dir="ltr" rows={3} maxLength={10000} className="input mt-1 w-full"
              data-testid="sso-saml-group-mapping" value={v.saml_group_mapping} disabled={ro}
              placeholder={'Engineering = Site Engineers'} onChange={(e) => patch({ saml_group_mapping: e.target.value })} />
            <p className="mt-1 text-xs text-mute">{t('sso.saml_group_mapping_note')}</p>
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-saml-clock-skew">{t('sso.saml_clock_skew')}</label>
            <input id="sso-saml-clock-skew" type="number" min={0} max={900} step={30} className="input mt-1 w-full"
              data-testid="sso-saml-clock-skew" value={v.saml_clock_skew_seconds} disabled={ro}
              onChange={(e) => patch({ saml_clock_skew_seconds: Number(e.target.value) })} />
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-saml-nameid">{t('sso.saml_nameid')}</label>
            <select id="sso-saml-nameid" className="input mt-1 w-full" data-testid="sso-saml-nameid" value={v.saml_nameid_format}
              disabled={ro} onChange={(e) => patch({ saml_nameid_format: e.target.value })}>
              {NAMEID_FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
        </div>
        <div className="mt-3 space-y-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-saml-enabled" checked={v.saml_enabled} disabled={ro}
              onChange={(e) => patch({ saml_enabled: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.saml_enabled')}</span><span className="block text-xs text-mute">{t('sso.saml_enabled_note')}</span></span>
          </label>
          {([
            ['saml_require_signed_assertions', 'saml_require_signed'],
            ['saml_group_sync_enabled', 'saml_group_sync'],
            ['saml_jit_enabled', 'saml_jit'],
            ['saml_jit_require_allowed_domain', 'saml_jit_domain'],
          ] as const).map(([field, key]) => (
            <label key={field} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" data-testid={`sso-${field}`} checked={v[field]} disabled={ro}
                onChange={(e) => patch({ [field]: e.target.checked } as Partial<Draft>)} />
              <span><span className="font-semibold">{t(`sso.${key}`)}</span>
                <span className="block text-xs text-mute">{t(`sso.${key}_note`)}</span></span>
            </label>
          ))}
          {testRow('saml', t('sso.test_saml'))}
          <p className="text-sm"><a className="btn" data-testid="sso-saml-logout" href="/api/v1/auth/sso/saml/logout">{t('sso.saml_logout')}</a>{' '}<a className="btn" data-testid="sso-oidc-rp-logout" href="/api/v1/auth/sso/oidc/rp-logout">{t('sso.oidc_rp_logout')}</a></p>
          {uris && (
            <p className="text-sm"><span className="font-semibold">{t('sso.saml_metadata')}: </span>
              <a dir="ltr" className="break-all text-accentText underline" data-testid="sso-saml-metadata" href={uris.saml_metadata} target="_blank" rel="noreferrer">{uris.saml_metadata}</a>
              <span className="block text-xs text-mute">{t('sso.saml_metadata_note')}</span></p>
          )}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t('sso.ldap_title')}</legend>
        <p className="mb-2 text-xs text-mute">{t('sso.ldap_note')}</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {([
            ['ldap_url', 'ldap_url', 'ldaps://dc.example.com:636'],
            ['ldap_bind_dn', 'ldap_bind_dn', 'CN=svc-sham,OU=Service,DC=example,DC=com'],
            ['ldap_base_dn', 'ldap_base_dn', 'DC=example,DC=com'],
            ['ldap_user_filter', 'ldap_user_filter', '(sAMAccountName={username})'],
            ['ldap_username_attribute', 'ldap_username_attribute', 'sAMAccountName'],
            ['ldap_email_attribute', 'ldap_email_attribute', 'mail'],
            ['ldap_display_name_attribute', 'ldap_display_name_attribute', 'displayName'],
            ['ldap_group_base_dn', 'ldap_group_base_dn', 'OU=Groups,DC=example,DC=com'],
            ['ldap_group_filter', 'ldap_group_filter', '(member={dn})'],
            ['ldap_direct_bind_dn', 'ldap_direct_bind_dn', 'uid={username},OU=People,DC=example,DC=com'],
            ['ldap_group_name_attribute', 'ldap_group_name_attribute', 'cn'],
          ] as const).map(([field, key, ph]) => (
            <div key={field}>
              <label className="block text-sm font-semibold" htmlFor={`sso-${field}`}>{t(`sso.${key}`)}</label>
              <input id={`sso-${field}`} dir="ltr" maxLength={500} className="input mt-1 w-full" data-testid={`sso-${field}`}
                value={v[field]} disabled={ro} placeholder={ph}
                onChange={(e) => patch({ [field]: e.target.value } as Partial<Draft>)} />
            </div>
          ))}
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-ldap-bind-password">{t('sso.ldap_bind_password')}</label>
            <input id="sso-ldap-bind-password" dir="ltr" type="password" autoComplete="new-password" maxLength={500}
              className="input mt-1 w-full" data-testid="sso-ldap-bind-password" value={v.ldap_bind_password} disabled={ro}
              placeholder={t(cur.ldap_bind_password_set ? 'sso.ldap_bind_password_set' : 'sso.ldap_bind_password_empty')}
              onChange={(e) => patch({ ldap_bind_password: e.target.value, clear_ldap_bind_password: false })} />
            <p className="mt-1 text-xs text-mute">{t('sso.ldap_bind_password_note')}</p>
            {cur.ldap_bind_password_set && (
              <label className="mt-1 flex items-center gap-2 text-xs">
                <input type="checkbox" data-testid="sso-ldap-bind-password-clear" checked={v.clear_ldap_bind_password}
                  disabled={ro || !!v.ldap_bind_password}
                  onChange={(e) => patch({ clear_ldap_bind_password: e.target.checked })} />
                {t('sso.ldap_bind_password_clear')}
              </label>
            )}
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-ldap-ca">{t('sso.ldap_ca_certificate')}</label>
            <textarea id="sso-ldap-ca" dir="ltr" rows={4} maxLength={12000} className="input mt-1 w-full"
              data-testid="sso-ldap-ca" value={v.ldap_ca_certificate} disabled={ro} autoComplete="off" spellCheck={false}
              placeholder={t(cur.ldap_ca_certificate_set ? 'sso.ldap_ca_certificate_set' : 'sso.ldap_ca_certificate_empty')}
              onChange={(e) => patch({ ldap_ca_certificate: e.target.value, clear_ldap_ca_certificate: false })} />
            <p className="mt-1 text-xs text-mute">{t('sso.ldap_ca_certificate_note')}</p>
            {cur.ldap_ca_certificate_set && (
              <label className="mt-1 flex items-center gap-2 text-xs">
                <input type="checkbox" data-testid="sso-ldap-ca-clear" checked={v.clear_ldap_ca_certificate}
                  disabled={ro || !!v.ldap_ca_certificate}
                  onChange={(e) => patch({ clear_ldap_ca_certificate: e.target.checked })} />
                {t('sso.ldap_ca_certificate_clear')}
              </label>
            )}
          </div>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-ldap-timeout">{t('sso.ldap_timeout')}</label>
            <input id="sso-ldap-timeout" type="number" min={500} max={30000} step={100} className="input mt-1 w-full"
              data-testid="sso-ldap-timeout" value={v.ldap_timeout_ms} disabled={ro}
              onChange={(e) => patch({ ldap_timeout_ms: Number(e.target.value) })} />
          </div>
        </div>
        <div className="mt-3 space-y-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-ldap-enabled" checked={v.ldap_enabled} disabled={ro}
              onChange={(e) => patch({ ldap_enabled: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.ldap_enabled')}</span>
              <span className="block text-xs text-mute">{t('sso.ldap_enabled_note')}</span></span>
          </label>
          <div>
            <label className="block text-sm font-semibold" htmlFor="sso-ldap-bind-mode">{t('sso.ldap_bind_mode')}</label>
            <select id="sso-ldap-bind-mode" className="input mt-1 w-full" data-testid="sso-ldap-bind-mode"
              value={v.ldap_bind_mode} disabled={ro}
              onChange={(e) => patch({ ldap_bind_mode: e.target.value as Draft['ldap_bind_mode'] })}>
              <option value="search">{t('sso.ldap_bind_mode_search')}</option>
              <option value="direct">{t('sso.ldap_bind_mode_direct')}</option>
            </select>
            <p className="mt-1 text-xs text-mute">{t('sso.ldap_bind_mode_note')}</p>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-ldap-group-sync" checked={v.ldap_group_sync_enabled} disabled={ro}
              onChange={(e) => patch({ ldap_group_sync_enabled: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.ldap_group_sync')}</span>
              <span className="block text-xs text-mute">{t('sso.ldap_group_sync_note')}</span></span>
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="sso-ldap-start-tls" checked={v.ldap_start_tls} disabled={ro}
              onChange={(e) => patch({ ldap_start_tls: e.target.checked })} />{t('sso.ldap_start_tls')}</label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="sso-ldap-tls-verify" checked={v.ldap_tls_reject_unauthorized} disabled={ro}
              onChange={(e) => patch({ ldap_tls_reject_unauthorized: e.target.checked })} />{t('sso.ldap_tls_verify')}</label>
          {testRow('ldap', t('sso.test_ldap'))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t('sso.identity_title')}</legend>
        <p className="mb-2 text-xs text-mute">{t('sso.identity_note')}</p>
        <div className="space-y-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-enforce" checked={v.enforce_sso} disabled={ro}
              onChange={(e) => patch({ enforce_sso: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.identity_enforce')}</span>
              <span className="block text-xs text-mute">{t('sso.identity_enforce_note')}</span></span>
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-link-consent" checked={v.link_consent_required} disabled={ro}
              onChange={(e) => patch({ link_consent_required: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.identity_link_consent')}</span>
              <span className="block text-xs text-mute">{t('sso.identity_link_consent_note')}</span></span>
          </label>
        </div>
        <IdentityPanels ro={ro} />
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-sm font-semibold">{t('sso.scim_title')}</legend>
        <p className="mb-2 text-xs text-mute">{t('sso.scim_note')}</p>
        <p className="text-sm" data-testid="sso-scim-status">
          {cur.scim.enabled ? t('sso.scim_enabled') : t('sso.scim_disabled')}{' '}
          {cur.scim.has_token ? t('sso.scim_token_set') : t('sso.scim_token_missing')}
        </p>
        <p className="mt-1 text-sm"><span className="font-semibold">{t('sso.scim_endpoint')}: </span>
          <span dir="ltr" data-testid="sso-scim-endpoint" className="break-all text-mute">{cur.callback_paths.scim_users}</span></p>
        <p className="mt-1 text-xs text-mute">{t('sso.scim_manage_note')}</p>
        <div className="mt-2">{testRow('scim', t('sso.test_scim'))}</div>
      </fieldset>

      <p className="text-xs text-mute" data-testid="sso-updated">
        {cur.updated_by && cur.updated_at ? t('training.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('sso.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="sso-readonly">{t('sso.readonly')}</p>
        : (
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn btn-accent" data-testid="sso-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
            {cur.is_set && (
              <button className="btn" data-testid="sso-delete" disabled={del.isPending} onClick={() => setDeleteOpen(true)}>{t('sso.delete')}</button>
            )}
          </div>
        )}
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('sso.title')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sso-dialog" title={t('sso.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute" data-testid="sso-confirm">{t('sso.confirm')}</p>
        </FormDialog>
      )}
      {deleteOpen && (
        <FormDialog open onClose={() => setDeleteOpen(false)} testid="sso-delete-dialog" title={t('sso.delete')} busy={del.isPending}
          error={del.isError ? errText(del.error, t) : null}
          onSubmit={(reason) => del.mutate({ version: cur.version, reason }, {
            onSuccess: () => { toast(t('settings.audited')); setDeleteOpen(false); setDraft(null); setResults({}); },
          })}>
          <p className="text-sm text-mute" data-testid="sso-delete-confirm">{t('sso.delete_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/**
 * Identity panels (9633): the Microsoft 365 preset, the SAML identity providers and the SCIM status,
 * beside the OIDC/SAML/LDAP settings above. Every change is reasoned, step-up checked and audited.
 */
function IdentityPanels({ ro }: { ro: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const preset = useM365Sso();
  const setPreset = useSetM365Sso();
  const saml = useSaml();
  const identity = useIdentity();
  const saveIdp = useSaveSamlIdp();
  const deleteIdp = useDeleteSamlIdp();
  const [label, setLabel] = useState('');
  const [entityId, setEntityId] = useState('');
  const [ssoUrl, setSsoUrl] = useState('');
  const [metadataXml, setMetadataXml] = useState('');
  const [cert, setCert] = useState('');
  const [tenant, setTenant] = useState<string | null>(null);
  const [domains, setDomains] = useState('');
  const [jit, setJit] = useState(false);
  const [enforce, setEnforce] = useState(false);
  const [idpEnabled, setIdpEnabled] = useState(true);
  const [dialog, setDialog] = useState<'preset' | 'idp' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; version: number; label: string } | null>(null);
  const cfg = preset.data?.config;
  const items = saml.data?.items ?? [];
  const savePreset = (reason: string) => {
    if (!preset.data || !cfg) return;
    setPreset.mutate({ version: preset.data.version, config: { ...cfg, tenant_id: (tenant ?? cfg.tenant_id).trim() }, reason }, {
      onSuccess: () => { toast(t('settings.audited')); setDialog(null); },
    });
  };
  const saveNewIdp = (reason: string) => {
    saveIdp.mutate({
      version: 0, label: label.trim(), entity_id: entityId.trim(), sso_url: ssoUrl.trim(),
      nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
      email_attribute: 'email', display_name_attribute: 'displayName', groups_attribute: 'groups',
      jit_provision: jit, enforce_sso: enforce, enabled: idpEnabled,
      allowed_domains: domains.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
      ...(cert.trim() ? { certificate: cert.trim() } : {}),
      ...(metadataXml.trim() ? { metadata_xml: metadataXml.trim() } : {}),
      reason,
    }, {
      onSuccess: () => {
        toast(t('settings.audited')); setDialog(null);
        setLabel(''); setEntityId(''); setSsoUrl(''); setMetadataXml(''); setCert(''); setDomains('');
      },
    });
  };
  return (
    <div className="mt-3 space-y-4" data-testid="sso-identity-panels">
      <div data-testid="sso-identity-preset">
        <h3 className="text-sm font-semibold">{t('sso.identity_preset_title')}</h3>
        <p className="text-xs text-mute">{t('sso.identity_preset_note')}</p>
        {cfg && (
          <p className="mt-1 text-sm" data-testid="sso-identity-preset-state">
            {cfg.enabled ? t('sso.identity_preset_on') : t('sso.identity_preset_off')}
            {cfg.tenant_id ? ` · ${cfg.tenant_id}` : ''}
            {` · OIDC ${cfg.oidc_enabled ? '✓' : '—'} · SAML ${cfg.saml_enabled ? '✓' : '—'} · SCIM ${cfg.scim_enabled ? '✓' : '—'}`}
          </p>
        )}
        {cfg && (
          <div className="mt-2">
            <label className="block text-sm font-semibold" htmlFor="preset-tenant">{t('sso.tenant')}</label>
            <input id="preset-tenant" dir="ltr" maxLength={253} className="input mt-1 w-full" data-testid="sso-identity-preset-tenant"
              value={tenant ?? cfg.tenant_id} disabled={ro} placeholder={t('sso.tenant_placeholder')}
              onChange={(e) => setTenant(e.target.value)} />
            <p className="mt-1 text-xs text-mute">{t('sso.tenant_note')}</p>
          </div>
        )}
        {!ro && cfg && (
          <button className="btn mt-1" data-testid="sso-identity-preset-save" disabled={setPreset.isPending}
            onClick={() => setDialog('preset')}>{t('sso.identity_preset_save')}</button>
        )}
      </div>
      <div data-testid="sso-identity-idps">
        <h3 className="text-sm font-semibold">{t('sso.identity_idps_title')}</h3>
        <p className="text-xs text-mute">{t('sso.identity_idps_note')}</p>
        {items.length === 0
          ? <p className="mt-1 text-sm text-mute" data-testid="sso-identity-idps-empty">{t('sso.identity_idps_empty')}</p>
          : (
            <ul className="mt-1 space-y-1">
              {items.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2 text-sm" data-testid={`sso-idp-${i.id}`}>
                  <span className="font-semibold">{i.label}</span>
                  <span dir="ltr" className="text-mute">{i.entity_id}</span>
                  <span>{i.enabled ? t('sso.identity_idp_enabled') : t('sso.identity_idp_disabled')}</span>
                  <span className="text-mute">{t('sso.identity_idp_linked', { count: i.linked_users })}</span>
                  {i.enforce_sso && <span>{t('sso.identity_enforce')}</span>}
                  {!ro && (
                    <button className="btn" data-testid={`sso-idp-delete-${i.id}`}
                      onClick={() => setDeleteTarget({ id: i.id, version: i.version, label: i.label })}>
                      {t('common.delete')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        {!ro && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-semibold" htmlFor="idp-label">{t('sso.identity_idp_label')}</label>
              <input id="idp-label" className="input mt-1 w-full" data-testid="sso-idp-new-label" value={label}
                onChange={(e) => setLabel(e.target.value)} />
            </div>
            <div>
              <label className="block text-sm font-semibold" htmlFor="idp-entity">{t('sso.identity_idp_entity')}</label>
              <input id="idp-entity" dir="ltr" className="input mt-1 w-full" data-testid="sso-idp-new-entity" value={entityId}
                onChange={(e) => setEntityId(e.target.value)} />
            </div>
            <div>
              <label className="block text-sm font-semibold" htmlFor="idp-sso-url">{t('sso.identity_idp_sso_url')}</label>
              <input id="idp-sso-url" dir="ltr" className="input mt-1 w-full" data-testid="sso-idp-new-sso" value={ssoUrl}
                onChange={(e) => setSsoUrl(e.target.value)} />
            </div>
            <div>
              <label className="block text-sm font-semibold" htmlFor="idp-domains">{t('sso.identity_idp_domains')}</label>
              <input id="idp-domains" dir="ltr" className="input mt-1 w-full" data-testid="sso-idp-new-domains" value={domains}
                onChange={(e) => setDomains(e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-semibold" htmlFor="idp-metadata">{t('sso.identity_idp_metadata')}</label>
              <textarea id="idp-metadata" dir="ltr" className="input mt-1 w-full" rows={4} data-testid="sso-idp-new-metadata"
                value={metadataXml} onChange={(e) => setMetadataXml(e.target.value)} />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-semibold" htmlFor="idp-cert">{t('sso.saml_idp_cert')}</label>
              <textarea id="idp-cert" dir="ltr" className="input mt-1 w-full" rows={3} data-testid="sso-idp-new-cert"
                value={cert} onChange={(e) => setCert(e.target.value)} />
              <p className="mt-1 text-xs text-mute">{t('sso.saml_idp_cert_note')}</p>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="sso-idp-new-jit" checked={jit} onChange={(e) => setJit(e.target.checked)} />
              {t('sso.identity_idp_jit')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="sso-idp-new-enforce" checked={enforce} onChange={(e) => setEnforce(e.target.checked)} />
              {t('sso.identity_enforce')}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid="sso-idp-new-enabled" checked={idpEnabled} onChange={(e) => setIdpEnabled(e.target.checked)} />
              {t('sso.identity_idp_enabled')}
            </label>
            <div>
              <button className="btn" data-testid="sso-idp-add"
                disabled={saveIdp.isPending || !label.trim() || (!metadataXml.trim() && (!entityId.trim() || !ssoUrl.trim()))}
                onClick={() => setDialog('idp')}>{t('sso.identity_idp_add')}</button>
            </div>
          </div>
        )}
      </div>
      <div data-testid="sso-identity-scim">
        <h3 className="text-sm font-semibold">{t('sso.identity_scim_title')}</h3>
        <p className="text-sm">
          {identity.data?.scim.enabled ? t('sso.scim_enabled') : t('sso.scim_disabled')}{' '}
          {identity.data?.scim.has_token ? t('sso.scim_token_set') : t('sso.scim_token_missing')}
        </p>
        <p className="text-xs text-mute" data-testid="sso-identity-scim-endpoint" dir="ltr">{identity.data?.scim.endpoint ?? '/api/v1/scim/v2'}</p>
        <p className="text-xs text-mute">{t('sso.identity_scim_note')}</p>
      </div>
      {dialog && (
        <FormDialog open onClose={() => setDialog(null)} testid={dialog === 'idp' ? 'sso-idp-dialog' : 'sso-preset-dialog'} title={t('sso.identity_title')}
          busy={setPreset.isPending || saveIdp.isPending}
          error={setPreset.isError ? errText(setPreset.error, t) : saveIdp.isError ? errText(saveIdp.error, t) : null}
          onSubmit={(reason) => (dialog === 'preset' ? savePreset(reason) : saveNewIdp(reason))}>
          <p className="text-sm text-mute">{t('sso.confirm')}</p>
        </FormDialog>
      )}
      {deleteTarget && (
        <FormDialog open onClose={() => setDeleteTarget(null)} testid="sso-idp-delete-dialog"
          title={t('sso.identity_idp_delete')} busy={deleteIdp.isPending}
          error={deleteIdp.isError ? errText(deleteIdp.error, t) : null}
          onSubmit={(reason) => deleteIdp.mutate(
            { id: deleteTarget.id, version: deleteTarget.version, reason },
            { onSuccess: () => { toast(t('settings.audited')); setDeleteTarget(null); } })}>
          <p className="text-sm text-mute">{deleteTarget.label}</p>
        </FormDialog>
      )}
    </div>
  );
}
