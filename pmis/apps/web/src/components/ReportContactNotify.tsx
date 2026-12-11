import { useState } from 'react';
import {
  useContactSummary,
  useNotifyContactSummary,
  useRetryFailedContacts,
  useTestSend,
} from '@/api/reportContactNotify';
import { useToast } from '@/components/Toast';

/** The sender summary line ("sent to 3 contacts, failed 1"). */
export function summaryLine(sent: number, failed: number, pending: number): string {
  return `Notification sent to ${sent} contacts, failed ${failed}, pending ${pending}`;
}

/**
 * C1-16 (migration 10323): the sender summary card of one delivery — counts
 * plus the failed contacts with their reasons, a "retry the failed ones
 * only" button, and a one-time in-app summary notification to the sender.
 */
export function ContactNotifySummary({ deliveryId, reportName }: { deliveryId: string; reportName: string }) {
  const toast = useToast();
  const { data } = useContactSummary(deliveryId);
  const notify = useNotifyContactSummary(deliveryId);
  const retry = useRetryFailedContacts(deliveryId);
  if (!data) return <p>Loading summary…</p>;
  return (
    <section aria-label="Sender summary">
      <h3>Sender summary</h3>
      <p data-testid="contact-summary-line">{summaryLine(data.sent, data.failed, data.pending)}</p>
      {data.tests > 0 ? <p>{data.tests} test send(s) — not counted above.</p> : null}
      {data.failed_contacts.length > 0 ? (
        <ul>
          {data.failed_contacts.map((c, i) => (
            <li key={i} data-testid={`contact-failed-${i}`}>
              {c.contact_name} ({c.company_name}) — {c.error ?? 'unknown reason'}
            </li>
          ))}
        </ul>
      ) : null}
      <button type="button" data-testid="contact-summary-notify" disabled={notify.isPending || data.summary_notified}
        onClick={() => notify.mutate(undefined, { onError: () => toast('Sending the summary failed.') })}>
        {data.summary_notified ? 'Summary sent' : 'Send me the summary'}
      </button>
      <button type="button" data-testid="contact-retry-failed" disabled={retry.isPending || data.failed === 0}
        onClick={() => retry.mutate(
          { report_name: reportName, as_of: new Date().toISOString() },
          { onSuccess: (r) => toast(`Retried ${r.retried} contact(s).`), onError: () => toast('Retrying the failed contacts failed.') },
        )}>
        Retry the failed ones only
      </button>
    </section>
  );
}

/**
 * C1-16: the test-send button of the contact notification dialog — sends
 * the real notice to one chosen contact before the bulk send.
 */
export function ContactTestSend({ reportKey, reportName, contactId, contactName }: {
  reportKey: string;
  reportName: string;
  contactId: string;
  contactName: string;
}) {
  const toast = useToast();
  const [note, setNote] = useState('');
  const test = useTestSend(reportKey);
  return (
    <section aria-label="Test send">
      <h3>Test send</h3>
      <p>Send the real notice to one contact ({contactName}) before the bulk send. The test is recorded separately and never counts as a delivery.</p>
      <label>
        Note
        <input data-testid="contact-test-note" value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <button type="button" data-testid="contact-test-send" disabled={test.isPending || contactId.length === 0}
        onClick={() => test.mutate(
          { contact_id: contactId, report_name: reportName, as_of: new Date().toISOString(), note: note.trim() || undefined },
          { onSuccess: (r) => toast(r.status === 'sent' ? 'Test notice sent.' : 'Test notice failed.'), onError: () => toast('Test send failed.') },
        )}>
        Send test to one contact
      </button>
      {test.data ? <p data-testid="contact-test-result">Test send: {test.data.status}</p> : null}
    </section>
  );
}
