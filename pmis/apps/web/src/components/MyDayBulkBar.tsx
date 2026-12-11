import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { postMyDayBulk, type MyDayBulkBox } from '@/api/myDayBulk';
import { useBulkConfirm } from '@/components/BulkConfirm';
import { useToast } from '@/components/Toast';

export type MyDayBulkBarBox = MyDayBulkBox | 'late' | 'due_today';
export interface MyDayBulkItem {
  id: string;
  label: string;
  /** The task version, for the per-item planned-date edit of the task boxes. */
  version?: number;
}

type NotifAction = 'mark_read' | 'snooze';

/**
 * C5-14 (0.15.10561): bulk actions from inside the My Day page. The allowed set is fixed:
 * - mentions / followed boxes: mark as read, or snooze until a date (one bulk call, one audit row);
 * - late / due-today boxes: postpone — the planned date, through the same per-item endpoint a
 *   single edit uses (PATCH /tasks/{id}); approve and start stay in their full screens and are
 *   not offered at all. What the server refuses is counted, nothing is forced. The preview
 *   ("will apply to N items") is shown before anything runs.
 */
export function MyDayBulkBar({ box, items, onDone }: { box: MyDayBulkBarBox; items: MyDayBulkItem[]; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const confirm = useBulkConfirm();
  const isTask = box === 'late' || box === 'due_today';
  const [action, setAction] = useState<NotifAction>('mark_read');
  const [until, setUntil] = useState('');
  const [date, setDate] = useState('');
  const [result, setResult] = useState<{ applied: number; skipped: number } | null>(null);
  const ids = items.map((x) => x.id);
  const done = (applied: number, skipped: number) => {
    setResult({ applied, skipped });
    toast(t('myDay.bulk_done', { applied, skipped }), skipped ? 'err' : 'ok');
    for (const k of ['my-day', 'my-day-meetings', 'notifications', 'my-work', 'approvals']) void qc.invalidateQueries({ queryKey: [k] });
    onDone();
  };
  const runNotif = () => {
    const body = { box: box as MyDayBulkBox, action, ids, ...(action === 'snooze' ? { until } : {}) };
    confirm.guard(ids.length, () => void postMyDayBulk(body).then((r) => done(r.applied, r.skipped)), t(`myDay.bulk_${action}`));
  };
  const runPostpone = () => {
    confirm.guard(ids.length, () => void (async () => {
      const res = await Promise.allSettled(items.map((x) =>
        api.patch(`/tasks/${x.id}`, { ...(x.version !== undefined ? { version: x.version } : {}), body: { planned_date: date } })));
      const bad = res.filter((r) => r.status === 'rejected').length;
      done(res.length - bad, bad);
    })(), t('myDay.bulk_postpone'));
  };
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-accentSoft p-2" role="toolbar" aria-label={t('myDay.bulk_bar')} data-testid="my-day-bulk-bar">
      {confirm.dialog}
      <span className="text-sm font-semibold" data-testid="my-day-bulk-count">{t('myDay.bulk_preview', { count: items.length })}</span>
      {isTask ? (
        <span className="flex items-center gap-1">
          <input type="date" className="input py-1" aria-label={t('myDay.bulk_until')} data-testid="my-day-bulk-date" value={date} onChange={(e) => setDate(e.target.value)} />
          <button type="button" className="btn" data-testid="my-day-bulk-apply" disabled={!date} onClick={runPostpone}>{t('myDay.bulk_postpone')}</button>
        </span>
      ) : (
        <span className="flex items-center gap-1">
          <select className="input py-1" aria-label={t('myDay.bulk_action')} data-testid="my-day-bulk-op" value={action} onChange={(e) => setAction(e.target.value as NotifAction)}>
            <option value="mark_read">{t('myDay.bulk_mark_read')}</option>
            <option value="snooze">{t('myDay.bulk_snooze')}</option>
          </select>
          {action === 'snooze' && <input type="date" className="input py-1" aria-label={t('myDay.bulk_until')} data-testid="my-day-bulk-until" value={until} onChange={(e) => setUntil(e.target.value)} />}
          <button type="button" className="btn" data-testid="my-day-bulk-apply" disabled={action === 'snooze' && !until} onClick={runNotif}>{t('myDay.bulk_apply')}</button>
        </span>
      )}
      {result && <span className="text-sm" data-testid="my-day-bulk-result">{t('myDay.bulk_result', { applied: result.applied, skipped: result.skipped })}</span>}
    </div>
  );
}
