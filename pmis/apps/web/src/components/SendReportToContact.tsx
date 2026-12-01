import { Send } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { previewReportFile, usePreviewReportContact, useReportContactOptions, useSendReportContact, type ReportContactSendResult } from '@/api/reportContacts';
import { errText, FormDialog } from '@/components/FormDialog';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';

/**
 * m166 (migration 1873): send the text of a report to the company's own contacts. Shown only while the switch is on, the report is allowed, the viewer has the right and the
 * company has an active contact with an email. Step 1 picks the contacts, step 2 shows the exact text and the addresses and sends only on the explicit confirm.
 */
export function SendReportToContact({ partyId, report }: { partyId: string; report: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const opts = useReportContactOptions(partyId);
  const preview = usePreviewReportContact(), send = useSendReportContact();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [format, setFormat] = useState<'text' | 'pdf' | 'xlsx' | 'upload'>('text');
  const [upload, setUpload] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [step, setStep] = useState<'pick' | 'confirm' | 'done'>('pick');
  const [result, setResult] = useState<ReportContactSendResult | null>(null);
  const o = opts.data;
  const label = report === 'company_score' ? t('reportContacts.send') : `${t('reportContacts.send')}: ${t(`reportContacts.report_${report}`)}`;
  if (!o || !o.enabled || !o.reports.includes(report) || o.contacts.length === 0) return null;
  const pdfOk = o.attachments_enabled && o.allowed_types.includes('pdf') && o.pdf_available;
  const xlsxOk = report === 'weekly_pack' && o.attachments_enabled && o.allowed_types.includes('xlsx');
  const upOk = o.attachments_enabled && o.allow_upload;
  const fmt = format === 'xlsx' && !xlsxOk ? 'text' : format === 'pdf' && !pdfOk ? 'text' : format === 'upload' && !upOk ? 'text' : format === 'text' && !o.text_enabled ? (pdfOk ? 'pdf' : xlsxOk ? 'xlsx' : 'upload') : format;
  const req = { party_id: partyId, report, contact_ids: picked, format: fmt, file: fmt === 'upload' ? upload : null };
  const accept = o.allowed_types.map((x) => `.${x}`).join(',');
  const reset = () => { if (fileUrl) URL.revokeObjectURL(fileUrl); setFileUrl(null); setFileErr(null); setFormat('text'); setUpload(null); setOpen(false); setStep('pick'); setPicked([]); setResult(null); preview.reset(); send.reset(); };
  const err = preview.isError ? errText(preview.error, t) : send.isError ? errText(send.error, t) : null;
  return (
    <>
      <Tip text={label}>
        <button className="btn" aria-label={label} data-testid="report-contact-open" onClick={() => { setFormat(o.text_enabled ? 'text' : pdfOk ? 'pdf' : xlsxOk ? 'xlsx' : 'upload'); setPicked(o.contacts.filter((c) => c.is_primary).map((c) => c.id)); setOpen(true); }}><Send size={16} /></button>
      </Tip>
      {open && step === 'pick' && (
        <FormDialog open onClose={reset} testid="report-contact-dialog" title={label} withReason={false} disabled={picked.length === 0 || (!o.text_enabled && !pdfOk && !xlsxOk && !upOk) || (fmt === 'upload' && !upload)} busy={preview.isPending} error={err} submitLabel={t('reportContacts.preview')}
          onSubmit={() => preview.mutate(req, { onSuccess: () => { setStep('confirm'); if (fmt === 'pdf' || fmt === 'xlsx') previewReportFile(req).then((b) => setFileUrl(URL.createObjectURL(b))).catch((e) => setFileErr(errText(e, t))); } })}>
          <p className="text-sm text-mute">{t('reportContacts.pick_note')}</p>
          {(o.text_enabled || pdfOk || xlsxOk || upOk) && (
            <fieldset className="flex flex-wrap gap-3 text-sm" data-testid="report-contact-format">
              {o.text_enabled && <label className="flex items-center gap-1"><input type="radio" name="rc-format" data-testid="report-contact-format-text" checked={fmt === 'text'} onChange={() => setFormat('text')} />{t('reportContacts.form_text')}</label>}
              {upOk && <label className="flex items-center gap-1"><input type="radio" name="rc-format" data-testid="report-contact-format-upload" checked={fmt === 'upload'} onChange={() => setFormat('upload')} />{t('reportContacts.form_upload')}</label>}
              {xlsxOk && <label className="flex items-center gap-1"><input type="radio" name="rc-format" data-testid="report-contact-format-xlsx" checked={fmt === 'xlsx'} onChange={() => setFormat('xlsx')} />{t('reportContacts.form_xlsx')}</label>}
              {pdfOk && <label className="flex items-center gap-1"><input type="radio" name="rc-format" data-testid="report-contact-format-pdf" checked={fmt === 'pdf'} onChange={() => setFormat('pdf')} />{t('reportContacts.form_pdf')}</label>}
            </fieldset>
          )}
          {fmt === 'upload' && (
            <label className="block text-sm">{t('reportContacts.choose_file', { kb: o.max_attachment_kb })}
              <input type="file" accept={accept} className="input mt-1 w-full" data-testid="report-contact-file" onChange={(e) => setUpload(e.target.files?.[0] ?? null)} /></label>
          )}
          {!o.text_enabled && !pdfOk && !xlsxOk && !upOk && <p role="alert" className="text-sm text-lateInk" data-testid="report-contact-no-form">{t('reportContacts.no_form')}</p>}
          <ul className="grid gap-1" data-testid="report-contact-list">
            {o.contacts.map((c) => (
              <li key={c.id}><label className="flex items-center gap-2 text-sm"><input type="checkbox" data-testid={`report-contact-${c.id}`} checked={picked.includes(c.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))} />
                <span>{c.name}{c.role ? ` (${c.role})` : ''}</span><span className="mono text-xs text-mute" dir="ltr">{c.email}</span></label></li>
            ))}
          </ul>
        </FormDialog>
      )}
      {open && step === 'confirm' && preview.data && (
        <FormDialog open wide onClose={reset} testid="report-contact-confirm" title={t('reportContacts.confirm_title')} withReason={false} busy={send.isPending} error={err} submitLabel={t('reportContacts.send_now')}
          onSubmit={() => send.mutate(req, { onSuccess: (r) => { setResult(r); setStep('done'); toast(t('reportContacts.sent', { count: r.sent })); } })}>
          <p className="text-sm font-semibold">{t('reportContacts.to')}</p>
          <ul className="text-sm" data-testid="report-contact-recipients">{preview.data.recipients.map((r) => <li key={r.id}>{r.name} <span className="mono text-xs" dir="ltr">&lt;{r.email}&gt;</span></li>)}</ul>
          <p className="text-sm font-semibold" data-testid="report-contact-subject">{preview.data.subject}</p>
          {preview.data.attachment && (
            <div className="space-y-1" data-testid="report-contact-attachment">
              <p className="text-sm">{t(preview.data.attachment.source === 'upload' ? 'reportContacts.attached_upload' : 'reportContacts.attached', { name: preview.data.attachment.filename, kb: Math.ceil(preview.data.attachment.size_bytes / 1024) })}</p>
              {fileUrl && <iframe title={t('reportContacts.pdf_preview')} src={fileUrl} className="h-72 w-full rounded-md border border-line" data-testid="report-contact-pdf" />}
              {fileErr && <p role="alert" className="text-xs text-lateInk">{fileErr}</p>}
            </div>
          )}
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-card2 p-3 text-xs" dir="auto" data-testid="report-contact-body">{preview.data.body}</pre>
          <p className="text-xs text-mute">{t('reportContacts.external_note')}</p>
        </FormDialog>
      )}
      {open && step === 'done' && result && (
        <FormDialog open onClose={reset} testid="report-contact-result" title={t('reportContacts.result_title')} withReason={false} submitLabel={t('common.close')} onSubmit={reset}>
          <ul className="text-sm" data-testid="report-contact-results">{result.results.map((r) => <li key={r.contact_id}>{r.name}: {t(`reportContacts.result_${r.result}`, { defaultValue: r.result })}{r.reason ? ` (${r.reason})` : ''}</li>)}</ul>
        </FormDialog>
      )}
    </>
  );
}
