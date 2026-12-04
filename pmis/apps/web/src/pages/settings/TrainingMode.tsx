import { PageBarSlot, useInSettingsShell } from './SettingsShell';
import { GraduationCap } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetTrainingMode, useTrainingMode } from '@/api/settings';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';
import { useSettingsPageBar } from './SettingsShell';

type Draft = { on: boolean; text_en: string; text_ar: string };

/**
 * Settings > Data > Training mode (N-095, a reading to confirm with Ahmed; migration 0829, contract 0.15.829). A switch that shows a "Training mode" banner on every screen,
 * with an optional text in English and Arabic. It changes nothing else: no data is separated, no mail or notification is changed, no permission moves. A System Admin
 * changes it with a reason and a step-up (audited).
 */
export function TrainingModeSettings() {
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the card keeps its own buttons
  const inShell = useInSettingsShell();
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useTrainingMode(), set = useSetTrainingMode();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  // SL-2: Save and Discard sit in the Settings shell's sticky bar; outside the shell the page keeps its own Save button
  const inShell = useSettingsPageBar({ enabled: q.data?.can_edit ?? false, dirty: (!!draft && !!q.data && JSON.stringify({ on: draft.on, text_en: draft.text_en.trim(), text_ar: draft.text_ar.trim() }) !== JSON.stringify({ on: q.data.on, text_en: q.data.text_en.trim(), text_ar: q.data.text_ar.trim() })), saving: set.isPending, saveTestId: 'training-save', onSave: () => setOpen(true), onDiscard: () => setDraft(null) });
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
        <p className="text-sm text-mute">{t('training.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="training-on" disabled={ro} checked={v.on} onChange={(e) => patch({ on: e.target.checked })} />
        <span><span className="font-semibold">{t('training.on')}</span><span className="block text-xs text-mute">{t('training.on_note')}</span></span>
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="block text-sm font-semibold" htmlFor="tm-en">{t('training.text_en')}</label>
          <input id="tm-en" dir="ltr" maxLength={200} className="input mt-1 w-full" data-testid="training-text-en" disabled={ro} value={v.text_en} onChange={(e) => patch({ text_en: e.target.value })} /></div>
        <div><label className="block text-sm font-semibold" htmlFor="tm-ar">{t('training.text_ar')}</label>
          <input id="tm-ar" dir="rtl" maxLength={200} className="input mt-1 w-full" data-testid="training-text-ar" disabled={ro} value={v.text_ar} onChange={(e) => patch({ text_ar: e.target.value })} /></div>
      </div>
      <p className="text-xs text-mute">{t('training.text_note')}</p>
      <p className="text-xs text-mute" data-testid="training-updated">
        {cur.updated_by && cur.updated_at ? t('training.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('training.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="training-readonly">{t('training.readonly')}</p>
        : (inShell ? <PageBarSlot id="training" dirty={dirty} saveDisabled={false} saveTestId="training-save" onSave={() => setOpen(true)} onDiscard={() => setDraft(null)} /> : <button className="btn btn-accent" data-testid="training-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>)}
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
