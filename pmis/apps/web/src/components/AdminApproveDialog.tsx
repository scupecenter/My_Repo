import { useTranslation } from 'react-i18next';
import { FormDialog } from './FormDialog';

/**
 * Migration 0087 (owner decision 1 of 2026-11-12): the System Admin approves every open row of a task-stream batch as it is. The reason is mandatory (3 characters,
 * the same check as the server's 422); the step-up is asked by the API client when the server answers 401 step_up_required, then the request is sent again.
 * One FormDialog (visual shell only); the older test ids are kept.
 */
export function AdminApproveDialog({ open, count, busy, onClose, onSend }: { open: boolean; count: number; busy?: boolean; onClose: () => void; onSend: (reason: string) => void }) {
  const { t } = useTranslation();
  return (
    <FormDialog open={open} onClose={onClose} title={t('batch.admin_title')} testid="admin-approve" description={t('batch.admin_body', { count })} reasonLabel={t('batch.admin_reason')} reasonError={t('batch.admin_reason_required')}
      busy={busy} submitLabel={t('batch.admin_send')} ids={{ dialog: 'admin-approve-dialog', submit: 'admin-approve-submit', reason: 'admin-approve-reason', reasonError: 'admin-approve-error' }} onSubmit={onSend} />
  );
}
