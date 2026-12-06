import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLockCodesSetting, useSaveLockCodesSetting } from '@/api/siteAccessLockCode';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';
import { fieldErrors } from '@/lib/fields';
import { FieldErr } from './Calendar';

/** Settings > Security > Locks: the Site Access lock-code ciphertext switch (migration 8101, setting site_access.lock_codes). Off by default. */
export function SiteAccessLockCodesPanel() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useLockCodesSetting(), save = useSaveLockCodesSetting();
  const [f, setF] = useState<{ enabled: boolean; max_ciphertext_chars: number } | null>(null);
  const [open, setOpen] = useState(false);
  const errs = fieldErrors(save.error);
  if (q.isError) return <p role="alert" className="card p-4 text-lateInk" data-testid="salc-error">{errText(q.error, t)}</p>;
  if (!q.data) return <p className="text-mute">{t('common.loading')}</p>;
  const v = f ?? { enabled: q.data.enabled, max_ciphertext_chars: q.data.max_ciphertext_chars };
  return (
    <section className="card space-y-4 p-4" data-testid="page-site-access-lock-codes">
      <div><h2 className="font-bold">{t('lockCode.settings_title')}</h2><p className="text-sm text-mute">{t('lockCode.settings_note')}</p></div>
      <label className="flex items-center gap-2 text-sm font-semibold">
        <input type="checkbox" data-testid="salc-enabled" checked={v.enabled} onChange={(e) => setF({ ...v, enabled: e.target.checked })} />
        {t('lockCode.enabled')}
      </label>
      <label className="block text-sm">{t('lockCode.max_ciphertext_chars')}
        <input className="input mt-1 w-40" type="number" min={64} max={16384} data-testid="salc-max" value={v.max_ciphertext_chars}
          onChange={(e) => setF({ ...v, max_ciphertext_chars: Number(e.target.value) })} />
        <FieldErr errs={errs} path="/max_ciphertext_chars" />
      </label>
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="salc-save" disabled={!f} onClick={() => setOpen(true)}>{t('common.save')}</button>
        <button type="button" className="btn" data-testid="salc-discard" disabled={!f} onClick={() => setF(null)}>{t('common.cancel')}</button>
      </div>
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="salc-dialog" title={t('lockCode.settings_title')} busy={save.isPending}
          error={save.isError && !Object.keys(errs).length ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ ...v, reason, version: q.data.version }, { onSuccess: () => { setOpen(false); setF(null); toast(t('settings.audited')); } })} />
      )}
    </section>
  );
}
