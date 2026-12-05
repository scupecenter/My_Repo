import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSendReport, type ReportSendInput } from '@/api/reports';
import type { UserPickerItem } from '@/api/types';
import { FormDialog } from './FormDialog';
import { RecipientPicker } from './RecipientPicker';

/**
 * Send a report by email to system users (Report Center step 4a). Recipients are picked from the people of the system (1 to 20), there is no free address field.
 * The mail carries a link and no data: each recipient sees the report under their own access. The send is saved in the delivery log with a snapshot.
 */
export function ReportSendDialog({ reportKey, params, open, onClose, onSent }: { reportKey: string; params: Omit<ReportSendInput, 'recipients' | 'note'>; open: boolean; onClose: () => void; onSent: () => void }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const [note, setNote] = useState('');
  const send = useSendReport();
  const close = () => { setPicked([]); setNote(''); send.reset(); onClose(); };
  return (
    <FormDialog open={open} onClose={close} title={t('reportCenter.send_title')} testid="rc-send" withReason={false} busy={send.isPending} disabled={!picked.length}
      submitLabel={t('reportCenter.send')} error={send.isError ? t('reportCenter.send_failed') : null}
      onSubmit={() => send.mutate({ key: reportKey, input: { ...params, recipients: picked.map((p) => p.id), ...(note.trim() ? { note: note.trim() } : {}) } }, { onSuccess: () => { close(); onSent(); } })}>
      <p className="text-sm text-mute">{t('reportCenter.send_note')}</p>
      <RecipientPicker picked={picked} onChange={setPicked} testid="rc-send" />
      <label className="block text-sm">{t('reportCenter.note')}
        <textarea className="input block min-h-16 w-full" maxLength={500} data-testid="rc-send-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </FormDialog>
  );
}
