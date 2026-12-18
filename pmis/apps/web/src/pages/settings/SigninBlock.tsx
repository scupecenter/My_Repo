import { OctagonX } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetSigninBlock, useSigninBlock } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { enabled: boolean; text_en: string; text_ar: string };

/**
 * Settings > Security > Sign-in block (N-108, block part; migration 0904, contract 0.15.1631). An explicit switch pauses new
 * local sign-ins for everyone except a System Admin, with a message in English and Arabic on the sign-in page. Independent of
 * the maintenance window: an announcement never blocks, a block never announces. Active sessions are untouched. A System Admin
 * changes it with a reason and a step-up (audited). Off by default.
 */
export function SigninBlockSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useSigninBlock(), set = useSetSigninBlock();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="sblock-loading" />;
  const cur = q.data;
  const v: Draft = draft ?? { enabled: cur.enabled, text_en: cur.text_en, text_ar: cur.text_ar };
  const clean = (d: Draft): Draft => ({ enabled: d.enabled, text_en: d.text_en.trim(), text_ar: d.text_ar.trim() });
  const dirty = JSON.stringify(clean(v)) !== JSON.stringify(clean({ enabled: cur.enabled, text_en: cur.text_en, text_ar: cur.text_ar }));
  const ar = i18n.language === 'ar';
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const save = (reason: string, done?: (ok: boolean) => void) => {
    const c = clean(v);
    set.mutate({ version: cur.version, enabled: c.enabled, text_en: c.text_en, text_ar: c.text_ar, reason },
      { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); done?.(true); }, onError: () => done?.(false) });
  };
  return (
    <section className="card space-y-4 p-4" data-testid="page-signin-block">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><OctagonX size={16} aria-hidden />{t('sblock.title')}</h2>
        <p className="text-sm text-mute">{t('sblock.note')}</p>
      </div>
      <label aria-label={t('sblock.enabled')} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="sblock-enabled" checked={v.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
        <span><span className="font-semibold">{t('sblock.enabled')}</span><span className="block text-xs text-mute">{t('sblock.enabled_note')}</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="block text-sm font-semibold" htmlFor="sb-en">{t('sblock.text_en')}</label>
          <input id="sb-en" dir="ltr" maxLength={200} className="input mt-1 w-full" data-testid="sblock-text-en" value={v.text_en} onChange={(e) => patch({ text_en: e.target.value })} placeholder={t('sblock.default')} /></div>
        <div><label className="block text-sm font-semibold" htmlFor="sb-ar">{t('sblock.text_ar')}</label>
          <input id="sb-ar" dir="rtl" maxLength={200} className="input mt-1 w-full" data-testid="sblock-text-ar" value={v.text_ar} onChange={(e) => patch({ text_ar: e.target.value })} /></div>
      </div>
      <p className="text-xs text-mute" data-testid="sblock-updated">
        {cur.updated_by && cur.updated_at ? t('training.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, ar ? 'ar' : 'en') }) : t('sblock.never')}
      </p>
      <button type="button" className="btn btn-accent" data-testid="sblock-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>
      <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('sblock.title')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="sblock-dialog" title={t('sblock.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => save(reason)}>
          <p className="text-sm text-mute" data-testid="sblock-confirm">{t(v.enabled ? 'sblock.confirm_on' : 'sblock.confirm_off')}</p>
        </FormDialog>
      )}
    </section>
  );
}
