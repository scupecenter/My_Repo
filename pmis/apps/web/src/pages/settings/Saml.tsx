import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { NAMEID_FORMATS, samlLoginUrl, samlUrls, useAllowSamlLink, useDeleteSamlIdp, useSaml, useSaveSamlIdp, useSetSamlSp, type SamlIdp, type SamlIdpInput } from '@/api/saml';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';

const EMPTY: SamlIdpInput = {
  entity_id: '', label: '', sso_url: '', slo_url: null, certificate: '', nameid_format: NAMEID_FORMATS[0], enabled: true, jit_provision: false, enforce_sso: false, reason: '',
  email_attribute: 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress',
  first_name_attribute: 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname',
  last_name_attribute: 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname',
};
const DOMAIN = /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
const domainsOf = (v: string) => v.split(/[\s,;]+/).map((x) => x.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
const https = (v: string) => /^https:\/\/[^/\s]+/.test(v.trim());
const pem = (v: string) => /^-----BEGIN CERTIFICATE-----/.test(v.trim()) && /-----END CERTIFICATE-----$/.test(v.trim());

/**
 * Settings, Integrations, SAML (FT-03, migration 4264): the service provider (off by default) and the identity providers. The certificate is never read
 * back, only its SHA-256, so a save always carries the pasted certificate. Every change needs a reason, If-Match and is audited. Test sign-in opens the
 * real redirect in a new tab.
 */
export function SamlScreen() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useSaml();
  const setSp = useSetSamlSp(), saveIdp = useSaveSamlIdp(), delIdp = useDeleteSamlIdp();
  const urls = samlUrls();
  const [sp, setSpDraft] = useState<{ entity_id: string; acs_url: string; enabled: boolean } | null>(null);
  const [spOpen, setSpOpen] = useState(false);
  const [edit, setEdit] = useState<{ id: string | null; version: number; f: SamlIdpInput; sha?: string | null; had?: boolean; domains: string } | null>(null);
  const [del, setDel] = useState<SamlIdp | null>(null);
  const allow = useAllowSamlLink();
  const [uq, setUq] = useState('');
  const [pick, setPick] = useState<{ id: string; name: string } | null>(null);
  const [linkOp, setLinkOp] = useState<boolean | null>(null);
  const [done, setDone] = useState<{ id: string; name: string; allowed: boolean }[]>([]);
  const found = usePicker(uq).data ?? [];
  if (!q.data) return <section className="card p-4" data-testid="page-saml"><QueryFallback queries={[q]} testid="saml-loading" /></section>;
  const cur = q.data.sp;
  const s = sp ?? { entity_id: cur.entity_id, acs_url: cur.acs_url || urls.acs, enabled: cur.enabled };
  const dirty = sp !== null && (s.entity_id !== cur.entity_id || s.acs_url !== cur.acs_url || s.enabled !== cur.enabled);
  const spBad = !s.entity_id.trim() || !https(s.acs_url);
  const f = edit?.f;
  const set = <K extends keyof SamlIdpInput>(k: K, v: SamlIdpInput[K]) => edit && setEdit({ ...edit, f: { ...edit.f, [k]: v } });
  const doms = domainsOf(edit?.domains ?? '');
  const idpBad = !f || doms.some((d) => !DOMAIN.test(d)) || !f.entity_id.trim() || !f.label.trim() || !https(f.sso_url) || (!!f.slo_url?.trim() && !https(f.slo_url)) || (!!f.certificate?.trim() ? !pem(f.certificate) : !edit?.id) || !f.email_attribute.trim() || !f.first_name_attribute.trim() || !f.last_name_attribute.trim();
  return (
    <div className="space-y-4" data-testid="page-saml">
      <section className="card space-y-3 p-4" data-testid="saml-sp">
        <h2 className="font-bold">{t('saml.title')}</h2>
        <p className="text-sm text-mute">{t('saml.note')}</p>
        <label className="flex items-center gap-2 text-sm font-semibold">
          <input type="checkbox" data-testid="saml-enabled" checked={s.enabled} onChange={(e) => setSpDraft({ ...s, enabled: e.target.checked })} />{t('saml.enabled')}
        </label>
        <p className="ps-6 text-xs text-mute">{t('saml.enabled_hint')}</p>
        <label className="block text-sm">{t('saml.sp_entity')}<input className="input mt-1 mono" dir="ltr" data-testid="saml-sp-entity" value={s.entity_id} maxLength={512} onChange={(e) => setSpDraft({ ...s, entity_id: e.target.value })} /></label>
        <label className="block text-sm">{t('saml.acs')}<input className="input mt-1 mono" dir="ltr" data-testid="saml-sp-acs" value={s.acs_url} onChange={(e) => setSpDraft({ ...s, acs_url: e.target.value })} /></label>
        <p className="text-xs text-mute">{t('saml.acs_hint')}</p>
        <p className="break-all text-sm"><b>{t('saml.metadata')}:</b> <a className="mono text-link hover:underline" dir="ltr" data-testid="saml-metadata" href={urls.metadata} target="_blank" rel="noopener noreferrer">{urls.metadata}</a></p>
        {spBad && <p role="alert" className="text-sm text-lateInk" data-testid="saml-sp-error">{t('saml.sp_invalid')}</p>}
        <button className="btn btn-accent" data-testid="saml-sp-save" disabled={!dirty || spBad} onClick={() => setSpOpen(true)}>{t('common.save')}</button>
      </section>

      <section className="card space-y-3 p-4" data-testid="saml-idps">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="flex-1 font-bold">{t('saml.idps')}</h3>
          <button className="btn" data-testid="saml-idp-add" onClick={() => setEdit({ id: null, version: 0, f: EMPTY, domains: '' })}><Plus size={14} />{t('saml.add_idp')}</button>
        </div>
        {q.data.items.length === 0 && <p className="text-sm text-mute" data-testid="saml-idps-empty">{t('saml.none')}</p>}
        <ul className="space-y-2">
          {q.data.items.map((i) => (
            <li key={i.id} className="rounded-md bg-card2 p-3 text-sm" data-testid={`saml-idp-${i.id}`}>
              <div className="flex flex-wrap items-center gap-2">
                <b className="flex-1">{i.label}</b>
                <span className="chip">{i.enabled ? t('saml.on') : t('saml.off')}</span>
                {i.enforce_sso && <span className="chip">{t('saml.enforced')}</span>}
              </div>
              <p className="mono break-all text-xs text-mute" dir="ltr">{i.entity_id}</p>
              <p className="text-xs text-mute">{t('saml.linked', { n: i.linked_users ?? 0 })}{i.cert_sha256 ? ` · SHA-256 ${i.cert_sha256.slice(0, 16)}…` : ''}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <button className="btn" data-testid={`saml-idp-edit-${i.id}`} onClick={() => setEdit({ id: i.id, version: i.version, sha: i.cert_sha256, f: { ...EMPTY, ...i, slo_url: i.slo_url ?? null, certificate: '', reason: '' }, had: (i.allowed_domains ?? []).length > 0, domains: (i.allowed_domains ?? []).join(', ') })}><Pencil size={14} />{t('saml.edit')}</button>
                <a className={`btn ${cur.enabled && i.enabled ? '' : 'pointer-events-none opacity-50'}`} aria-disabled={!(cur.enabled && i.enabled)} data-testid={`saml-idp-test-${i.id}`} href={samlLoginUrl(i.id)} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{t('saml.test_login')}</a>
                <button className="btn btn-ghost" data-testid={`saml-idp-delete-${i.id}`} onClick={() => setDel(i)}><Trash2 size={14} />{t('saml.delete')}</button>
              </div>
            </li>
          ))}
        </ul>
        <p className="text-xs text-mute">{t('saml.test_hint')}</p>
      </section>

      <section className="card space-y-3 p-4" data-testid="saml-links">
        <h3 className="font-bold">{t('saml.links_title')}</h3>
        <p className="text-sm text-mute">{t('saml.links_note')}</p>
        <label className="block text-sm">{t('saml.links_find')}<input className="input mt-1" data-testid="saml-link-search" value={uq} onChange={(e) => { setUq(e.target.value); setPick(null); }} /></label>
        {!pick && found.length > 0 && (
          <ul className="max-h-48 divide-y divide-line overflow-auto rounded-md border border-line text-sm" data-testid="saml-link-results">
            {found.map((u) => <li key={u.id}><button type="button" className="w-full px-3 py-2 text-start hover:bg-card2" data-testid={`saml-link-pick-${u.id}`} onClick={() => setPick({ id: u.id, name: u.display_name })}>{u.display_name}</button></li>)}
          </ul>
        )}
        {pick && (
          <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="saml-link-picked">
            <b className="flex-1">{pick.name}</b>
            <button className="btn btn-accent" data-testid="saml-link-allow" onClick={() => setLinkOp(true)}>{t('saml.link_allow')}</button>
            <button className="btn" data-testid="saml-link-revoke" onClick={() => setLinkOp(false)}>{t('saml.link_revoke')}</button>
          </div>
        )}
        {done.length > 0 && <ul className="text-sm" data-testid="saml-link-done">{done.map((d, i) => <li key={i}>{d.name}: {d.allowed ? t('saml.link_is_allowed') : t('saml.link_is_taken_back')}</li>)}</ul>}
      </section>

      {pick && linkOp !== null && (
        <FormDialog open onClose={() => setLinkOp(null)} testid="saml-link-dialog" title={linkOp ? t('saml.link_allow') : t('saml.link_revoke')} description={pick.name} busy={allow.isPending} error={allow.isError ? errText(allow.error, t) : null}
          onSubmit={(reason) => allow.mutate({ user_id: pick.id, allowed: linkOp, reason }, { onSuccess: (r) => { toast(t('settings.audited')); setDone([...done, { id: pick.id, name: pick.name, allowed: r.saml_link_allowed }]); setLinkOp(null); setPick(null); setUq(''); } })} />
      )}
      {spOpen && (
        <FormDialog open onClose={() => setSpOpen(false)} testid="saml-sp-dialog" title={t('saml.title')} busy={setSp.isPending} error={setSp.isError ? errText(setSp.error, t) : null}
          onSubmit={(reason) => setSp.mutate({ version: cur.version, ...s, reason }, { onSuccess: () => { toast(t('settings.audited')); setSpOpen(false); setSpDraft(null); } })} />
      )}
      {edit && f && (
        <FormDialog open wide onClose={() => setEdit(null)} testid="saml-idp-dialog" title={edit.id ? t('saml.edit') : t('saml.add_idp')} busy={saveIdp.isPending} disabled={idpBad}
          error={saveIdp.isError ? errText(saveIdp.error, t) : null}
          onSubmit={(reason) => saveIdp.mutate({ id: edit.id, version: edit.version, body: { ...f, certificate: f.certificate?.trim() || undefined, slo_url: f.slo_url?.trim() || null, reason, ...(doms.length || edit.had ? { allowed_domains: doms } : {}) } }, { onSuccess: () => { toast(t('settings.audited')); setEdit(null); } })}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">{t('saml.label')}<input className="input mt-1" data-testid="saml-idp-label" value={f.label} maxLength={120} onChange={(e) => set('label', e.target.value)} /></label>
            <label className="block text-sm">{t('saml.idp_entity')}<input className="input mt-1 mono" dir="ltr" data-testid="saml-idp-entity" value={f.entity_id} maxLength={512} onChange={(e) => set('entity_id', e.target.value)} /></label>
            <label className="block text-sm">{t('saml.sso_url')}<input className="input mt-1 mono" dir="ltr" data-testid="saml-idp-sso" value={f.sso_url} onChange={(e) => set('sso_url', e.target.value)} /></label>
            <label className="block text-sm">{t('saml.slo_url')}<input className="input mt-1 mono" dir="ltr" data-testid="saml-idp-slo" value={f.slo_url ?? ''} onChange={(e) => set('slo_url', e.target.value)} /></label>
            <label className="block text-sm sm:col-span-2">{t('saml.certificate')}
              <textarea className="input mt-1 mono min-h-28" dir="ltr" data-testid="saml-idp-cert" value={f.certificate ?? ''} placeholder="-----BEGIN CERTIFICATE-----" onChange={(e) => set('certificate', e.target.value)} />
            </label>
            <p className="text-xs text-mute sm:col-span-2" data-testid="saml-cert-note">{edit.sha ? t('saml.cert_have', { sha: edit.sha.slice(0, 16) }) : t('saml.cert_new')}</p>
            <label className="block text-sm">{t('saml.nameid')}
              <select className="input mt-1" data-testid="saml-idp-nameid" value={f.nameid_format} onChange={(e) => set('nameid_format', e.target.value)}>
                {NAMEID_FORMATS.map((n) => <option key={n} value={n}>{n.split(':').pop()}</option>)}
              </select>
            </label>
            <label className="block text-sm">{t('saml.email_attr')}<input className="input mt-1 mono" dir="ltr" data-testid="saml-idp-email" value={f.email_attribute} onChange={(e) => set('email_attribute', e.target.value)} /></label>
            <label className="block text-sm">{t('saml.first_attr')}<input className="input mt-1 mono" dir="ltr" data-testid="saml-idp-first" value={f.first_name_attribute} onChange={(e) => set('first_name_attribute', e.target.value)} /></label>
            <label className="block text-sm">{t('saml.last_attr')}<input className="input mt-1 mono" dir="ltr" data-testid="saml-idp-last" value={f.last_name_attribute} onChange={(e) => set('last_name_attribute', e.target.value)} /></label>
            <label className="block text-sm sm:col-span-2">{t('saml.domains')}<input className="input mt-1 mono" dir="ltr" data-testid="saml-idp-domains" value={edit.domains} placeholder="example.com, corp.example" aria-invalid={doms.some((d) => !DOMAIN.test(d))} onChange={(e) => setEdit({ ...edit, domains: e.target.value })} /><span className="text-xs text-mute">{t('saml.domains_hint')}</span></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="saml-idp-enabled" checked={f.enabled} onChange={(e) => set('enabled', e.target.checked)} />{t('saml.idp_enabled')}</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid="saml-idp-jit" checked={f.jit_provision} onChange={(e) => set('jit_provision', e.target.checked)} />{t('saml.jit')}</label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" data-testid="saml-idp-enforce" checked={f.enforce_sso} onChange={(e) => set('enforce_sso', e.target.checked)} />{t('saml.enforce')}</label>
          </div>
        </FormDialog>
      )}
      {del && (
        <FormDialog open danger onClose={() => setDel(null)} testid="saml-delete-dialog" title={t('saml.delete')} description={t('saml.delete_note', { name: del.label })} busy={delIdp.isPending}
          error={delIdp.isError ? errText(delIdp.error, t) : null}
          onSubmit={(reason) => delIdp.mutate({ id: del.id, reason }, { onSuccess: () => { toast(t('settings.audited')); setDel(null); } })} />
      )}
    </div>
  );
}
