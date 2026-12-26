import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { usePicker } from '@/api/admin';
import type { TaskSummary } from '@/api/types';
import { useToast } from '@/components/Toast';
import { FormDialog } from '@/components/FormDialog';
import { useBulkConfirm } from '@/components/BulkConfirm';
import { Select } from '@/components/ui/Select';

type Op = 'start' | 'submit' | 'claim' | 'release';
const OPS: Op[] = ['claim', 'release', 'start', 'submit'];

/** UX-2: My Work multi-select with bulk status, planned date and assignee. Every item goes through the same endpoint a single edit uses (`POST /tasks/{id}/{op}`, `PATCH /tasks/{id}`, `POST /tasks/reassign`), so the server checks each one with its own rules; what it refuses is counted, nothing is forced. */
export function MyWorkBulk({ picked, onDone }: { picked: TaskSummary[]; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const confirm = useBulkConfirm();
  const [op, setOp] = useState<Op>('claim');
  const [date, setDate] = useState('');
  const [who, setWho] = useState(false);
  const [q, setQ] = useState('');
  const [to, setTo] = useState('');
  const people = usePicker(q);
  const run = async (what: string, call: (x: TaskSummary) => Promise<unknown>) => {
    const res = await Promise.allSettled(picked.map(call));
    const bad = res.filter((r) => r.status === 'rejected').length;
    toast(t('mywork_bulk.result', { what, done: res.length - bad, failed: bad }), bad ? 'err' : 'ok');
    for (const k of ['my-work', 'approvals', 'task', 'site-tasks', 'notifications']) void qc.invalidateQueries({ queryKey: [k] });
    onDone();
  };
  const status = () => confirm.guard(picked.length, () => void run(t(`mywork_bulk.op_${op}`), (x) =>
    api.post(`/tasks/${x.id}/${op}`, { version: x.version, ...(op === 'claim' || op === 'release' ? {} : { body: op === 'start' ? {} : { note: undefined } }) })), t(`mywork_bulk.op_${op}`));
  const setDate_ = () => confirm.guard(picked.length, () => void run(t('mywork_bulk.date'), (x) => api.patch(`/tasks/${x.id}`, { version: x.version, body: { planned_date: date } })), t('mywork_bulk.date'));
  const assign = (reason: string) => { setWho(false); confirm.guard(picked.length, () => void run(t('mywork_bulk.assignee'), (x) =>
    api.post('/tasks/reassign', { idempotencyKey: crypto.randomUUID(), body: { scope: 'task', task_id: x.id, decision: 'reassign', to_user_id: to, reason, dry_run: false } })), t('mywork_bulk.assignee')); };
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-md bg-accentSoft p-2" role="toolbar" aria-label={t('mywork_bulk.bar')} data-testid="mywork-bulk-bar">
      {confirm.dialog}
      <span className="text-sm font-semibold" data-testid="mywork-bulk-count">{t('mywork_bulk.selected', { count: picked.length })}</span>
      <span className="flex items-center gap-1">
        <Select className="input py-1" aria-label={t('mywork_bulk.status')} data-testid="mywork-bulk-op" value={op} onChange={(e) => setOp(e.target.value as Op)}>
          {OPS.map((o) => <option key={o} value={o}>{t(`mywork_bulk.op_${o}`)}</option>)}
        </Select>
        <button type="button" className="btn" data-testid="mywork-bulk-status" onClick={status}>{t('mywork_bulk.apply')}</button>
      </span>
      <span className="flex items-center gap-1">
        <input type="date" className="input py-1" aria-label={t('mywork_bulk.date')} data-testid="mywork-bulk-date" value={date} onChange={(e) => setDate(e.target.value)} />
        <button type="button" className="btn" data-testid="mywork-bulk-date-apply" disabled={!date} onClick={setDate_}>{t('mywork_bulk.apply')}</button>
      </span>
      <button type="button" className="btn" data-testid="mywork-bulk-assignee" onClick={() => setWho(true)}>{t('mywork_bulk.assignee')}</button>
      <button type="button" className="btn" data-testid="mywork-bulk-clear" onClick={onDone}>{t('inbox.clear_selection')}</button>
      <FormDialog open={who} onClose={() => setWho(false)} title={t('mywork_bulk.assignee')} testid="mywork-bulk-assign-dialog" disabled={!to} submitLabel={t('mywork_bulk.apply')} onSubmit={assign}>
        <input className="input" aria-label={t('mywork_bulk.find')} placeholder={t('mywork_bulk.find')} data-testid="mywork-bulk-find" value={q} onChange={(e) => setQ(e.target.value)} />
        <Select className="input mt-2" aria-label={t('mywork_bulk.assignee')} data-testid="mywork-bulk-person" value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">–</option>
          {(people.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.display_name}{u.employee_id ? ` (${u.employee_id})` : ''}</option>)}
        </Select>
        <p className="mt-2 text-sm text-mute">{t('mywork_bulk.assignee_note')}</p>
      </FormDialog>
    </div>
  );
}
