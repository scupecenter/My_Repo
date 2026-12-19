import { SwitchRow } from '@/components/SwitchRow';
import { SaveModelNote } from '@/components/SaveModelNote';
import { GraduationCap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetTrainingMode, useTrainingMode } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { PlainInput } from '@/components/fieldTypeLibrary';

type Draft = { on: boolean; text_en: string; text_ar: string };

/**
 * Settings > Data > Training mode (N-095, a reading to confirm with the owner; migration 0829, contract 0.15.829). A switch that shows a "Training mode" banner on every screen,
 * with an optional text in English and Arabic. It changes nothing else: no data is separated, no mail or notification is changed, no permission moves. A System Admin
 * changes it with a reason and a step-up (audited).
 */
export function TrainingModeSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useTrainingMode(), set = useSetTrainingMode();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="training-loading" />;
  const cur = q.data;
  const v: Draft = draft ?? { on: cur.on, text_en: cur.text_en, text_ar: cur.text_ar };
  const clean = (d: Draft): Draft => ({ on: d.on, text_en: d.text_en.trim(), text_ar: d.text_ar.trim() });
  const dirty = JSON.stringify(clean(v)) !== JSON.stringify(clean({ on: cur.on, text_en: cur.text_en, text_ar: cur.text_ar }));
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-training-mode">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><GraduationCap size={16} aria-hidden />{t('training.title')}</h2>
        <SaveModelNote model="button" />
        <p className="text-sm text-mute">{t('training.note')}</p>
      </div>
      <SwitchRow label={t('training.on')} hint={t('training.on_note')} checked={v.on} disabled={ro} testid="training-on" onChange={(on) => patch({ on: on })} />
      <label className="flex items-start gap-2 text-sm">
        <PlainInput type="yes_no" code="training-on" value={(v.on) ? 'true' : ''} onChange={(nv) => patch({ on: (nv === 'true') })} disabled={ro} extra={{ className: "mt-1", testid: "training-on" }} />
        <span><span className="font-semibold">{t('training.on')}</span><span className="block text-xs text-mute">{t('training.on_note')}</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="block text-sm font-semibold" htmlFor="tm-en">{t('training.text_en')}</label>
          <PlainInput type="text" code="training-text-en" value={v.text_en} onChange={(nv) => patch({ text_en: nv })} disabled={ro} extra={{ id: "tm-en", dir: "ltr", maxLength: 200, className: "input mt-1 w-full", testid: "training-text-en" }} /></div>
        <div><label className="block text-sm font-semibold" htmlFor="tm-ar">{t('training.text_ar')}</label>
          <PlainInput type="text" code="training-text-ar" value={v.text_ar} onChange={(nv) => patch({ text_ar: nv })} disabled={ro} extra={{ id: "tm-ar", dir: "rtl", maxLength: 200, className: "input mt-1 w-full", testid: "training-text-ar" }} /></div>
      </div>
      <p className="text-xs text-mute">{t('training.text_note')}</p>
      <p className="text-xs text-mute" data-testid="training-updated">
        {cur.updated_by && cur.updated_at ? t('training.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('training.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="training-readonly">{t('training.readonly')}</p>
        : <button className="btn btn-accent" data-testid="training-save" data-sui-save="" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro} needsReason label={t('training.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...clean(v), reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="training-dialog" title={t('training.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...clean(v), reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="training-confirm">{t('training.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
