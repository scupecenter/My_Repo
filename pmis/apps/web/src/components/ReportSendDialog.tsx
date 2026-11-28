import { useState } from 'react';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { usePicker } from '@/api/admin';
import { useSendReport, type ReportSendInput } from '@/api/reports';
import type { UserPickerItem } from '@/api/types';
import { FormDialog } from './FormDialog';

/**
 * Send a report by email to system users (Report Center step 4a). Recipients are picked from the people of the system (1 to 20), there is no free address field.
 * The mail carries a link and no data: each recipient sees the report under their own access. The send is saved in the delivery log with a snapshot.
 */
export function ReportSendDialog({ reportKey, params, open, onClose, onSent }: { reportKey: string; params: Omit<ReportSendInput, 'recipients' | 'note'>; open: boolean; onClose: () => void; onSent: () => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const [note, setNote] = useState('');
  const found = usePicker(q);
  const send = useSendReport();
  const add = (u: UserPickerItem) => { if (picked.length < 20 && !picked.some((p) => p.id === u.id)) setPicked([...picked, u]); setQ(''); };
  const close = () => { setPicked([]); setNote(''); setQ(''); send.reset(); onClose(); };
  return (
    <FormDialog open={open} onClose={close} title={t('reportCenter.send_title')} testid="rc-send" withReason={false} busy={send.isPending} disabled={!picked.length}
      submitLabel={t('reportCenter.send')} error={send.isError ? t('reportCenter.send_failed') : null}
      onSubmit={() => send.mutate({ key: reportKey, input: { ...params, recipients: picked.map((p) => p.id), ...(note.trim() ? { note: note.trim() } : {}) } }, { onSuccess: () => { close(); onSent(); } })}>
      <p className="text-sm text-mute">{t('reportCenter.send_note')}</p>
      <label className="block text-sm">{t('reportCenter.recipients')}
        <input className="input block w-full" data-testid="rc-send-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('reportCenter.recipients_ph')} />
      </label>
      {!!found.data?.length && (
        <ul className="card max-h-40 overflow-y-auto text-sm" data-testid="rc-send-found">
          {found.data.map((u) => <li key={u.id}><button type="button" className="w-full p-2 text-start hover:bg-card2" data-testid={`rc-send-add-${u.id}`} onClick={() => add(u)}>{u.display_name}</button></li>)}
        </ul>
      )}
      <ul className="flex flex-wrap gap-1" data-testid="rc-send-picked">
        {picked.map((u) => (
          <li key={u.id} className="chip border border-line bg-card">{u.display_name}
            <button type="button" className="ms-1" aria-label={t('reportCenter.remove', { name: u.display_name })} onClick={() => setPicked(picked.filter((p) => p.id !== u.id))}><X size={12} /></button>
          </li>
        ))}
      </ul>
      <label className="block text-sm">{t('reportCenter.note')}
        <textarea className="input block min-h-16 w-full" maxLength={500} data-testid="rc-send-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
    </FormDialog>
  );
}
