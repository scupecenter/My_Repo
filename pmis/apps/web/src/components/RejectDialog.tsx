import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FormDialog } from './FormDialog';
import { RequiredMark } from './RequiredMark';
import { PlainInput } from '@/components/fieldTypeLibrary';

/** Return-with-note dialog: the note is mandatory (client check mirrors the server's 422 note_required). Built on the standard FormDialog frame. */
export function RejectDialog({ open, title, onClose, onSend }: { open: boolean; title: string; onClose: () => void; onSend: (note: string) => void }) {
  const { t } = useTranslation();
  const [note, setNote] = useState('');
  const [err, setErr] = useState(false);
  return (
    <FormDialog open={open} onClose={onClose} title={title} description={t('approvals.note_required')} testid="reject-dialog" withReason={false} danger submitTestid="reject-submit" errorTestid="reject-error"
      submitLabel={t('approvals.send')} error={err ? t('approvals.note_required') : null} onSubmit={() => (note.trim() ? onSend(note.trim()) : setErr(true))}>
      <label htmlFor="reject-note" className="block text-sm font-semibold">{t('approvals.note')}<RequiredMark /></label>
      <PlainInput type="longtext" code="reject-note" value={note} onChange={(nv) => { setNote(nv); setErr(false); }} extra={{ id: "reject-note", testid: "reject-note", className: "input min-h-24" }} />
    </FormDialog>
  );
}
