import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTask } from '@/api/hooks';
import { useDatePatch } from '@/api/sites';
import type { TaskSummary } from '@/api/types';
import { taskErrorMessage } from '@/lib/taskErrors';
import { CalendarGrid, CalendarMoveBar, type CalMove } from './CalendarGrid';
import { useToast } from './Toast';

/**
 * Month view of my open tasks on their SLA due date (or planned date). It shows what My Work already returned for this person.
 * N-061: a task can be dragged to another day to change its planned date. The move asks for confirmation; the confirm step checks the task's own
 * `edit` action (whoever already has edit permission on the task) and saves through the task entry (PATCH /tasks/{id}, If-Match), whose audit applies.
 */
export function MyWorkCalendar({ late, doNow, onOpen }: { late: TaskSummary[]; doNow: TaskSummary[]; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const tasks = [...late, ...doNow];
  const items = [
    ...late.map((x) => ({ x, late: true })),
    ...doNow.map((x) => ({ x, late: false })),
  ].map(({ x, late: l }) => ({ id: x.id, label: `${x.site_code} ${x.name_en}`, date: x.sla?.due_date ?? x.planned_date ?? '', late: l }));
  const [move, setMove] = useState<CalMove | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const detail = useTask(taskId);
  const siteId = tasks.find((x) => x.id === taskId)?.site_id ?? '';
  const patch = useDatePatch(siteId);
  const edit = detail.data?.allowed_actions.some((a) => a.action === 'edit') ?? false;

  const close = () => { setMove(null); setTaskId(null); };
  const onMove = (id: string, date: string) => {
    const item = items.find((i) => i.id === id);
    setTaskId(id);
    setMove({ label: item?.label ?? id, from: item?.date ?? '', to: date });
  };
  const confirmMove = () => {
    const d = detail.data;
    if (!d || !move) return;
    patch.mutate({ task: d, patch: { planned_date: move.to } }, {
      onSuccess: () => { toast(t('calmove.saved')); close(); },
      onError: (e) => { toast(taskErrorMessage(t, e), 'err'); close(); },
    });
  };

  return (
    <details className="card p-3" data-testid="my-work-calendar">
      <summary className="cursor-pointer text-sm font-semibold">{t('myWorkCal.title')}</summary>
      <div className="mt-2">
        <CalendarGrid testid="cal" items={items} onOpen={onOpen} onMove={onMove} />
        {move && <CalendarMoveBar testid="cal" move={move} saving={patch.isPending || detail.isLoading} blocked={detail.data && !edit ? t('calmove.no_edit') : null} onConfirm={confirmMove} onCancel={close} />}
      </div>
    </details>
  );
}
