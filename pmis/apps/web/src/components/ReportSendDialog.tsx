import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { previewReportFile, useReportContactOptions, usePreviewReportContact, useSendReport, useSendReportContact, type ReportContactPreview, type ReportSendInput } from '@/api/reports';
import type { UserPickerItem } from '@/api/types';
import { CompanyContactsPicker, type PickedContact } from './CompanyContactsPicker';
import { FormDialog } from './FormDialog';
import { RecipientPicker } from './RecipientPicker';

type Format = 'text' | 'pdf' | 'upload';

/**
 * Send a report by email to system users (Report Center step 4a). Recipients are picked from the people of the system (1 to 20), there is no free address field.
 * The mail carries a link and no data: each recipient sees the report under their own access. The send is saved in the delivery log with a snapshot.
 * Saved company contacts (0.15.613, migration 8630) get a notice as text, the report as a PDF, or an uploaded file, as far as Settings allows; the exact mail is shown before it goes.
 */
export function ReportSendDialog({ reportKey, params, open, onClose, onSent }: { reportKey: string; params: Omit<ReportSendInput, 'recipients' | 'note'>; open: boolean; onClose: () => void; onSent: () => void }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<UserPickerItem[]>([]);
  const [note, setNote] = useState('');
  const [contacts, setContacts] = useState<PickedContact[]>([]);
  const [party, setParty] = useState('');
  const [format, setFormat] = useState<Format | ''>('');
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ReportContactPreview | null>(null);
  const [pdfUrl, setPdfUrl] = useState('');
  const [formatMissing, setFormatMissing] = useState(false);
  const send = useSendReport();
  const sendContacts = useSendReportContact();
  const previewContacts = usePreviewReportContact();
  const options = useReportContactOptions(party);
  const o = options.data;
  const formats: Format[] = o ? [...(o.text_enabled ? ['text' as const] : []), ...(o.attachments_enabled && o.pdf_available && o.allowed_types.includes('pdf') ? ['pdf' as const] : []), ...(o.attachments_enabled && o.allow_upload ? ['upload' as const] : [])] : ['text'];
  const chosen: Format | '' = format && formats.includes(format) ? format : formats.length === 1 ? formats[0]! : '';
  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);
  const dropPreview = () => { setPreview(null); setPdfUrl(''); previewContacts.reset(); };
  const close = () => { setPicked([]); setContacts([]); setNote(''); setParty(''); setFormat(''); setFile(null); dropPreview(); setFormatMissing(false); send.reset(); sendContacts.reset(); onClose(); };
  const body = note.trim() ? { note: note.trim() } : {};
  const failed = send.isError || sendContacts.isError || previewContacts.isError;
  const contactInput = () => ({ ...params, contact_ids: contacts.map((c) => c.id), format: (chosen || 'text') as Format, ...body });
  const toContacts = () => sendContacts.mutate({ key: reportKey, input: contactInput(), file: chosen === 'upload' ? file : null }, { onSuccess: () => { close(); onSent(); } });
  // the contacts' notice is shown exactly as it will go (subject, text, addresses, file), then sent on the second click
  const askPreview = () => {
    if (!chosen || (chosen === 'upload' && !file)) { setFormatMissing(true); return; }
    setFormatMissing(false);
    previewContacts.mutate({ key: reportKey, input: contactInput(), file: chosen === 'upload' ? file : null }, {
      onSuccess: (p) => {
        setPreview(p);
        if (chosen === 'pdf') void previewReportFile(reportKey, contactInput()).then((b) => setPdfUrl(URL.createObjectURL(b))).catch((err: unknown) => { console.warn('[p1] ReportSendDialog.tsx operation failed:', err instanceof Error ? err.name : 'unknown'); return undefined; });
      },
    });
  };
  // users first, then the contacts' notice (each its own request; a refusal of the contacts, for example while the switch is OFF, is shown and nothing else is hidden)
  const submit = () => {
    if (contacts.length && !preview) { askPreview(); return; }
    if (picked.length) send.mutate({ key: reportKey, input: { ...params, recipients: picked.map((p) => p.id), ...body } }, { onSuccess: () => { if (contacts.length) toContacts(); else { close(); onSent(); } } });
    else toContacts();
  };
  return (
    <FormDialog open={open} onClose={close} title={t('reportCenter.send_title')} testid="rc-send" withReason={false} busy={send.isPending || sendContacts.isPending || previewContacts.isPending} disabled={!picked.length && !contacts.length}
      submitLabel={contacts.length && !preview ? t('reportCenter.contacts_preview') : contacts.length ? t('reportCenter.contacts_send_now') : t('reportCenter.send')} error={failed ? t('reportCenter.send_failed') : null}
      onSubmit={submit}>
      <p className="text-sm text-mute">{t('reportCenter.send_note')}</p>
      <RecipientPicker picked={picked} onChange={setPicked} testid="rc-send" />
      <CompanyContactsPicker picked={contacts} onChange={(c) => { setContacts(c); dropPreview(); }} onParty={(id) => { setParty(id); setFormat(''); setFile(null); dropPreview(); }} testid="rc-send" />
      {!!contacts.length && formats.length > 0 && (
        <fieldset className="space-y-1" data-testid="rc-send-format">
          <legend className="text-sm font-semibold">{t('reportCenter.contacts_format')}</legend>
          {formats.map((f) => (
            <label key={f} className="flex items-center gap-2 text-sm">
              <input type="radio" name="rc-send-format" data-testid={`rc-send-format-${f}`} checked={chosen === f} onChange={() => { setFormat(f); dropPreview(); }} />
              <span>{t(`reportCenter.contacts_form_${f}`)}</span>
            </label>))}
          {chosen === 'upload' && (
            <label className="block text-sm">{t('reportCenter.contacts_choose_file')}
              <input type="file" className="input block w-full" data-testid="rc-send-file" onChange={(e) => { setFile(e.target.files?.[0] ?? null); dropPreview(); }} />
              <span className="text-xs text-mute">{t('reportCenter.contacts_file_limit', { kb: o?.max_attachment_kb ?? 0, types: (o?.allowed_types ?? []).join(', ') })}</span>
            </label>)}
          {formatMissing && <p className="text-sm text-danger" role="alert" data-testid="rc-send-format-missing">{t('reportCenter.contacts_format_required')}</p>}
        </fieldset>
      )}
      {!!contacts.length && !!party && !!o && formats.length === 0 && <p className="text-sm text-mute" data-testid="rc-send-no-form">{t('reportCenter.contacts_no_form')}</p>}
      <label className="block text-sm">{t('reportCenter.note')}
        <textarea className="input block min-h-16 w-full" maxLength={500} data-testid="rc-send-note" value={note} onChange={(e) => { setNote(e.target.value); dropPreview(); }} />
      </label>
      {preview && (
        <section className="space-y-1 rounded border p-2 text-sm" data-testid="rc-send-preview">
          <h3 className="font-semibold">{t('reportCenter.contacts_confirm_title')}</h3>
          <p>{t('reportCenter.contacts_to')}: <span dir="ltr">{preview.recipients.map((r) => `${r.name} <${r.email}>`).join(', ')}</span></p>
          <p className="font-semibold" data-testid="rc-send-preview-subject">{preview.subject}</p>
          <pre className="whitespace-pre-wrap text-xs" data-testid="rc-send-preview-body">{preview.body}</pre>
          <p className="text-xs" data-testid="rc-send-preview-file">{preview.attachment ? t(preview.attachment.source === 'upload' ? 'reportCenter.contacts_attached_upload' : 'reportCenter.contacts_attached', { name: preview.attachment.filename, kb: Math.max(1, Math.round(preview.attachment.size_bytes / 1024)) }) : t('reportCenter.contacts_no_file')}</p>
          {pdfUrl && <iframe title={t('reportCenter.contacts_pdf_preview')} src={pdfUrl} className="h-64 w-full" data-testid="rc-send-preview-pdf" />}
          <p className="text-xs text-mute">{t('reportCenter.contacts_external_note')}</p>
        </section>)}
    </FormDialog>
  );
}
