import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FormDialog } from './FormDialog';
import { RequiredMark } from './RequiredMark';
import { PlainInput } from '@/components/fieldTypeLibrary';

/**
 * Migration 0087 (owner decision 1 of 2026-11-12): the System Admin approves every open row of a task-stream batch as it is. The reason is mandatory (3 characters,
 * the same check as the server's 422); the step-up is asked by the API client when the server answers 401 step_up_required, then the request is sent again.
 */
export function AdminApproveDialog({ open, count, busy, onClose, onSend }: { open: boolean; count: number; busy?: boolean; onClose: () => void; onSend: (reason: string) => void }) {
  const { t } = useTranslation();
  const [reason, setReason] = useState('');
  const [err, setErr] = useState(false);
  return (
    <FormDialog open={open} onClose={onClose} title={t('batch.admin_title')} description={t('batch.admin_body', { count })} testid="admin-approve-dialog" withReason={false} busy={busy}
      submitTestid="admin-approve-submit" errorTestid="admin-approve-error" submitLabel={t('batch.admin_send')} error={err ? t('batch.admin_reason_required') : null}
      onSubmit={() => (reason.trim().length >= 3 ? onSend(reason.trim()) : setErr(true))}>
      <label htmlFor="admin-approve-reason" className="block text-sm font-semibold">{t('batch.admin_reason')}<RequiredMark /></label>
      <PlainInput type="longtext" code="admin-approve-reason" value={reason} onChange={(nv) => { setReason(nv); setErr(false); }} extra={{ id: "admin-approve-reason", testid: "admin-approve-reason", className: "input min-h-24" }} />
    </FormDialog>
  );
}
