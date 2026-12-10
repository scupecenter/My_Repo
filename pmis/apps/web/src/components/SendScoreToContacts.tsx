import { Send } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useReportContactOptions } from '@/api/reports';
import { ReportSendDialog } from '@/components/ReportSendDialog';
import { useToast } from '@/components/Toast';

/** The report of this screen. It is the company ranking report of the Report Center (source: the score engine). */
const SCORE_REPORT = 'contractor_ranking';

/**
 * 0.15.8408: send the company score report to the saved contacts of this company, from the company page. It reuses the send dialog of the Report Center (company and contacts
 * preselected, the form of the mail as Settings allows, the exact mail shown before it goes), so the switch, the file options, the Mail policy, the audit and the delivery log are
 * the same. It is shown only while sending to contacts is on, the report is on the list of Settings, the viewer may send and the company has a contact with an email.
 */
export function SendScoreToContacts({ partyId }: { partyId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const opts = useReportContactOptions(partyId);
  const o = opts.data;
  if (!o || !o.enabled || (Array.isArray(o.reports) && !o.reports.includes(SCORE_REPORT)) || o.contacts.length === 0) return null;
  return (
    <>
      <button type="button" className="btn ms-auto inline-flex items-center gap-1" data-testid="score-send-contacts" onClick={() => setOpen(true)}><Send size={14} aria-hidden="true" />{t('companyScore.send_contacts')}</button>
      <ReportSendDialog reportKey={SCORE_REPORT} params={{}} presetParty={partyId} open={open} onClose={() => setOpen(false)} onSent={() => toast(t('companyScore.send_contacts_done'))} />
    </>
  );
}
