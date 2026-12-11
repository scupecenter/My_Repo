import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SmsChannelPage } from './SmsChannel';

/** C1-6 (10282): SMS channel. The API module is mocked; the database functions are tested by the API test. */
const optIn = vi.fn();
const tested = vi.fn();
vi.mock('@/api/smsChannel', () => ({
  useSmsSettings: () => ({ data: { version: 1, enabled: true, provider: 'demo-provider', sender_id: 'SHAM', provider_secret_ref: 'sms-provider-key', monthly_cap_per_recipient: 10, templates: { ar: 'x', en: 'y' }, updated_at: null, updated_by: null }, isLoading: false }),
  useSetSmsSettings: () => ({ mutate: () => undefined, isPending: false }),
  useSmsOptIn: () => ({ mutate: (body: unknown, opts: { onSuccess?: () => void }) => { optIn(body); opts.onSuccess?.(); }, isPending: false }),
  useSmsTest: () => ({ mutate: (body: unknown, opts: { onSuccess?: (r: unknown) => void }) => { tested(body); opts.onSuccess?.({ delivery_id: 'd1' }); }, isPending: false }),
  useSmsDeliveries: () => ({ data: [{ id: 'd0', phone: '+218****', kind: 'report_alert_sms', template_key: 'ar', status: 'sent', provider: 'demo-provider', error: null, created_at: '2026-12-12T00:00:00Z', sent_at: '2026-12-12T00:01:00Z' }], isLoading: false }),
}));

const page = () => renderApp(<Routes><Route path="/notifications/sms" element={<SmsChannelPage />} /></Routes>, { route: '/notifications/sms' });

describe('SMS channel', () => {
  it('saves an opt-in and sends a test message to one number', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('sms-channel-list');
    fireEvent.change(screen.getByTestId('sms-channel-phone'), { target: { value: '+218900000000' } });
    fireEvent.click(screen.getByTestId('sms-channel-save-optin'));
    expect(optIn).toHaveBeenCalledWith({ phone: '+218900000000', opted_in: true });
    fireEvent.click(screen.getByTestId('sms-channel-test'));
    expect(tested).toHaveBeenCalledWith({ phone: '+218900000000', template_key: 'ar' });
  });
});
