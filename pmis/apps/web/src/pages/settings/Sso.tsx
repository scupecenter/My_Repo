import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetSso, useSso } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; issuer_url: string; client_id: string; client_secret: string; scopes: string; button_en: string; button_ar: string };

/**
 * Settings > Security > SSO (N-065; migration 0906, contract 0.15.906): SSO sign-in with OpenID Connect. The organization
 * points the workspace at its own identity provider (Entra ID or any OIDC issuer): issuer URL, client id and secret, scopes,
 * and the button texts on the sign-in page. The secret is write-only: it is encrypted by the API before it is stored and the
 * read shows only whether one is set; an empty field keeps the stored secret. A System Admin changes it with a reason and a
 * step-up (audited). Off by default; the local sign-in is unchanged and stays the fallback.
 */
export function SsoSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSso(), set = useSetSso();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="sso-loading" />;
  const cur = q.data;
  const v: Draft = draft ?? { enabled: cur.enabled, issuer_url: cur.issuer_url, client_id: cur.client_id, client_secret: '', scopes: cur.scopes, button_en: cur.button_en, button_ar: cur.button_ar };
  const clean = (d: Draft): Draft => ({ ...d, issuer_url: d.issuer_url.trim(), client_id: d.client_id.trim(), client_secret: d.client_secret, scopes: d.scopes.trim() || 'openid profile email', button_en: d.button_en.trim(), button_ar: d.button_ar.trim() });
  const stored: Draft = { enabled: cur.enabled, issuer_url: cur.issuer_url, client_id: cur.client_id, client_secret: '', scopes: cur.scopes, button_en: cur.button_en, button_ar: cur.button_ar };
  const dirty = JSON.stringify(clean(v)) !== JSON.stringify(clean(stored));
  const ar = i18n.language === 'ar';
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const c = clean(v);
  const invalid = (c.enabled && !c.issuer_url.startsWith('https://')) || (c.enabled && !c.client_id);
  const save = (reason: string, done?: (ok: boolean) => void) => {
    set.mutate({ version: cur.version, ...c, reason },
      { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); }, onError: () => done?.(false) });
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-sso">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><KeyRound size={16} aria-hidden />{t('sso.title')}</h2>
        <p className="text-sm text-mute">{t('sso.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="sso-enabled" checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('sso.enabled')}</span><span className="block text-xs text-mute">{t('sso.enabled_note')}</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="block text-sm font-semibold" htmlFor="sso-issuer">{t('sso.issuer')}</label>
          <input id="sso-issuer" dir="ltr" maxLength={300} className="input mt-1 w-full" data-testid="sso-issuer" value={v.issuer_url} onChange={(e) => patch({ issuer_url: e.target.value })} placeholder="https://login.microsoftonline.com/<tenant>/v2.0" />
          <p className="mt-1 text-xs text-mute">{t('sso.issuer_note')}</p></div>
        <div><label className="block text-sm font-semibold" htmlFor="sso-cid">{t('sso.client_id')}</label>
          <input id="sso-cid" dir="ltr" maxLength={200} className="input mt-1 w-full" data-testid="sso-client-id" value={v.client_id} onChange={(e) => patch({ client_id: e.target.value })} /></div>
        <div><label className="block text-sm font-semibold" htmlFor="sso-secret">{t('sso.secret')}</label>
          <input id="sso-secret" dir="ltr" type="password" maxLength={500} autoComplete="new-password" className="input mt-1 w-full" data-testid="sso-secret" value={v.client_secret} onChange={(e) => patch({ client_secret: e.target.value })} placeholder={cur.has_secret ? t('sso.secret_keep') : ''} />
          <p className="mt-1 text-xs text-mute" data-testid="sso-secret-state">{cur.has_secret ? t('sso.secret_set') : t('sso.secret_none')}</p></div>
        <div><label className="block text-sm font-semibold" htmlFor="sso-scopes">{t('sso.scopes')}</label>
          <input id="sso-scopes" dir="ltr" maxLength={200} className="input mt-1 w-full" data-testid="sso-scopes" value={v.scopes} onChange={(e) => patch({ scopes: e.target.value })} /></div>
        <div><label className="block text-sm font-semibold" htmlFor="sso-ben">{t('sso.button_en')}</label>
          <input id="sso-ben" dir="ltr" maxLength={80} className="input mt-1 w-full" data-testid="sso-button-en" value={v.button_en} onChange={(e) => patch({ button_en: e.target.value })} placeholder={t('sso.default_button')} /></div>
        <div><label className="block text-sm font-semibold" htmlFor="sso-bar">{t('sso.button_ar')}</label>
          <input id="sso-bar" dir="rtl" maxLength={80} className="input mt-1 w-full" data-testid="sso-button-ar" value={v.button_ar} onChange={(e) => patch({ button_ar: e.target.value })} /></div>
      </div>
      <p className="text-xs text-mute" data-testid="sso-updated">
        {cur.updated_by && cur.updated_at ? t('training.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('sso.never')}
      </p>
      <button className="btn btn-accent" data-testid="sso-save" disabled={!dirty || invalid} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('sso.title')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sso-dialog" title={t('sso.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute" data-testid="sso-confirm">{t(c.enabled ? 'sso.confirm_on' : 'sso.confirm_off')}</p>
        </FormDialog>
      )}
    </section>
  );
}
