import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSendReport, useSendReportToContacts, type ReportSendInput } from '@/api/reports';
import type { UserPickerItem } from '@/api/types';
import { CompanyContactsPicker, type PickedContact } from './CompanyContactsPicker';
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
  const [contacts, setContacts] = useState<PickedContact[]>([]);
  const send = useSendReport();
  const sendContacts = useSendReportToContacts();
  const close = () => { setPicked([]); setContacts([]); setNote(''); send.reset(); sendContacts.reset(); onClose(); };
  const body = note.trim() ? { note: note.trim() } : {};
  const failed = send.isError || sendContacts.isError;
  // users first, then the contacts' notice (each its own request; a refusal of the contacts, for example while the switch is OFF, is shown and nothing else is hidden)
  const submit = () => {
    const toContacts = () => (contacts.length ? sendContacts.mutate({ key: reportKey, input: { ...params, contact_ids: contacts.map((c) => c.id), ...body } }, { onSuccess: () => { close(); onSent(); } }) : undefined);
    if (picked.length) send.mutate({ key: reportKey, input: { ...params, recipients: picked.map((p) => p.id), ...body } }, { onSuccess: () => { if (contacts.length) toContacts(); else { close(); onSent(); } } });
    else toContacts();
  };
  return (
    <FormDialog open={open} onClose={close} title={t('reportCenter.send_title')} testid="rc-send" withReason={false} busy={send.isPending || sendContacts.isPending} disabled={!picked.length && !contacts.length}
      submitLabel={t('reportCenter.send')} error={failed ? t('reportCenter.send_failed') : null}
      onSubmit={submit}>
      <p className="text-sm text-mute">{t('reportCenter.send_note')}</p>
      <RecipientPicker picked={picked} onChange={setPicked} testid="rc-send" />
      <CompanyContactsPicker picked={contacts} onChange={setContacts} testid="rc-send" />
      <label className="block text-sm">{t('reportCenter.note')}
        <textarea className="input block min-h-16 w-full" maxLength={500} data-testid="rc-send-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </FormDialog>
  );
}
