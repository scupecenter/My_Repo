import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeleteSamlIdp, useExtSettings, useM365Sso, useSaml, useSaveExt, useSaveSamlIdp, useSetM365Sso, useSetSamlSp, type M365Config, type SamlIdp, type SamlIdpInput } from '@/api/identity';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { SsoSettings } from './Sso';

const blankIdp: SamlIdpInput = { entity_id: '', label: '', sso_url: '', slo_url: '', certificate: '', nameid_format: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress', email_attribute: 'email', first_name_attribute: 'givenName', last_name_attribute: 'surname', jit_provision: false, enforce_sso: false, allowed_domains: [], enabled: false, reason: '' };
const domains = (s: string) => s.split(/[\s,]+/).map((d) => d.trim().toLowerCase()).filter(Boolean);
const Check = ({ id, label, checked, onChange, disabled }: { id: string; label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => (
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid={id} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />{label}</label>
);
const Field = ({ id, label, value, onChange, dir = 'ltr', type = 'text', ph }: { id: string; label: string; value: string; onChange: (v: string) => void; dir?: 'ltr' | 'rtl'; type?: string; ph?: string }) => (
  <div><label className="block text-sm font-semibold" htmlFor={id}>{label}</label><input id={id} data-testid={id} dir={dir} type={type} className="input mt-1 w-full" value={value} placeholder={ph} onChange={(e) => onChange(e.target.value)} /></div>
);

/** Microsoft 365 / Entra ID preset (migration 8910): which carriers the organization uses with its Entra tenant. */
function EntraPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useM365Sso(), set = useSetM365Sso();
  const [draft, setDraft] = useState<M365Config | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="m365-loading" />;
  const cur = q.data, v = draft ?? cur.config, edit = cur.can_edit;
  const patch = (p: Partial<M365Config>) => setDraft({ ...v, ...p });
  const dirty = JSON.stringify(v) !== JSON.stringify(cur.config);
  const invalid = v.enabled && !v.tenant_id.trim();
  return (
    <section className="card space-y-3 p-4" data-testid="identity-entra">
      <div><h2 className="font-bold">{t('identityPage.entra_title')}</h2><p className="text-sm text-mute">{t('identityPage.entra_note')}</p></div>
      <Check id="m365-enabled" label={t('identityPage.entra_enabled')} checked={v.enabled} disabled={!edit} onChange={(enabled) => patch(enabled ? { enabled } : { enabled, oidc_enabled: false, saml_enabled: false, scim_enabled: false })} />
      <Field id="m365-tenant" label={t('identityPage.entra_tenant')} value={v.tenant_id} onChange={(tenant_id) => patch({ tenant_id })} ph="contoso.onmicrosoft.com" />
      <div className="flex flex-wrap gap-4">
        <Check id="m365-oidc" label="OIDC" checked={v.oidc_enabled} disabled={!edit || !v.enabled} onChange={(oidc_enabled) => patch({ oidc_enabled })} />
        <Check id="m365-saml" label="SAML" checked={v.saml_enabled} disabled={!edit || !v.enabled} onChange={(saml_enabled) => patch({ saml_enabled })} />
        <Check id="m365-scim" label="SCIM" checked={v.scim_enabled} disabled={!edit || !v.enabled} onChange={(scim_enabled) => patch({ scim_enabled })} />
        <Check id="m365-jit" label={t('identityPage.jit')} checked={v.jit_provision} disabled={!edit || !v.enabled} onChange={(jit_provision) => patch({ jit_provision })} />
      </div>
      <Field id="m365-domains" label={t('identityPage.domains')} value={v.allowed_domains.join(', ')} onChange={(s) => patch({ allowed_domains: domains(s) })} />
      <p className="text-xs text-mute">{t('identityPage.entra_off_note')}</p>
      {edit && <button className="btn btn-accent" data-testid="m365-save" disabled={!dirty || invalid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && <FormDialog open onClose={() => setOpen(false)} testid="m365-dialog" title={t('identityPage.entra_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
        onSubmit={(reason) => set.mutate({ version: cur.version, config: v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })} />}
    </section>
  );
}

/** SAML: the service provider and the identity providers. */
function SamlPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSaml(), setSp = useSetSamlSp(), saveIdp = useSaveSamlIdp(), delIdp = useDeleteSamlIdp();
  const [sp, setSpDraft] = useState<{ entity_id: string; acs_url: string; enabled: boolean } | null>(null);
  const [spOpen, setSpOpen] = useState(false);
  const [idp, setIdp] = useState<{ id?: string; version: number; f: SamlIdpInput } | null>(null);
  const [del, setDel] = useState<SamlIdp | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="saml-loading" />;
  const cur = q.data, s = sp ?? { entity_id: cur.sp.entity_id, acs_url: cur.sp.acs_url, enabled: cur.sp.enabled };
  const dirty = !!sp && JSON.stringify(sp) !== JSON.stringify({ entity_id: cur.sp.entity_id, acs_url: cur.sp.acs_url, enabled: cur.sp.enabled });
  const fp = (p: Partial<SamlIdpInput>) => idp && setIdp({ ...idp, f: { ...idp.f, ...p } });
  const toEdit = (i: SamlIdp) => setIdp({ id: i.id, version: i.version, f: { ...blankIdp, entity_id: i.entity_id, label: i.label, sso_url: i.sso_url, slo_url: i.slo_url ?? '', nameid_format: i.nameid_format, email_attribute: i.email_attribute, first_name_attribute: i.first_name_attribute, last_name_attribute: i.last_name_attribute, jit_provision: i.jit_provision, enforce_sso: i.enforce_sso, allowed_domains: i.allowed_domains, enabled: i.enabled } });
  return (
    <section className="card space-y-3 p-4" data-testid="identity-saml">
      <div><h2 className="font-bold">{t('identityPage.saml_title')}</h2><p className="text-sm text-mute">{t('identityPage.saml_note')}</p></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field id="saml-sp-entity" label={t('identityPage.sp_entity')} value={s.entity_id} onChange={(entity_id) => setSpDraft({ ...s, entity_id })} />
        <Field id="saml-sp-acs" label={t('identityPage.sp_acs')} value={s.acs_url} onChange={(acs_url) => setSpDraft({ ...s, acs_url })} />
      </div>
      <Check id="saml-sp-enabled" label={t('identityPage.saml_enabled')} checked={s.enabled} onChange={(enabled) => setSpDraft({ ...s, enabled })} />
      <button className="btn btn-accent" data-testid="saml-sp-save" disabled={!dirty} onClick={() => setSpOpen(true)}>{t('common.save')}</button>
      <h3 className="pt-2 font-semibold">{t('identityPage.idps')}</h3>
      <ul className="space-y-2" data-testid="saml-idps">
        {cur.items.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded border p-2 text-sm" data-testid={`saml-idp-${i.id}`}>
            <span className="min-w-0 break-all"><b>{i.label}</b> <span className="text-mute" dir="ltr">{i.entity_id}</span> {i.enabled ? '' : `(${t('identityPage.off')})`}</span>
            <span className="flex gap-2"><button className="btn px-2 py-1 text-xs" onClick={() => toEdit(i)}>{t('common.edit')}</button><button className="btn px-2 py-1 text-xs" onClick={() => setDel(i)}>{t('common.delete')}</button></span>
          </li>
        ))}
        {cur.items.length === 0 && <li className="text-sm text-mute">{t('identityPage.no_idps')}</li>}
      </ul>
      <button className="btn" data-testid="saml-idp-add" onClick={() => setIdp({ version: 0, f: blankIdp })}>{t('identityPage.add_idp')}</button>
      {spOpen && <FormDialog open onClose={() => setSpOpen(false)} testid="saml-sp-dialog" title={t('identityPage.saml_title')} busy={setSp.isPending} error={setSp.isError ? errText(setSp.error, t) : null}
        onSubmit={(reason) => setSp.mutate({ version: cur.sp.version, ...s, reason }, { onSuccess: () => { toast(t('settings.audited')); setSpOpen(false); setSpDraft(null); } })} />}
      {idp && <FormDialog open wide onClose={() => setIdp(null)} testid="saml-idp-dialog" title={t('identityPage.idps')} busy={saveIdp.isPending} error={saveIdp.isError ? errText(saveIdp.error, t) : null}
        onSubmit={(reason) => saveIdp.mutate({ id: idp.id, version: idp.version, ...idp.f, reason }, { onSuccess: () => { toast(t('settings.audited')); setIdp(null); } })}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="idp-label" label={t('identityPage.label')} value={idp.f.label} onChange={(label) => fp({ label })} dir="rtl" />
          <Field id="idp-entity" label={t('identityPage.idp_entity')} value={idp.f.entity_id} onChange={(entity_id) => fp({ entity_id })} />
          <Field id="idp-sso" label={t('identityPage.idp_sso')} value={idp.f.sso_url} onChange={(sso_url) => fp({ sso_url })} />
          <Field id="idp-slo" label={t('identityPage.idp_slo')} value={idp.f.slo_url} onChange={(slo_url) => fp({ slo_url })} />
          <Field id="idp-email" label={t('identityPage.attr_email')} value={idp.f.email_attribute} onChange={(email_attribute) => fp({ email_attribute })} />
          <Field id="idp-domains" label={t('identityPage.domains')} value={idp.f.allowed_domains.join(', ')} onChange={(s2) => fp({ allowed_domains: domains(s2) })} />
        </div>
        <label className="mt-2 block text-sm font-semibold" htmlFor="idp-cert">{t('identityPage.idp_cert')}</label>
        <textarea id="idp-cert" data-testid="idp-cert" dir="ltr" rows={4} className="input w-full" value={idp.f.certificate} onChange={(e) => fp({ certificate: e.target.value })} />
        <div className="mt-2 flex flex-wrap gap-4">
          <Check id="idp-jit" label={t('identityPage.jit')} checked={idp.f.jit_provision} onChange={(jit_provision) => fp({ jit_provision })} />
          <Check id="idp-enforce" label={t('identityPage.enforce')} checked={idp.f.enforce_sso} onChange={(enforce_sso) => fp({ enforce_sso })} />
          <Check id="idp-enabled" label={t('identityPage.enabled')} checked={idp.f.enabled} onChange={(enabled) => fp({ enabled })} />
        </div>
      </FormDialog>}
      {del && <FormDialog open onClose={() => setDel(null)} testid="saml-del-dialog" title={t('identityPage.delete_idp', { name: del.label })} busy={delIdp.isPending} error={delIdp.isError ? errText(delIdp.error, t) : null}
        onSubmit={(reason) => delIdp.mutate({ id: del.id, reason }, { onSuccess: () => { toast(t('settings.audited')); setDel(null); } })} />}
    </section>
  );
}

/** SCIM provisioning: on or off, and the write-only bearer token (16 characters or more). */
function ScimPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useExtSettings(), save = useSaveExt();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [secret, setSecret] = useState('');
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="scim-loading" />;
  const cur = q.data.items.find((x) => x.kind === 'scim');
  const en = enabled ?? cur?.enabled ?? false;
  const dirty = en !== (cur?.enabled ?? false) || secret.length > 0;
  const bad = secret.length > 0 && secret.length < 16;
  return (
    <section className="card space-y-3 p-4" data-testid="identity-scim">
      <div><h2 className="font-bold">{t('identityPage.scim_title')}</h2><p className="text-sm text-mute">{t('identityPage.scim_note')}</p></div>
      <Check id="scim-enabled" label={t('identityPage.scim_enabled')} checked={en} onChange={setEnabled} />
      <Field id="scim-secret" type="password" label={t('identityPage.scim_secret')} value={secret} onChange={setSecret} ph={cur?.has_secret ? t('identityPage.secret_keep') : ''} />
      {bad && <p className="text-xs text-danger" data-testid="scim-secret-short">{t('identityPage.scim_secret_short')}</p>}
      <p className="text-xs text-mute">{cur?.has_secret ? t('identityPage.secret_set') : t('identityPage.secret_none')}</p>
      <button className="btn btn-accent" data-testid="scim-save" disabled={!dirty || bad || (en && !cur?.has_secret && secret.length < 16)} onClick={() => setOpen(true)}>{t('common.save')}</button>
      {open && <FormDialog open onClose={() => setOpen(false)} testid="scim-dialog" title={t('identityPage.scim_title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
        onSubmit={(reason) => save.mutate({ kind: 'scim', enabled: en, config: cur?.config ?? {}, secret: secret || undefined, clear_secret: false, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setEnabled(null); setSecret(''); } })} />}
    </section>
  );
}

/** Settings > Security > Identity (GAP2-05): one place for every way people sign in or are provisioned. Local sign-in stays the fallback. */
export function SignInIdentitySettings() {
  const { t } = useTranslation();
  return (
    <div className="space-y-4" data-testid="page-identity">
      <header><h1 className="flex items-center gap-2 text-lg font-bold"><ShieldCheck size={18} aria-hidden />{t('identityPage.title')}</h1><p className="text-sm text-mute">{t('identityPage.note')}</p></header>
      <div className="grid gap-4 lg:grid-cols-2">
        <EntraPanel />
        <SsoSettings />
        <SamlPanel />
        <ScimPanel />
      </div>
    </div>
  );
}
