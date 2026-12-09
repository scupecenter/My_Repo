import { useTranslation } from 'react-i18next';
import { useDailyPlanSettings, useRowTaskOps, useRowTasks } from '@/api/dailyPlan';
import { errText } from '@/components/FormDialog';

/** Plan row to Work link (PW-1): the work type of a row and the checklist of its tasks, each with a ready dot. Rights are the server's. */
export function RowTasksPanel({ rowId, canEdit }: { rowId: string | null; canEdit: boolean }) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language.startsWith('ar');
  const settings = useDailyPlanSettings();
  const q = useRowTasks(rowId);
  const ops = useRowTaskOps(rowId ?? '');
  if (!rowId) return <p className="text-sm text-mute sm:col-span-2" data-testid="dp-work-save-first">{t('dailyPlan.work_save_first')}</p>;
  const types = (settings.data?.work_types ?? []) as { code: string; label_en: string; label_ar?: string | null }[];
  const label = (w: { label_en: string; label_ar?: string | null }) => (ar ? w.label_ar ?? w.label_en : w.label_en);
  const err = ops.setType.error ?? ops.setTask.error;
  const readyOn = settings.data?.ready_check ?? true;
  const d = q.data;
  return (
    <div className="space-y-2 sm:col-span-2" data-testid="dp-work">
      <label className="block text-sm font-semibold">{t('dailyPlan.work_type')}
        <select className="input mt-1 font-normal" data-testid="dp-work-type" disabled={!canEdit || ops.setType.isPending} value={d?.work_type ?? ''}
          onChange={(e) => ops.setType.mutate({ work_type: e.target.value || null })}>
          <option value="">{t('dailyPlan.work_none')}</option>
          {types.map((w) => <option key={w.code} value={w.code}>{label(w)}</option>)}
          {d?.work_type && !types.some((w) => w.code === d.work_type) && <option value={d.work_type}>{d.work_type}</option>}
        </select>
      </label>
      {d && (d.blockers as Record<string, boolean>).procurement && <p className="text-xs text-lateInk" data-testid="dp-work-blocked-procurement">{t('dailyPlan.work_blocked_procurement')}</p>}
      {d && (d.blockers as Record<string, boolean>).access && <p className="text-xs text-lateInk" data-testid="dp-work-blocked-access">{t('dailyPlan.work_blocked_access')}</p>}
      {d && !d.work_type && d.tasks.length === 0 && <p className="text-sm text-mute">{t('dailyPlan.work_choose')}</p>}
      {d && d.work_type && d.tasks.length === 0 && <p className="text-sm text-mute">{t('dailyPlan.work_no_tasks')}</p>}
      {d && d.tasks.length > 0 && (
        <fieldset className="space-y-1" data-testid="dp-work-tasks">
          <legend className="text-sm font-semibold">{t('dailyPlan.work_tasks')}</legend>
          {d.tasks.map((k) => (
            <label key={k.task_id} className="flex items-center gap-2 text-sm" data-testid={`dp-work-task-${k.code}`}>
              <input type="checkbox" checked={k.selected} disabled={!canEdit || ops.setTask.isPending} onChange={(e) => ops.setTask.mutate({ task: k.task_id, selected: e.target.checked })} />
              <span className="mono">{k.code}</span>
              <span className="flex-1">{ar ? k.name_ar ?? k.name_en : k.name_en}</span>
              {k.carried && <span className="chip">{t('dailyPlan.work_carried')}</span>}
              {k.done
                ? <span className="chip" data-testid={`dp-work-done-${k.code}`}>{t('dailyPlan.work_done')}</span>
                : readyOn && <span role="img" aria-label={k.ready ? t('dailyPlan.work_ready') : t('dailyPlan.work_not_ready')} title={k.ready ? t('dailyPlan.work_ready') : t('dailyPlan.work_not_ready')}
                    className={`inline-block h-2.5 w-2.5 rounded-full ${k.ready ? 'bg-doneInk' : 'bg-lateInk'}`} data-testid={`dp-work-dot-${k.code}`} />}
            </label>
          ))}
        </fieldset>
      )}
      {err && <p role="alert" className="text-xs text-lateInk">{errText(err, t)}</p>}
    </div>
  );
}
