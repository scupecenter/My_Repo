import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useAddTaskInstance } from '@/api/adminEdit';
import type { TaskDetail } from '@/api/types';
import { taskErrorMessage } from '@/lib/taskErrors';
import { useToast } from './Toast';

/** A repeatable task type (Settings > Workflow editor) lets a site hold several tasks of the type: this adds the next one (instance n+1). Shown only when the task detail says `can_add_instance`; reason and step-up like any admin write. */
export function AddTaskInstance({ task }: { task: TaskDetail }) {
  const { t } = useTranslation();
  const toast = useToast();
  const add = useAddTaskInstance(task.site_id);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const defId = task.task_def_id;
  if (!task.can_add_instance || !defId) return null;
  const run = () => add.mutate({ task_def_id: defId, reason: reason.trim() }, {
    onSuccess: () => { toast(t('repeatTask.added')); setOpen(false); setReason(''); },
    onError: (e: unknown) => { const m = taskErrorMessage(t as never, e); if (m) toast(m, 'err'); },
  });
  return (
    <section aria-label={t('repeatTask.title')} className="space-y-2 rounded-md border border-line p-3 text-sm" data-testid="add-task-instance">
      <div className="flex items-center gap-2">
        <h3 className="font-semibold">{t('repeatTask.title')}</h3>
        {!open && <button className="btn ms-auto" data-testid="add-task-instance-open" onClick={() => setOpen(true)}>{t('repeatTask.add')}</button>}
      </div>
      <p className="text-mute">{t('repeatTask.hint')}</p>
      {open && (
        <div className="space-y-2" data-testid="add-task-instance-form">
          <label className="flex flex-col gap-1"><span className="text-mute">{t('repeatTask.reason')}</span>
            <input className="input" data-testid="add-task-instance-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label>
          <div className="flex gap-2">
            <button className="btn btn-accent" data-testid="add-task-instance-save" disabled={reason.trim().length < 3 || add.isPending} onClick={run}>{t('repeatTask.add')}</button>
            <button className="btn" onClick={() => setOpen(false)}>{t('repeatTask.cancel')}</button>
          </div>
        </div>
      )}
    </section>
  );
}
