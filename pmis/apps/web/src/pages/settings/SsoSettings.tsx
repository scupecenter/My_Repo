import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAaaConfig, useDeleteAaaConfig, useDeleteSsoSettings, useSaveAaaConfig, useSetSsoSettings, useSsoCatalogue, useSsoInbound, useSsoSettings, useTestAaaConfig, useTestSsoConnection } from '@/api/settings';
import { useDeleteSamlIdp, useIdentity, useM365Sso, useSaml, useSaveSamlIdp, useSetM365Sso, useSetSsoLink, useSsoLinkState, useTestSamlIdp } from '@/api/identity';
import { usePicker } from '@/api/admin';
import type { SsoInboundInput, SsoTestResult } from '@/api/types';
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
/** RADIUS/TACACS+ AAA (package 57): one fieldset per protocol, OFF by default,
 * allowlisted host, write-only shared secret, test before enable, full delete. */
function AaaSection({ ro }: { ro: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useAaaConfig(), save = useSaveAaaConfig(), test = useTestAaaConfig(), del = useDeleteAaaConfig();
  const [draft, setDraft] = useState<Partial<Record<'radius' | 'tacacs', {
    enabled: boolean; host: string; port: number; allowlist: string; secret: string;
    clear_secret: boolean; username: string; password: string; reason: string;
  }>>>({});
  const [results, setResults] = useState<Partial<Record<'radius' | 'tacacs', string>>>({});
  if (!q.data) return null;
  return (
    <fieldset data-testid="sso-aaa">
      <legend className="mb-1 text-sm font-semibold">{t('sso.aaa_title')}</legend>
      <p className="mb-2 text-xs text-mute">{t('sso.aaa_note')}</p>
      {(['radius', 'tacacs'] as const).map((protocol) => {
        const cur = q.data[protocol];
        const v = draft[protocol] ?? { enabled: cur.enabled, host: cur.host, port: cur.port,
          allowlist: cur.allowlist.join(', '), secret: '', clear_secret: false, username: '', password: '', reason: '' };
        const patch = (p: Partial<typeof v>) => setDraft({ ...draft, [protocol]: { ...v, ...p } });
        const allowlist = v.allowlist.split(',').map((x) => x.trim()).filter(Boolean);
        return (
          <div key={protocol} className="mb-4 space-y-2" data-testid={`sso-aaa-${protocol}`}>
            <p className="text-sm font-semibold">{t(protocol === 'radius' ? 'sso.aaa_radius' : 'sso.aaa_tacacs')}</p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" data-testid={`sso-aaa-${protocol}-enabled`} checked={v.enabled} disabled={ro}
                onChange={(e) => patch({ enabled: e.target.checked })} />{t('sso.aaa_enabled')}
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-sm font-semibold" htmlFor={`aaa-${protocol}-host`}>{t('sso.aaa_host')}</label>
                <input id={`aaa-${protocol}-host`} dir="ltr" maxLength={253} className="input mt-1 w-full"
                  data-testid={`sso-aaa-${protocol}-host`} value={v.host} disabled={ro}
                  onChange={(e) => patch({ host: e.target.value })} />
              </div>
              <div>
                <label className="block text-sm font-semibold" htmlFor={`aaa-${protocol}-port`}>{t('sso.aaa_port')}</label>
                <input id={`aaa-${protocol}-port`} type="number" min={1} max={65535} className="input mt-1 w-full"
                  data-testid={`sso-aaa-${protocol}-port`} value={v.port} disabled={ro}
                  onChange={(e) => patch({ port: Number(e.target.value) })} />
              </div>
              <div>
                <label className="block text-sm font-semibold" htmlFor={`aaa-${protocol}-allowlist`}>{t('sso.aaa_allowlist')}</label>
                <input id={`aaa-${protocol}-allowlist`} dir="ltr" maxLength={500} className="input mt-1 w-full"
                  data-testid={`sso-aaa-${protocol}-allowlist`} value={v.allowlist} disabled={ro}
                  onChange={(e) => patch({ allowlist: e.target.value })} />
              </div>
              <div>
                <label className="block text-sm font-semibold" htmlFor={`aaa-${protocol}-secret`}>{t('sso.aaa_secret')}</label>
                <input id={`aaa-${protocol}-secret`} dir="ltr" type="password" autoComplete="new-password" maxLength={500}
                  className="input mt-1 w-full" data-testid={`sso-aaa-${protocol}-secret`} value={v.secret} disabled={ro}
                  placeholder={t(cur.has_secret ? 'sso.aaa_secret_set' : 'sso.aaa_secret_empty')}
                  onChange={(e) => patch({ secret: e.target.value, clear_secret: false })} />
                {cur.has_secret && (
                  <label className="mt-1 flex items-center gap-2 text-xs">
                    <input type="checkbox" data-testid={`sso-aaa-${protocol}-secret-clear`} checked={v.clear_secret}
                      disabled={ro || !!v.secret} onChange={(e) => patch({ clear_secret: e.target.checked })} />
                    {t('sso.aaa_secret_clear')}
                  </label>
                )}
              </div>
              <div>
                <label className="block text-sm font-semibold" htmlFor={`aaa-${protocol}-user`}>{t('sso.aaa_test_user')}</label>
                <input id={`aaa-${protocol}-user`} dir="ltr" maxLength={254} className="input mt-1 w-full"
                  data-testid={`sso-aaa-${protocol}-test-user`} value={v.username} disabled={ro}
                  onChange={(e) => patch({ username: e.target.value })} />
              </div>
              <div>
                <label className="block text-sm font-semibold" htmlFor={`aaa-${protocol}-password`}>{t('sso.aaa_test_password')}</label>
                <input id={`aaa-${protocol}-password`} dir="ltr" type="password" autoComplete="new-password" maxLength={500}
                  className="input mt-1 w-full" data-testid={`sso-aaa-${protocol}-test-password`} value={v.password} disabled={ro}
                  onChange={(e) => patch({ password: e.target.value })} />
              </div>
              <div>
                <label className="block text-sm font-semibold" htmlFor={`aaa-${protocol}-reason`}>{t('sso.aaa_reason')}</label>
                <input id={`aaa-${protocol}-reason`} maxLength={1000} className="input mt-1 w-full"
                  data-testid={`sso-aaa-${protocol}-reason`} value={v.reason} disabled={ro}
                  onChange={(e) => patch({ reason: e.target.value })} />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button className="btn" data-testid={`sso-aaa-${protocol}-save`} disabled={ro || save.isPending || v.reason.trim().length < 3}
                onClick={() => save.mutate({ protocol, enabled: v.enabled, host: v.host.trim(), port: v.port, allowlist,
                  ...(v.secret ? { secret: v.secret } : {}), ...(v.clear_secret ? { clear_secret: true } : {}),
                  reason: v.reason.trim() },
                  { onSuccess: () => { toast(t('settings.audited')); setDraft({ ...draft, [protocol]: undefined }); } })}>
                {t('sso.aaa_save')}</button>
              <button className="btn" data-testid={`sso-aaa-${protocol}-test`}
                disabled={ro || test.isPending || !v.username || !v.password || v.reason.trim().length < 3}
                onClick={() => test.mutate({ protocol, username: v.username, password: v.password, reason: v.reason.trim() },
                  { onSuccess: (r) => setResults({ ...results, [protocol]: `${r.ok ? t('sso.test_ok') : t('sso.test_fail')} ${r.detail}` }) })}>
                {t('sso.aaa_test')}</button>
              <button className="btn" data-testid={`sso-aaa-${protocol}-delete`}
                disabled={ro || del.isPending || v.reason.trim().length < 3}
                onClick={() => del.mutate({ protocol, reason: v.reason.trim() },
                  { onSuccess: () => { toast(t('settings.audited')); setDraft({ ...draft, [protocol]: undefined }); } })}>
                {t('sso.aaa_delete')}</button>
              {results[protocol] && <span className="text-sm" role="status" data-testid={`sso-aaa-${protocol}-result`}>{results[protocol]}</span>}
            </div>
          </div>
        );
      })}
    </fieldset>
  );
}


/** Catalogue tab 3 + inbound field mapping (packages 10/57): catalogue
 * rows (web/report/mobile, OFF by default) and the admin mapping form that
 * applies one provider row (source = target per line, * = required,
 * fk:entity:source = target for a foreign-key link) through
 * POST /settings/sso/inbound onto the one identity link and outbox. */
function InboundSection({ ro }: { ro: boolean }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const L = (en: string, arText: string) => (ar ? arText : en);
  const toast = useToast();
  const cat = useSsoCatalogue(), apply = useSsoInbound();
  const [v, setV] = useState<{ protocol: SsoInboundInput['protocol']; external_id: string;
    field_map: string; row: string;
    conflict_policy: SsoInboundInput['conflict_policy']; reason: string }>({
    protocol: 'oidc', external_id: '',
    field_map: 'sub = external_id*\nemail = email*', row: '{\n  "sub": "",\n  "email": ""\n}',
    conflict_policy: 'manual', reason: '' });
  const [result, setResult] = useState('');
  const patch = (x: Partial<typeof v>) => setV({ ...v, ...x });
  const submit = () => {
    let row: Record<string, unknown>;
    try { row = JSON.parse(v.row) as Record<string, unknown>; }
    catch { setResult(L('The row is not valid JSON.', 'الصف ليس JSON صالحًا.')); return; }
    const field_map = v.field_map.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
      const required = l.endsWith('*');
      const [left, target] = l.replace(/\*$/, '').split('=').map((x) => x.trim());
      const fk = /^fk:([a-z_]+):(.+)$/.exec(left ?? '');
      return { source: fk ? fk[2]! : (left ?? ''), target: target ?? '',
        ...(required ? { required: true } : {}), ...(fk ? { fk_entity: fk[1]! } : {}) };
    });
    apply.mutate({ reason: v.reason.trim(), protocol: v.protocol,
      external_id: v.external_id.trim(), row, field_map,
      conflict_policy: v.conflict_policy },
    { onSuccess: (r) => { toast(L('Applied.', 'طُبّق.'));
        setResult(`${r.status} · ${JSON.stringify(r.mapped)}`); },
      onError: (e) => setResult(errText(e, t)) });
  };
  return (
    <fieldset data-testid="sso-inbound">
      <legend className="mb-1 text-sm font-semibold">
        {cat.data ? (ar ? cat.data.tab_label_ar : cat.data.tab_label_en) : L('Identity & security', 'الهوية والأمن')}
      </legend>
      <ul className="mb-2 space-y-1 text-sm" data-testid="sso-catalogue">
        {(cat.data?.report_rows ?? []).map((r) => (
          <li key={r.key} data-testid={`sso-catalogue-${r.key}`}>
            <span className="font-semibold">{ar ? r.label_ar : r.label_en}</span>
            {' · '}{r.enabled ? L('on', 'مفعّل') : L('off', 'متوقف')}
            {' · '}<span dir="ltr">{r.native_features}</span>
          </li>
        ))}
      </ul>
      <p className="mb-2 text-xs text-mute">{L(
        'Inbound field mapping: one source = target per line (* required, fk:entity:source = target links a local record). The mapped row lands on the one identity link; conflicts retry on the one outbox, then dead-letter.',
        'ربط حقول الوارد: مصدر = هدف في كل سطر (* إلزامي، fk:entity:source = target لربط سجل محلي). يصل الصف المربوط إلى رابط الهوية الواحد؛ والتعارض يُعاد على صندوق الصادر الواحد ثم يُحفظ كميت.')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="block text-sm font-semibold" htmlFor="sso-inbound-protocol">protocol</label>
          <select id="sso-inbound-protocol" dir="ltr" className="input mt-1 w-full"
            data-testid="sso-inbound-protocol" value={v.protocol} disabled={ro}
            onChange={(e) => patch({ protocol: e.target.value as typeof v.protocol })}>
            {(['oidc', 'saml', 'ldap', 'entra', 'radius', 'tacacs'] as const).map((x) =>
              <option key={x} value={x}>{x}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="sso-inbound-external">external_id</label>
          <input id="sso-inbound-external" dir="ltr" maxLength={200} className="input mt-1 w-full"
            data-testid="sso-inbound-external" value={v.external_id} disabled={ro}
            onChange={(e) => patch({ external_id: e.target.value })} />
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="sso-inbound-map">field_map</label>
          <textarea id="sso-inbound-map" dir="ltr" rows={3} maxLength={10000} className="input mt-1 w-full"
            data-testid="sso-inbound-map" value={v.field_map} disabled={ro}
            onChange={(e) => patch({ field_map: e.target.value })} />
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="sso-inbound-row">row (JSON)</label>
          <textarea id="sso-inbound-row" dir="ltr" rows={3} maxLength={20000} className="input mt-1 w-full"
            data-testid="sso-inbound-row" value={v.row} disabled={ro}
            onChange={(e) => patch({ row: e.target.value })} />
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="sso-inbound-policy">conflict_policy</label>
          <select id="sso-inbound-policy" dir="ltr" className="input mt-1 w-full"
            data-testid="sso-inbound-policy" value={v.conflict_policy} disabled={ro}
            onChange={(e) => patch({ conflict_policy: e.target.value as typeof v.conflict_policy })}>
            {(['manual', 'external_wins', 'local_wins', 'newest_wins'] as const).map((x) =>
              <option key={x} value={x}>{x}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-sm font-semibold" htmlFor="sso-inbound-reason">
            {L('Reason (written to the audit log)', 'السبب (يُكتب في سجل التدقيق)')}</label>
          <input id="sso-inbound-reason" maxLength={500} className="input mt-1 w-full"
            data-testid="sso-inbound-reason" value={v.reason} disabled={ro}
            onChange={(e) => patch({ reason: e.target.value })} />
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className="btn" data-testid="sso-inbound-apply"
          disabled={ro || apply.isPending || !v.external_id.trim() || v.reason.trim().length < 3}
          onClick={submit}>{L('Apply mapping', 'تطبيق الربط')}</button>
        {result && <span className="text-sm" role="status" data-testid="sso-inbound-result">{result}</span>}
      </div>
    </fieldset>
  );
}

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
      <label aria-label={t('sso.enabled')} className="flex items-start gap-2 text-sm">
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
          <label aria-label={t('sso.oidc_enabled')} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-oidc-enabled" checked={v.oidc_enabled} disabled={ro} onChange={(e) => patch({ oidc_enabled: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.oidc_enabled')}</span><span className="block text-xs text-mute">{t('sso.oidc_enabled_note')}</span></span>
          </label>
          <label aria-label={t('sso.jit')} className="flex items-start gap-2 text-sm">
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
          <label aria-label={t('sso.oidc_group_sync')} className="flex items-start gap-2 text-sm">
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
            <a className="btn" data-testid="sso-test-signin" href="/api/v1/auth/sso/oidc/sign-in?redirect_after=/admin/settings/security/sso">{t('sso.test_signin')}</a>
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
          <label aria-label={t('sso.saml_enabled')} className="flex items-start gap-2 text-sm">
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
            <label aria-label={t(`sso.${key}`)} key={field} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1" data-testid={`sso-${field}`} checked={v[field]} disabled={ro}
                onChange={(e) => patch({ [field]: e.target.checked } as Partial<Draft>)} />
              <span><span className="font-semibold">{t(`sso.${key}`)}</span>
                <span className="block text-xs text-mute">{t(`sso.${key}_note`)}</span></span>
            </label>
          ))}
          {testRow('saml', t('sso.test_saml'))}
          <p className="text-sm"><a className="btn" data-testid="sso-saml-logout" href="/api/v1/auth/sso/saml/sign-out">{t('sso.saml_logout')}</a>{' '}<a className="btn" data-testid="sso-oidc-rp-logout" href="/api/v1/auth/sso/oidc/rp-logout">{t('sso.oidc_rp_logout')}</a></p>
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
          <label aria-label={t('sso.ldap_enabled')} className="flex items-start gap-2 text-sm">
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
          <label aria-label={t('sso.ldap_group_sync')} className="flex items-start gap-2 text-sm">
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
          <label aria-label={t('sso.identity_enforce')} className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" data-testid="sso-enforce" checked={v.enforce_sso} disabled={ro}
              onChange={(e) => patch({ enforce_sso: e.target.checked })} />
            <span><span className="font-semibold">{t('sso.identity_enforce')}</span>
              <span className="block text-xs text-mute">{t('sso.identity_enforce_note')}</span></span>
          </label>
          <label aria-label={t('sso.identity_link_consent')} className="flex items-start gap-2 text-sm">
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

      <fieldset data-testid="sso-passkeys">
        <legend className="mb-1 text-sm font-semibold">{t('sso.passkeys_title')}</legend>
        <p className="text-xs text-mute">{t('sso.passkeys_note')}</p>
      </fieldset>

      <AaaSection ro={ro} />

      <InboundSection ro={ro} />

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
 * Identity panels (9633, completed 9634): the Microsoft 365 preset with full editing, the SAML
 * identity providers with full per-IdP editing and a test connection per provider, admin-consent
 * linking granted from the screen, and the SCIM status, beside the OIDC/SAML/LDAP settings above.
 * Every change is reasoned, step-up checked and audited; secrets are write-only.
 */
type IdpDraft = {
  id: string | null; version: number; label: string; label_ar: string; sort_order: number;
  entity_id: string; sso_url: string; slo_url: string; certificate: string; clear_cert: boolean;
  nameid_format: string; email_attribute: string; display_name_attribute: string;
  first_name_attribute: string; last_name_attribute: string; groups_attribute: string;
  group_sync_enabled: boolean; group_mapping: string; jit_provision: boolean;
  jit_require_allowed_domain: boolean; enforce_sso: boolean; allowed_domains: string;
  require_signed_assertions: boolean; clock_skew_seconds: number; metadata_url: string;
  metadata_xml: string; import_from_metadata_url: boolean; button_text_en: string;
  button_text_ar: string; enabled: boolean;
};
const emptyIdp = (): IdpDraft => ({
  id: null, version: 0, label: '', label_ar: '', sort_order: 0, entity_id: '', sso_url: '',
  slo_url: '', certificate: '', clear_cert: false,
  nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  email_attribute: 'email', display_name_attribute: 'displayName',
  first_name_attribute: 'givenName', last_name_attribute: 'surname', groups_attribute: 'groups',
  group_sync_enabled: false, group_mapping: '', jit_provision: false,
  jit_require_allowed_domain: true, enforce_sso: false, allowed_domains: '',
  require_signed_assertions: true, clock_skew_seconds: 300, metadata_url: '', metadata_xml: '',
  import_from_metadata_url: false, button_text_en: 'Sign in with SAML',
  button_text_ar: 'تسجيل الدخول عبر SAML', enabled: true,
});

function IdentityPanels({ ro }: { ro: boolean }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const preset = useM365Sso();
  const setPreset = useSetM365Sso();
  const saml = useSaml();
  const identity = useIdentity();
  const saveIdp = useSaveSamlIdp();
  const deleteIdp = useDeleteSamlIdp();
  const testIdp = useTestSamlIdp();
  const [presetDraft, setPresetDraft] = useState<null | {
    enabled: boolean; tenant_id: string; issuer_template: string; oidc_enabled: boolean;
    saml_enabled: boolean; scim_enabled: boolean; jit_provision: boolean; allowed_domains: string;
  }>(null);
  const [draft, setDraft] = useState<IdpDraft>(emptyIdp());
  const [dialog, setDialog] = useState<'preset' | 'idp' | 'consent' | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; version: number; label: string } | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; detail: string }>>({});
  const [consentSearch, setConsentSearch] = useState('');
  const [consentUser, setConsentUser] = useState<{ id: string; display_name: string } | null>(null);
  const [consentProvider, setConsentProvider] = useState<'oidc' | 'saml' | 'ldap'>('oidc');
  const [consentAllow, setConsentAllow] = useState(true);
  const picker = usePicker(consentUser ? '' : consentSearch);
  const linkState = useSsoLinkState(consentUser?.id ?? null);
  const setLink = useSetSsoLink();
  const cfg = preset.data?.config;
  const pv = presetDraft ?? (cfg ? {
    enabled: cfg.enabled, tenant_id: cfg.tenant_id, issuer_template: cfg.issuer_template,
    oidc_enabled: cfg.oidc_enabled, saml_enabled: cfg.saml_enabled, scim_enabled: cfg.scim_enabled,
    jit_provision: cfg.jit_provision, allowed_domains: cfg.allowed_domains.join(', '),
  } : null);
  const items = saml.data?.items ?? [];
  const patchPreset = (p: Partial<NonNullable<typeof pv>>) => { if (pv) setPresetDraft({ ...pv, ...p }); };
  const patch = (p: Partial<IdpDraft>) => setDraft((d) => ({ ...d, ...p }));
  const savePreset = (reason: string) => {
    if (!preset.data || !pv) return;
    setPreset.mutate({
      version: preset.data.version, reason,
      config: {
        enabled: pv.enabled, tenant_id: pv.tenant_id.trim(),
        issuer_template: pv.issuer_template.trim(), oidc_enabled: pv.oidc_enabled,
        saml_enabled: pv.saml_enabled, scim_enabled: pv.scim_enabled,
        jit_provision: pv.jit_provision,
        allowed_domains: pv.allowed_domains.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
      },
    }, { onSuccess: () => { toast(t('settings.audited')); setDialog(null); setPresetDraft(null); } });
  };
  const editIdp = (i: (typeof items)[number]) => setDraft({
    id: i.id, version: i.version, label: i.label, label_ar: i.label_ar ?? '',
    sort_order: i.sort_order ?? 0, entity_id: i.entity_id, sso_url: i.sso_url, slo_url: i.slo_url,
    certificate: '', clear_cert: false, nameid_format: i.nameid_format,
    email_attribute: i.email_attribute, display_name_attribute: i.display_name_attribute,
    first_name_attribute: i.first_name_attribute ?? 'givenName',
    last_name_attribute: i.last_name_attribute ?? 'surname', groups_attribute: i.groups_attribute,
    group_sync_enabled: i.group_sync_enabled,
    group_mapping: i.group_mapping.map((m) => `${m.idp_group} = ${m.local_group}`).join('\n'),
    jit_provision: i.jit_provision, jit_require_allowed_domain: i.jit_require_allowed_domain,
    enforce_sso: i.enforce_sso, allowed_domains: i.allowed_domains.join(', '),
    require_signed_assertions: i.require_signed_assertions,
    clock_skew_seconds: i.clock_skew_seconds, metadata_url: i.metadata_url, metadata_xml: '',
    import_from_metadata_url: false, button_text_en: i.button_text_en,
    button_text_ar: i.button_text_ar, enabled: i.enabled,
  });
  const saveDraftIdp = (reason: string) => {
    saveIdp.mutate({
      ...(draft.id ? { id: draft.id } : {}), version: draft.version,
      label: draft.label.trim(), label_ar: draft.label_ar.trim(), sort_order: draft.sort_order,
      entity_id: draft.entity_id.trim(), sso_url: draft.sso_url.trim(),
      ...(draft.slo_url.trim() ? { slo_url: draft.slo_url.trim() } : {}),
      ...(draft.certificate.trim() ? { certificate: draft.certificate.trim() } : {}),
      ...(draft.clear_cert ? { clear_cert: true } : {}),
      nameid_format: draft.nameid_format, email_attribute: draft.email_attribute.trim(),
      display_name_attribute: draft.display_name_attribute.trim(),
      first_name_attribute: draft.first_name_attribute.trim(),
      last_name_attribute: draft.last_name_attribute.trim(),
      groups_attribute: draft.groups_attribute.trim(),
      group_sync_enabled: draft.group_sync_enabled,
      group_mapping: draft.group_mapping.split('\n').map((l) => l.trim()).filter(Boolean)
        .map((l) => { const [a, ...rest] = l.split('='); return { idp_group: (a ?? '').trim(), local_group: rest.join('=').trim() }; })
        .filter((m) => m.idp_group && m.local_group),
      jit_provision: draft.jit_provision,
      jit_require_allowed_domain: draft.jit_require_allowed_domain,
      enforce_sso: draft.enforce_sso, enabled: draft.enabled,
      allowed_domains: draft.allowed_domains.split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
      require_signed_assertions: draft.require_signed_assertions,
      clock_skew_seconds: draft.clock_skew_seconds,
      ...(draft.metadata_url.trim() ? { metadata_url: draft.metadata_url.trim() } : {}),
      ...(draft.metadata_xml.trim() ? { metadata_xml: draft.metadata_xml.trim() } : {}),
      ...(draft.import_from_metadata_url ? { import_from_metadata_url: true } : {}),
      button_text_en: draft.button_text_en.trim(), button_text_ar: draft.button_text_ar.trim(),
      reason,
    }, {
      onSuccess: () => { toast(t('settings.audited')); setDialog(null); setDraft(emptyIdp()); },
    });
  };
  const field = (labelKey: string, testid: string, value: string,
    onChange: (v: string) => void, opts?: { ltr?: boolean; type?: string }) => (
    <div>
      <label className="block text-sm font-semibold" htmlFor={testid}>{t(labelKey)}</label>
      <input id={testid} dir={opts?.ltr ? 'ltr' : undefined} type={opts?.type ?? 'text'}
        className="input mt-1 w-full" data-testid={testid} value={value} disabled={ro}
        onChange={(e) => onChange(e.target.value)} />
    </div>
  );
  const check = (labelKey: string, testid: string, checked: boolean, onChange: (v: boolean) => void) => (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" data-testid={testid} checked={checked} disabled={ro}
        onChange={(e) => onChange(e.target.checked)} />
      {t(labelKey)}
    </label>
  );
  const linkedProviders = new Set((linkState.data?.linked ?? []).map((l) => l.provider));
  return (
    <div className="mt-3 space-y-4" data-testid="identity-panels">
      <div data-testid="identity-preset">
        <h3 className="text-sm font-semibold">{t('sso.identity_preset_title')}</h3>
        <p className="text-xs text-mute">{t('sso.identity_preset_note')}</p>
        {cfg && pv && (
          <>
            <p className="mt-1 text-sm" data-testid="identity-preset-state">
              {cfg.enabled ? t('sso.identity_preset_on') : t('sso.identity_preset_off')}
              {cfg.tenant_id ? ` · ${cfg.tenant_id}` : ''}
              {` · OIDC ${cfg.oidc_enabled ? '✓' : '—'} · SAML ${cfg.saml_enabled ? '✓' : '—'} · SCIM ${cfg.scim_enabled ? '✓' : '—'}`}
            </p>
            {!ro && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {field('sso.tenant', 'identity-preset-tenant', pv.tenant_id, (v) => patchPreset({ tenant_id: v }), { ltr: true })}
                {field('sso.identity_preset_issuer', 'identity-preset-issuer', pv.issuer_template, (v) => patchPreset({ issuer_template: v }), { ltr: true })}
                {field('sso.domains', 'identity-preset-domains', pv.allowed_domains, (v) => patchPreset({ allowed_domains: v }), { ltr: true })}
                <div className="grid gap-1">
                  {check('sso.identity_preset_on', 'identity-preset-enabled', pv.enabled, (v) => patchPreset({ enabled: v }))}
                  {check('sso.identity_preset_oidc', 'identity-preset-oidc', pv.oidc_enabled, (v) => patchPreset({ oidc_enabled: v }))}
                  {check('sso.identity_preset_saml', 'identity-preset-saml', pv.saml_enabled, (v) => patchPreset({ saml_enabled: v }))}
                  {check('sso.identity_preset_scim', 'identity-preset-scim', pv.scim_enabled, (v) => patchPreset({ scim_enabled: v }))}
                  {check('sso.identity_idp_jit', 'identity-preset-jit', pv.jit_provision, (v) => patchPreset({ jit_provision: v }))}
                </div>
                <div>
                  <button className="btn mt-1" data-testid="identity-preset-save" disabled={setPreset.isPending}
                    onClick={() => setDialog('preset')}>{t('sso.identity_preset_save')}</button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
      <div data-testid="identity-idps">
        <h3 className="text-sm font-semibold">{t('sso.identity_idps_title')}</h3>
        <p className="text-xs text-mute">{t('sso.identity_idps_note')}</p>
        {items.length === 0
          ? <p className="mt-1 text-sm text-mute" data-testid="identity-idps-empty">{t('sso.identity_idps_empty')}</p>
          : (
            <ul className="mt-1 space-y-2">
              {items.map((i) => (
                <li key={i.id} className="text-sm" data-testid={`identity-idp-${i.id}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{i18n.language === 'ar' && i.label_ar ? i.label_ar : i.label}</span>
                    <span dir="ltr" className="text-mute">{i.entity_id}</span>
                    <span>{i.enabled ? t('sso.identity_idp_enabled') : t('sso.identity_idp_disabled')}</span>
                    <span className="text-mute">{t('sso.identity_idp_linked', { count: i.linked_users })}</span>
                    {i.enforce_sso && <span>{t('sso.identity_enforce')}</span>}
                    {i.cert_expires_at && (
                      <span className="text-mute" data-testid={`identity-idp-cert-${i.id}`}>
                        {t('sso.identity_idp_cert_expires', { date: fmtDateTime(i.cert_expires_at, i18n.language === 'ar' ? 'ar' : 'en') })}
                        {i.cert_fingerprint ? ` · ${i.cert_fingerprint.slice(0, 16)}…` : ''}
                      </span>
                    )}
                    {!ro && (
                      <>
                        <button className="btn" data-testid={`identity-idp-edit-${i.id}`} onClick={() => editIdp(i)}>
                          {t('common.edit')}
                        </button>
                        <button className="btn" data-testid={`identity-idp-test-${i.id}`}
                          disabled={testIdp.isPending}
                          onClick={() => testIdp.mutate({ id: i.id }, {
                            onSuccess: (r) => setTestResults((prev) => ({ ...prev, [i.id]: r })),
                            onError: (e) => setTestResults((prev) => ({ ...prev, [i.id]: { ok: false, detail: errText(e, t) } })),
                          })}>
                          {t('sso.identity_idp_test')}
                        </button>
                        <button className="btn" data-testid={`identity-idp-delete-${i.id}`}
                          onClick={() => setDeleteTarget({ id: i.id, version: i.version, label: i.label })}>
                          {t('common.remove')}
                        </button>
                      </>
                    )}
                  </div>
                  {testResults[i.id] && (
                    <p className="mt-1 text-sm" role="status" data-testid={`identity-idp-test-result-${i.id}`}>
                      <span className={testResults[i.id]!.ok ? 'font-semibold text-state-done-fg' : 'font-semibold text-lateInk'}>
                        {t(testResults[i.id]!.ok ? 'sso.test_ok' : 'sso.test_fail')}
                      </span>{' '}{testResults[i.id]!.detail}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          )}
        {!ro && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {field('sso.identity_idp_label', 'identity-idp-label', draft.label, (v) => patch({ label: v }))}
            {field('sso.identity_idp_label_ar', 'identity-idp-label-ar', draft.label_ar, (v) => patch({ label_ar: v }))}
            {field('sso.identity_idp_sort', 'identity-idp-sort', String(draft.sort_order),
              (v) => patch({ sort_order: Number.parseInt(v, 10) || 0 }), { type: 'number' })}
            {field('sso.identity_idp_entity', 'identity-idp-entity', draft.entity_id, (v) => patch({ entity_id: v }), { ltr: true })}
            {field('sso.identity_idp_sso_url', 'identity-idp-sso-url', draft.sso_url, (v) => patch({ sso_url: v }), { ltr: true })}
            {field('sso.saml_idp_slo_url', 'identity-idp-slo-url', draft.slo_url, (v) => patch({ slo_url: v }), { ltr: true })}
            {field('sso.saml_idp_metadata_url', 'identity-idp-metadata-url', draft.metadata_url, (v) => patch({ metadata_url: v }), { ltr: true })}
            {field('sso.identity_idp_domains', 'identity-idp-domains', draft.allowed_domains, (v) => patch({ allowed_domains: v }), { ltr: true })}
            <div>
              <label className="block text-sm font-semibold" htmlFor="identity-idp-nameid">{t('sso.saml_nameid')}</label>
              <select id="identity-idp-nameid" className="input mt-1 w-full" data-testid="identity-idp-nameid"
                value={draft.nameid_format} onChange={(e) => patch({ nameid_format: e.target.value })}>
                {NAMEID_FORMATS.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
            </div>
            {field('sso.identity_idp_email_attr', 'identity-idp-email-attr', draft.email_attribute, (v) => patch({ email_attribute: v }), { ltr: true })}
            {field('sso.identity_idp_name_attr', 'identity-idp-name-attr', draft.display_name_attribute, (v) => patch({ display_name_attribute: v }), { ltr: true })}
            {field('sso.identity_idp_first_attr', 'identity-idp-first-attr', draft.first_name_attribute, (v) => patch({ first_name_attribute: v }), { ltr: true })}
            {field('sso.identity_idp_last_attr', 'identity-idp-last-attr', draft.last_name_attribute, (v) => patch({ last_name_attribute: v }), { ltr: true })}
            {field('sso.identity_idp_groups_attr', 'identity-idp-groups-attr', draft.groups_attribute, (v) => patch({ groups_attribute: v }), { ltr: true })}
            {field('sso.saml_clock_skew', 'identity-idp-skew', String(draft.clock_skew_seconds),
              (v) => patch({ clock_skew_seconds: Number.parseInt(v, 10) || 0 }), { type: 'number' })}
            {field('sso.identity_idp_button_en', 'identity-idp-button-en', draft.button_text_en, (v) => patch({ button_text_en: v }))}
            {field('sso.identity_idp_button_ar', 'identity-idp-button-ar', draft.button_text_ar, (v) => patch({ button_text_ar: v }))}
            <div className="sm:col-span-2">
              <label className="block text-sm font-semibold" htmlFor="identity-idp-cert">{t('sso.saml_idp_cert')}</label>
              <textarea id="identity-idp-cert" dir="ltr" className="input mt-1 w-full" rows={3}
                data-testid="identity-idp-cert" value={draft.certificate}
                onChange={(e) => patch({ certificate: e.target.value, clear_cert: false })} />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-semibold" htmlFor="identity-idp-metadata">{t('sso.identity_idp_metadata')}</label>
              <textarea id="identity-idp-metadata" dir="ltr" className="input mt-1 w-full" rows={4}
                data-testid="identity-idp-metadata" value={draft.metadata_xml}
                onChange={(e) => patch({ metadata_xml: e.target.value })} />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-sm font-semibold" htmlFor="identity-idp-group-mapping">{t('sso.saml_group_mapping')}</label>
              <textarea id="identity-idp-group-mapping" dir="ltr" className="input mt-1 w-full" rows={2}
                data-testid="identity-idp-group-mapping" value={draft.group_mapping}
                onChange={(e) => patch({ group_mapping: e.target.value })} />
            </div>
            {check('sso.identity_idp_jit', 'identity-idp-jit', draft.jit_provision, (v) => patch({ jit_provision: v }))}
            {check('sso.identity_idp_jit_domain', 'identity-idp-jit-domain', draft.jit_require_allowed_domain, (v) => patch({ jit_require_allowed_domain: v }))}
            {check('sso.identity_enforce', 'identity-idp-enforce', draft.enforce_sso, (v) => patch({ enforce_sso: v }))}
            {check('sso.identity_idp_enabled', 'identity-idp-enabled', draft.enabled, (v) => patch({ enabled: v }))}
            {check('sso.saml_require_signed', 'identity-idp-signed', draft.require_signed_assertions, (v) => patch({ require_signed_assertions: v }))}
            {check('sso.saml_group_sync', 'identity-idp-group-sync', draft.group_sync_enabled, (v) => patch({ group_sync_enabled: v }))}
            {check('sso.saml_import_from_metadata_url', 'identity-idp-import-url', draft.import_from_metadata_url, (v) => patch({ import_from_metadata_url: v }))}
            {draft.id && check('sso.saml_idp_cert_clear', 'identity-idp-cert-clear', draft.clear_cert, (v) => patch({ clear_cert: v }))}
            <p className="text-xs text-mute sm:col-span-2" data-testid="identity-idp-domain-note">{t('sso.identity_idp_domain_note')}</p>
            <div className="flex flex-wrap gap-2">
              <button className="btn" data-testid="identity-idp-add"
                disabled={saveIdp.isPending || !draft.label.trim()
                  || (!draft.metadata_xml.trim() && !draft.import_from_metadata_url
                    && (!draft.entity_id.trim() || !draft.sso_url.trim()))}
                onClick={() => setDialog('idp')}>
                {t(draft.id ? 'sso.identity_idp_save' : 'sso.identity_idp_add')}
              </button>
              {draft.id && (
                <button className="btn" data-testid="identity-idp-new" onClick={() => setDraft(emptyIdp())}>
                  {t('sso.identity_idp_new')}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
      <div data-testid="identity-consent">
        <h3 className="text-sm font-semibold">{t('sso.identity_consent_title')}</h3>
        <p className="text-xs text-mute">{t('sso.identity_consent_note')}</p>
        {!ro && (
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            <div>
              <label className="block text-sm font-semibold" htmlFor="identity-consent-search">{t('sso.identity_consent_user')}</label>
              <input id="identity-consent-search" className="input mt-1 w-full" data-testid="identity-consent-search"
                value={consentUser ? consentUser.display_name : consentSearch}
                onChange={(e) => { setConsentUser(null); setConsentSearch(e.target.value); }} />
              {!consentUser && (picker.data ?? []).length > 0 && (
                <ul className="mt-1 space-y-1">
                  {(picker.data ?? []).map((u) => (
                    <li key={u.id}>
                      <button className="btn" data-testid={`identity-consent-user-${u.id}`}
                        onClick={() => setConsentUser({ id: u.id, display_name: u.display_name })}>
                        {u.display_name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div>
              <label className="block text-sm font-semibold" htmlFor="identity-consent-provider">{t('sso.identity_consent_provider')}</label>
              <select id="identity-consent-provider" className="input mt-1 w-full" data-testid="identity-consent-provider"
                value={consentProvider} onChange={(e) => setConsentProvider(e.target.value as 'oidc' | 'saml' | 'ldap')}>
                <option value="oidc">OIDC</option>
                <option value="saml">SAML</option>
                <option value="ldap">LDAP</option>
              </select>
            </div>
            {check('sso.identity_consent_allow', 'identity-consent-allow', consentAllow, setConsentAllow)}
            <div>
              <button className="btn" data-testid="identity-consent-save"
                disabled={!consentUser || setLink.isPending
                  || (consentAllow && linkedProviders.has(consentProvider))}
                onClick={() => setDialog('consent')}>
                {t('sso.identity_consent_save')}
              </button>
            </div>
            {consentUser && linkState.data && (
              <p className="text-sm sm:col-span-2" data-testid="identity-consent-state">
                {linkState.data.email}
                {` · OIDC ${linkState.data.oidc_link_allowed ? '✓' : '—'}`
                  + ` · SAML ${linkState.data.saml_link_allowed ? '✓' : '—'}`
                  + ` · LDAP ${linkState.data.ldap_link_allowed ? '✓' : '—'}`}
                {linkedProviders.size > 0
                  ? ` · ${t('sso.identity_consent_linked', { providers: [...linkedProviders].join(', ') })}`
                  : ''}
              </p>
            )}
            {consentUser && consentAllow && linkedProviders.has(consentProvider) && (
              <p className="text-sm text-lateInk sm:col-span-2" role="alert" data-testid="identity-consent-already">
                {t('sso.identity_consent_already')}
              </p>
            )}
          </div>
        )}
      </div>
      <div data-testid="identity-scim">
        <h3 className="text-sm font-semibold">{t('sso.identity_scim_title')}</h3>
        <p className="text-sm">
          {identity.data?.scim.enabled ? t('sso.scim_enabled') : t('sso.scim_disabled')}{' '}
          {identity.data?.scim.has_token ? t('sso.scim_token_set') : t('sso.scim_token_missing')}
          {identity.data?.scim.endpoint ? (
            <>{' '}<span dir="ltr" className="text-mute" data-testid="identity-scim-endpoint">{identity.data.scim.endpoint}</span></>
          ) : null}
        </p>
        <p className="text-xs text-mute">{t('sso.identity_scim_note')}</p>
      </div>
      {dialog && (
        <FormDialog open onClose={() => setDialog(null)} testid="identity-dialog" title={t('sso.identity_title')}
          busy={setPreset.isPending || saveIdp.isPending || setLink.isPending}
          error={setPreset.isError ? errText(setPreset.error, t)
            : saveIdp.isError ? errText(saveIdp.error, t)
            : setLink.isError ? errText(setLink.error, t) : null}
          onSubmit={(reason) => {
            if (dialog === 'preset') savePreset(reason);
            else if (dialog === 'idp') saveDraftIdp(reason);
            else if (consentUser) {
              setLink.mutate(
                { userId: consentUser.id, provider: consentProvider, allow: consentAllow, reason },
                { onSuccess: () => { toast(t('settings.audited')); setDialog(null); } });
            }
          }}>
          <p className="text-sm text-mute">{t('sso.confirm')}</p>
        </FormDialog>
      )}
      {deleteTarget && (
        <FormDialog open onClose={() => setDeleteTarget(null)} testid="identity-idp-delete-dialog"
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
