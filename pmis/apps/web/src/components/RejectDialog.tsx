import { useTranslation } from 'react-i18next';
import { FormDialog } from './FormDialog';

/** Return-with-note dialog: the note is mandatory (client check mirrors the server's 422 note_required). One FormDialog; the older test ids are kept. */
export function RejectDialog({ open, title, onClose, onSend }: { open: boolean; title: string; onClose: () => void; onSend: (note: string) => void }) {
  const { t } = useTranslation();
  return (
    <FormDialog open={open} onClose={onClose} title={title} testid="reject" description={t('approvals.note_required')} reasonLabel={t('approvals.note')} reasonError={t('approvals.note_required')} minReason={1} danger
      submitLabel={t('approvals.send')} ids={{ dialog: 'reject-dialog', submit: 'reject-submit', reason: 'reject-note', reasonError: 'reject-error' }} onSubmit={onSend} />
  );
}
