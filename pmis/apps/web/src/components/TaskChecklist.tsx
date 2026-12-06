import { ListChecks, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAddChecklistItem, useRemoveChecklistItem, useSetChecklistItem, useTaskChecklist } from '@/api/taskChecklist';
import { useTaskTemplateOps, useTaskTemplates } from '@/api/taskTemplates';
import { fmtDateTime } from '@/lib/time';
import { errText } from './FormDialog';
import { ErrorState, LoadingSkeleton } from './States';

/**
 * N-067 part 2: the checklist of a task, in the task drawer. Anyone who can read the task sees the items and who ticked each; the server decides who may
 * add, tick or remove (`can_edit`: the sites edit right in the region of the task).
 * FT-21: the same panel saves the task as a reusable template (its entry values, its checklist labels, its planned date) and applies one of the
 * caller's templates for this task code, with the import options picking which properties carry over.
 */
export function TaskChecklistPanel({ taskId, taskCode }: { taskId: string; taskCode: string }) {
  const { t, i18n } = useTranslation();
  const q = useTaskChecklist(taskId);
  const add = useAddChecklistItem(taskId);
  const set = useSetChecklistItem(taskId);
  const del = useRemoveChecklistItem(taskId);
  const [label, setLabel] = useState('');
  const tpls = useTaskTemplates(taskCode);
  const ops = useTaskTemplateOps(taskCode);
  const [name, setName] = useState('');
  const [include, setInclude] = useState({ description: true, checklist: true, dates: true });
  if (q.isLoading) return <LoadingSkeleton rows={3} testid="tchk-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} message={q.isError ? errText(q.error, t) : undefined} testid="tchk-error" />;
  const d = q.data;
  const err = add.isError ? add.error : set.isError ? set.error : del.isError ? del.error : ops.save.isError ? ops.save.error : ops.apply.isError ? ops.apply.error : ops.archive.isError ? ops.archive.error : null;
  const submit = () => {
    const v = label.trim();
    if (!v) return;
    add.mutate(v, { onSuccess: () => setLabel('') });
  };
  return (
    <section aria-labelledby="dr-tchk" data-testid="task-checklist">
      <h3 id="dr-tchk" className="mb-1 flex items-center gap-1 font-semibold"><ListChecks size={14} aria-hidden />{t('tchk.title')}</h3>
      <p className="mb-2 text-sm text-mute" data-testid="tchk-count">{t('tchk.count', { done: d.done, total: d.total })}</p>
      {d.items.length === 0 && <p className="text-sm text-mute" data-testid="tchk-none">{t('tchk.none')}</p>}
      <ul className="space-y-1">
        {d.items.map((i) => (
          <li key={i.id} className="flex items-start gap-2 border-t border-line py-1" data-testid={`tchk-item-${i.id}`}>
            <input type="checkbox" className="mt-1" checked={i.done} disabled={!d.can_edit || set.isPending} aria-label={i.label}
              data-testid={`tchk-tick-${i.id}`} onChange={(e) => set.mutate({ id: i.id, done: e.target.checked })} />
            <div className="min-w-0 flex-1">
              <span className={i.done ? 'text-mute line-through' : ''}>{i.label}</span>
              {i.done && i.done_by && <div className="text-xs text-mute" data-testid={`tchk-by-${i.id}`}>{t('tchk.ticked_by', { name: i.done_by.display_name, at: i.done_at ? fmtDateTime(i.done_at, i18n.language) : '' })}</div>}
            </div>
            {d.can_edit && <button type="button" className="btn btn-ghost" aria-label={t('tchk.remove')} data-testid={`tchk-remove-${i.id}`} disabled={del.isPending} onClick={() => del.mutate(i.id)}><X size={14} /></button>}
          </li>
        ))}
      </ul>
      {d.can_edit && (
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input className="input flex-1" data-testid="tchk-label" maxLength={200} value={label} placeholder={t('tchk.placeholder')} aria-label={t('tchk.placeholder')} onChange={(e) => setLabel(e.target.value)} />
          <button type="submit" className="btn" data-testid="tchk-add" disabled={add.isPending || !label.trim()}><Plus size={14} />{t('tchk.add')}</button>
        </form>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="tchk-error-msg">{errText(err, t)}</p>}
      {/* FT-21: save this task as a reusable template, and apply one of the caller's templates for this task code. */}
      <div className="mt-4 border-t border-line pt-3" data-testid="ttpl-section">
        <h4 className="mb-1 font-semibold">{t('ttpl.title')}</h4>
        {d.can_edit && (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = name.trim(); if (v) ops.save.mutate({ task_id: taskId, name: v }, { onSuccess: () => setName('') }); }}>
            <input className="input flex-1" data-testid="ttpl-name" maxLength={60} value={name} placeholder={t('ttpl.name_placeholder')} aria-label={t('ttpl.name_placeholder')} onChange={(e) => setName(e.target.value)} />
            <button type="submit" className="btn" data-testid="ttpl-save" disabled={ops.save.isPending || !name.trim()}>{t('ttpl.save')}</button>
          </form>
        )}
        <fieldset className="mt-2 flex flex-wrap gap-3 text-sm" data-testid="ttpl-include">
          <legend className="text-mute">{t('ttpl.include')}</legend>
          {(['description', 'checklist', 'dates'] as const).map((k) => (
            <label key={k} className="flex items-center gap-1"><input type="checkbox" data-testid={`ttpl-include-${k}`} checked={include[k]} onChange={(e) => setInclude((s) => ({ ...s, [k]: e.target.checked }))} />{t(`ttpl.${k}`)}</label>
          ))}
        </fieldset>
        {tpls.isLoading ? <p className="mt-2 text-sm text-mute" data-testid="ttpl-loading">{t('common.loading')}</p>
          : (tpls.data ?? []).length === 0 ? <p className="mt-2 text-sm text-mute" data-testid="ttpl-none">{t('ttpl.none')}</p>
          : (
            <ul className="mt-2 space-y-1">
              {(tpls.data ?? []).map((tpl) => (
                <li key={tpl.id} className="flex items-center gap-2 border-t border-line py-1 text-sm" data-testid={`ttpl-item-${tpl.id}`}>
                  <span className="min-w-0 flex-1 truncate">{tpl.name}</span>
                  <span className="text-xs text-mute">{tpl.checklist.length} {t('ttpl.items')}</span>
                  {d.can_edit && <button type="button" className="btn px-2 py-1 text-xs" data-testid={`ttpl-apply-${tpl.id}`} disabled={ops.apply.isPending} onClick={() => ops.apply.mutate({ id: tpl.id, body: { task_id: taskId, include } })}>{t('ttpl.apply')}</button>}
                  <button type="button" className="btn btn-ghost px-2 py-1 text-xs" aria-label={t('ttpl.hide')} data-testid={`ttpl-hide-${tpl.id}`} disabled={ops.archive.isPending} onClick={() => ops.archive.mutate(tpl.id)}><X size={14} /></button>
                </li>
              ))}
            </ul>
          )}
        {ops.apply.isSuccess && <p role="status" className="mt-2 text-sm text-openInk" data-testid="ttpl-applied">{t('ttpl.applied', { n: ops.apply.data?.applied.checklist ?? 0 })}</p>}
      </div>
    </section>
  );
}
