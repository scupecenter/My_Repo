import { ListChecks } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSetTaskOptions, useTaskOptions } from '@/api/x';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { fmtDateTime } from '@/lib/time';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = { d6_start_from_te_mos: boolean; comment_edit_minutes: number };

/**
 * Settings > Workflow > Task options (AUD-WF-03 and AUD-WF-07; migration 5157). Both are off by default.
 * D6 start: the default start date of task D6 (TE installation) is the actual date of D5 (TE MOS) of the site instead of today.
 * Comment edit window: minutes an author can change the text of their own comment (0 = never; the story rule is 15). A System Admin changes it with a reason and a step-up (audited).
 */
export function TaskOptionsSettings() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useTaskOptions(), set = useSetTaskOptions();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  if (!q.data) return <QueryFallback queries={[q]} testid="taskopts-loading" />;
  const cur = q.data;
  const base: Draft = { d6_start_from_te_mos: cur.d6_start_from_te_mos, comment_edit_minutes: cur.comment_edit_minutes };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const valid = Number.isInteger(v.comment_edit_minutes) && v.comment_edit_minutes >= 0 && v.comment_edit_minutes <= 1440;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  return (
    <section className="card space-y-4 p-4" data-testid="page-task-options">
      <div>
        <h2 className="flex items-center gap-2 font-bold"><ListChecks size={16} aria-hidden />{t('taskopts.title')}</h2>
        <p className="text-sm text-mute">{t('taskopts.note')}</p>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" data-testid="taskopts-d6" disabled={ro} checked={v.d6_start_from_te_mos} onChange={(e) => patch({ d6_start_from_te_mos: e.target.checked })} />
        <span><span className="font-semibold">{t('taskopts.d6')}</span><span className="block text-xs text-mute">{t('taskopts.d6_note')}</span></span>
      </label>
      <label className="block text-sm">
        <span className="font-semibold">{t('taskopts.minutes')}</span>
        <input type="number" className="input mono mt-1 block w-32" data-testid="taskopts-minutes" min={0} max={1440} step={1} disabled={ro} value={v.comment_edit_minutes}
          onChange={(e) => patch({ comment_edit_minutes: e.target.value === '' ? Number.NaN : Number(e.target.value) })} />
        <span className="block text-xs text-mute">{t('taskopts.minutes_note')}</span>
      </label>
      <p className="text-xs text-mute" data-testid="taskopts-updated">
        {cur.updated_by && cur.updated_at ? t('taskopts.updated', { name: cur.updated_by.display_name, when: fmtDateTime(cur.updated_at, i18n.language === 'ar' ? 'ar' : 'en') }) : t('taskopts.never')}
      </p>
      {ro
        ? <p className="text-sm text-mute" data-testid="taskopts-readonly">{t('taskopts.readonly')}</p>
        : <button className="btn btn-accent" data-testid="taskopts-save" disabled={!dirty || !valid} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      <UnsavedGuard scope="settings" dirty={dirty && !ro && valid} needsReason label={t('taskopts.title')}
        onSave={(reason) => new Promise<boolean>((res) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="taskopts-dialog" title={t('taskopts.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute" data-testid="taskopts-confirm">{t('taskopts.confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}
