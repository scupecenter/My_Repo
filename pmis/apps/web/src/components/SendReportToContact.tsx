import { Send } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { usePreviewReportContact, useReportContactOptions, useSendReportContact, type ReportContactSendResult } from '@/api/reportContacts';
import { errText, FormDialog } from '@/components/FormDialog';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';

/**
 * m166 (migration 1113): send the text of a report to the company's own contacts. Shown only while the switch is on, the report is allowed, the viewer has the right and the
 * company has an active contact with an email. Step 1 picks the contacts, step 2 shows the exact text and the addresses and sends only on the explicit confirm.
 */
export function SendReportToContact({ partyId, report }: { partyId: string; report: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const opts = useReportContactOptions(partyId);
  const preview = usePreviewReportContact(), send = useSendReportContact();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [step, setStep] = useState<'pick' | 'confirm' | 'done'>('pick');
  const [result, setResult] = useState<ReportContactSendResult | null>(null);
  const o = opts.data;
  if (!o || !o.enabled || !o.reports.includes(report) || o.contacts.length === 0) return null;
  const req = { party_id: partyId, report, contact_ids: picked };
  const reset = () => { setOpen(false); setStep('pick'); setPicked([]); setResult(null); preview.reset(); send.reset(); };
  const err = preview.isError ? errText(preview.error, t) : send.isError ? errText(send.error, t) : null;
  return (
    <>
      <Tip text={t('reportContacts.send')}>
        <button className="btn" aria-label={t('reportContacts.send')} data-testid="report-contact-open" onClick={() => { setPicked(o.contacts.filter((c) => c.is_primary).map((c) => c.id)); setOpen(true); }}><Send size={16} /></button>
      </Tip>
      {open && step === 'pick' && (
        <FormDialog open onClose={reset} testid="report-contact-dialog" title={t('reportContacts.send')} withReason={false} disabled={picked.length === 0} busy={preview.isPending} error={err} submitLabel={t('reportContacts.preview')}
          onSubmit={() => preview.mutate(req, { onSuccess: () => setStep('confirm') })}>
          <p className="text-sm text-mute">{t('reportContacts.pick_note')}</p>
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
