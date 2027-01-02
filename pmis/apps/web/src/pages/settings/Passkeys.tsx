import { Fingerprint } from 'lucide-react';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDeletePasskeys, usePasskeySetting, useSetPasskeys, useTestPasskeyConnection } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';

/** A usable base URL: https, or http for localhost only. The server checks again; this only decides whether Save is offered. */
function isUsableBaseUrl(v: string): boolean {
  const t = v.trim();
  if (t === '') return false;
  try {
    const u = new URL(t);
    if (u.username !== '' || u.password !== '' || u.search !== '' || u.hash !== '') return false;
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    return u.protocol === 'https:' || (local && u.protocol === 'http:');
  } catch { return false; }
}

/** The address as stored (a trailing slash dropped), or null when the field is blank (clear it back to the server address). */
function normaliseBaseUrl(v: string): string | null {
  const t = v.trim();
  return t === '' ? null : t.replace(/\/+$/, '');
}

/**
 * Settings, Security, Passkeys (migration 0294, contract 0.15.194; base URL as a setting: migration 9634, contract 0.15.9634). Off by default. When on, an account that already has two-step verification may add a passkey and
 * use it instead of the code at the second step of the password sign-in. Nothing is forced: the code and the recovery codes keep working, no account is left with a
 * passkey only, and turning this off keeps the registered passkeys (they work again when it is turned back on). Only a System Admin sees the data (403 for others).
 * The public address of the workspace is the address stored here first, the server address (APP_BASE_URL) second; without either, passkeys cannot be turned on.
 */
export function Passkeys() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const ar = i18n.language === 'ar';
  const q = usePasskeySetting();
  const set = useSetPasskeys();
  const test = useTestPasskeyConnection();
  const del = useDeletePasskeys();
  const [delOpen, setDelOpen] = useState(false);
  const [draft, setDraft] = useState<boolean | null>(null);
  const [urlDraft, setUrlDraft] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  if (q.isError && (q.error as { status?: number }).status === 403) return <section className="card p-4" data-testid="passkeys-readonly"><p className="text-sm text-mute">{t('passkeys.readonly')}</p></section>;
  if (!q.data) return <QueryFallback queries={[q]} testid="passkeys-loading" />;
  const cur = q.data;
  const v = draft ?? cur.enabled;
  const typed = urlDraft === null ? null : normaliseBaseUrl(urlDraft);
  const typedInvalid = urlDraft !== null && urlDraft.trim() !== '' && !isUsableBaseUrl(urlDraft);
  const draftEffective = urlDraft === null ? cur.effective_base_url : (typed ?? cur.env_base_url);
  const draftSource = urlDraft === null ? cur.base_url_source : (typed ? 'setting' : (cur.env_base_url ? 'env' : null));
  const draftReady = draftEffective !== null && isUsableBaseUrl(draftEffective);
  const urlChanged = urlDraft !== null && typed !== cur.base_url;
  const dirty = v !== cur.enabled || urlChanged;
  const valid = (!v || draftReady) && !typedInvalid;
  const save = (reason: string) => new Promise<boolean>((res) => set.mutate({ version: cur.version, enabled: v, base_url: urlDraft === null ? undefined : typed, reason }, { onSuccess: () => { setDraft(null); setUrlDraft(null); res(true); }, onError: () => res(false) }));
  return (
    <section className="card space-y-4 p-4" data-testid="page-passkeys">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><Fingerprint size={16} aria-hidden />{t('passkeys.title')}</h2>
        <p className="text-sm text-mute">{t('passkeys.note')}</p>
      </div>
      <label aria-label={t('passkeys.enable')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="passkeys-enabled" checked={v} disabled={!cur.can_edit} onChange={(e) => setDraft(e.target.checked)} />
        <span><span className="font-semibold">{t('passkeys.enable')}</span><span className="block text-xs text-mute">{t('passkeys.enable_note')}</span></span>
      </label>
      <div className="space-y-1">
        <label htmlFor="passkeys-base-url" className="text-sm font-semibold">{t('passkeys.base_url')}</label>
        <input id="passkeys-base-url" type="url" inputMode="url" autoComplete="off" spellCheck={false} className="input w-full" data-testid="passkeys-base-url"
          placeholder={t('passkeys.base_url_placeholder')} disabled={!cur.can_edit} value={urlDraft ?? cur.base_url ?? ''} onChange={(e) => setUrlDraft(e.target.value)} />
        <p className="text-xs text-mute">{t('passkeys.base_url_hint')}</p>
        {typedInvalid && <p className="text-sm text-lateInk" data-testid="passkeys-base-url-invalid">{t('passkeys.base_url_invalid')}</p>}
        {draftEffective && draftSource && <p className="text-xs text-mute" data-testid="passkeys-effective">{t(draftSource === 'setting' ? 'passkeys.effective_setting' : 'passkeys.effective_env', { url: draftEffective })}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className="btn" data-testid="passkeys-test-connection" disabled={!cur.can_edit || typedInvalid || test.isPending}
            onClick={() => test.mutate({ base_url: urlDraft === null ? undefined : typed })}>{t('passkeys.test_connection')}</button>
          <span className="text-xs text-mute">{t('passkeys.test_connection_note')}</span>
        </div>
        {test.data && (
          <p className={`text-sm ${test.data.ok ? '' : 'text-lateInk'}`} data-testid="passkeys-test-result" role="status">
            <span className="font-semibold">{t(test.data.ok ? 'passkeys.test_ok' : 'passkeys.test_failed')}</span>
            {' — '}{ar ? test.data.detail_ar : test.data.detail_en}
          </p>
        )}
        {test.isError && <p className="text-sm text-lateInk" data-testid="passkeys-test-error" role="alert">{errText(test.error as never, t)}</p>}
      </div>
      {!draftReady && <p className="text-sm text-lateInk" data-testid="passkeys-not-ready">{t('passkeys.not_ready')}</p>}
      <p className="text-xs text-mute">{t('passkeys.recovery_note')}</p>
      <UnsavedGuard scope="settings" dirty={dirty && valid} needsReason label={t('ui.guard_settings')} onSave={save} />
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn btn-accent" data-testid="passkeys-save" disabled={!dirty || !valid || !cur.can_edit} onClick={() => setOpen(true)}>{t('passkeys.save')}</button>
        {cur.can_edit && cur.updated_at && (
          <button type="button" className="btn" data-testid="passkeys-delete-setting" disabled={del.isPending} onClick={() => setDelOpen(true)}>{t('passkeys.delete_setting')}</button>
        )}
      </div>
      {cur.can_edit && cur.updated_at && <p className="text-xs text-mute">{t('passkeys.delete_setting_note')}</p>}
      {cur.updated_at && <p className="text-xs text-mute" data-testid="passkeys-updated">{t('passkeys.updated', { name: (cur.updated_by as { display_name?: string } | null)?.display_name ?? '', when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') })}</p>}
      {delOpen && (
        <FormDialog open onClose={() => setDelOpen(false)} testid="passkeys-delete-dialog" title={t('passkeys.delete_setting')} busy={del.isPending} error={del.isError ? errText(del.error as never, t) : null}
          onSubmit={(reason) => del.mutate({ version: cur.version, reason }, { onSuccess: () => { toast(t('settings.audited')); setDelOpen(false); setDraft(null); setUrlDraft(null); } })}>
          <p className="text-sm text-mute">{t('passkeys.confirm_delete_setting')}</p>
        </FormDialog>
      )}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="passkeys-dialog" title={t('passkeys.title')} busy={set.isPending} error={set.isError ? errText(set.error as never, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, enabled: v, base_url: urlDraft === null ? undefined : typed, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); setUrlDraft(null); } })}>
          <p className="text-sm text-mute">{t('passkeys.confirm_set', { state: t(v ? 'passkeys.on' : 'passkeys.off_word') })}</p>
        </FormDialog>
      )}
    </section>
  );
}
