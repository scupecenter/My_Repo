import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@/i18n';

const notifyMock = vi.fn();
const retryMock = vi.fn();
const testMock = vi.fn();
vi.mock('@/api/reportContactNotify', () => ({
  useContactNotifySettings: () => ({ data: { notify_sender_summary: true, test_send_enabled: true, enabled: true } }),
  useContactSummary: () => ({
    data: {
      delivery_id: 'd1', report_key: 'r1', sent: 3, failed: 1, pending: 0, tests: 1, summary_notified: false,
      failed_contacts: [{ contact_name: 'Bilal', company_name: 'Beta', address: 'bilal@example.com', error: 'mailbox full' }],
    },
  }),
  useNotifyContactSummary: () => ({ mutate: notifyMock, isPending: false }),
  useRetryFailedContacts: () => ({ mutate: retryMock, isPending: false }),
  useTestSend: () => ({ mutate: testMock, isPending: false, data: undefined }),
}));
vi.mock('@/components/Toast', () => ({ useToast: () => vi.fn() }));

import { ContactNotifySummary, ContactTestSend, summaryLine } from './ReportContactNotify';

describe('summaryLine', () => {
  it('reads "sent to 3 contacts, failed 1"', () => {
    expect(summaryLine(3, 1, 0)).toBe('Notification sent to 3 contacts, failed 1, pending 0');
  });
});

describe('ContactNotifySummary', () => {
  beforeEach(() => { notifyMock.mockReset(); retryMock.mockReset(); testMock.mockReset(); });

  it('shows the counts, the failed contact with its reason, and retries only the failed ones', async () => {
    retryMock.mockImplementation((_b: unknown, opts: { onSuccess: (r: { retried: number }) => void }) => opts.onSuccess({ retried: 1 }));
    render(<ContactNotifySummary deliveryId="d1" reportName="Monthly progress" />);
    expect(screen.getByTestId('contact-summary-line')).toHaveTextContent('sent to 3 contacts, failed 1');
    expect(screen.getByTestId('contact-failed-0')).toHaveTextContent('Bilal (Beta) — mailbox full');
    expect(screen.getByText('1 test send(s) — not counted above.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('contact-retry-failed'));
    await waitFor(() => expect(retryMock).toHaveBeenCalledTimes(1));
    expect((retryMock.mock.calls[0][0] as { report_name: string }).report_name).toBe('Monthly progress');
    fireEvent.click(screen.getByTestId('contact-summary-notify'));
    expect(notifyMock).toHaveBeenCalledTimes(1);
  });

  it('sends a test to one contact with the note', async () => {
    testMock.mockImplementation((_b: unknown, opts: { onSuccess: (r: { status: string }) => void }) => opts.onSuccess({ status: 'sent' }));
    render(<ContactTestSend reportKey="r1" reportName="Monthly progress" contactId="c1" contactName="Amina" />);
    fireEvent.change(screen.getByTestId('contact-test-note'), { target: { value: 'please confirm receipt' } });
    fireEvent.click(screen.getByTestId('contact-test-send'));
    await waitFor(() => expect(testMock).toHaveBeenCalledTimes(1));
    const body = testMock.mock.calls[0][0] as { contact_id: string; note: string };
    expect(body.contact_id).toBe('c1');
    expect(body.note).toBe('please confirm receipt');
  });
});
