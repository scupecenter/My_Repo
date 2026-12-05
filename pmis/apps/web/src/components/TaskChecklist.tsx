import { ListChecks, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAddChecklistItem, useRemoveChecklistItem, useSetChecklistItem, useTaskChecklist } from '@/api/taskChecklist';
import { fmtDateTime } from '@/lib/time';
import { errText } from './FormDialog';
import { ErrorState, LoadingSkeleton } from './States';

/**
 * N-067 part 2: the checklist of a task, in the task drawer. Anyone who can read the task sees the items and who ticked each; the server decides who may
 * add, tick or remove (`can_edit`: the sites edit right in the region of the task).
 */
import { useConfirm } from '@/lib/useConfirm';
export function TaskChecklistPanel({ taskId }: { taskId: string }) {
  const { ask: askConfirm, element: confirmEl } = useConfirm();

  const { t, i18n } = useTranslation();
  const q = useTaskChecklist(taskId);
  const add = useAddChecklistItem(taskId);
  const set = useSetChecklistItem(taskId);
  const del = useRemoveChecklistItem(taskId);
  const [label, setLabel] = useState('');
  if (q.isLoading) return <LoadingSkeleton rows={3} testid="tchk-loading" />;
  if (q.isError || !q.data) return <ErrorState onRetry={() => void q.refetch()} message={q.isError ? errText(q.error, t) : undefined} testid="tchk-error" />;
  const d = q.data;
  const err = add.isError ? add.error : set.isError ? set.error : del.isError ? del.error : null;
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
            {d.can_edit && <button type="button" className="btn btn-ghost" aria-label={t('tchk.remove')} data-testid={`tchk-remove-${i.id}`} disabled={del.isPending} onClick={() => void askConfirm({ title: t('confirm.remove_named', { name: i.label }), confirmLabel: t('confirm.action_remove'), scope: 'lists' }).then((ok) => { if (ok) del.mutate(i.id); })}><X size={14} /></button>}
          </li>
        ))}
      </ul>
      {confirmEl}
      {d.can_edit && (
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input className="input flex-1" data-testid="tchk-label" maxLength={200} value={label} placeholder={t('tchk.placeholder')} aria-label={t('tchk.placeholder')} onChange={(e) => setLabel(e.target.value)} />
          <button type="submit" className="btn" data-testid="tchk-add" disabled={add.isPending || !label.trim()}><Plus size={14} />{t('tchk.add')}</button>
        </form>
      )}
      {err && <p role="alert" className="mt-2 text-sm text-lateInk" data-testid="tchk-error-msg">{errText(err, t)}</p>}
    </section>
  );
}
