import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ReportAlertsPage } from './ReportAlerts';

/** C1-6 (10281): instant report alerts. The API module is mocked; the database functions are tested by the API test. */
const subscribed = vi.fn();
const muted = vi.fn();
vi.mock('@/api/reportAlerts', () => ({
  useOpenAlerts: () => ({ data: { items: [{ alert_key: 'evm-breach', report_key: 'register-risks', status: 'active', evaluated_at: '2026-12-12T00:00:00Z', muted_until: null }] }, isLoading: false }),
  useAlertHits: () => ({ data: [{ id: 'h1', alert_key: 'evm-breach', value: {}, status: 'active', recipients: [], evaluated_at: '2026-12-12T00:00:00Z', muted_until: null, note: null }], isLoading: false }),
  useEvaluateAlert: () => ({ mutate: () => undefined, isPending: false }),
  useMuteAlert: () => ({ mutate: (body: unknown, opts: { onSuccess?: () => void }) => { muted(body); opts.onSuccess?.(); }, isPending: false }),
  useSubscribeAlert: () => ({ mutate: (body: unknown, opts: { onSuccess?: () => void }) => { subscribed(body); opts.onSuccess?.(); }, isPending: false }),
  useAlertSettings: () => ({ data: { version: 1, enabled: true, rate_limit_per_recipient_per_hour: 10, default_dwell_seconds: 60, default_cooldown_seconds: 300, updated_at: null, updated_by: null }, isLoading: false }),
  useSetAlertSettings: () => ({ mutate: () => undefined, isPending: false }),
}));

const page = () => renderApp(<Routes><Route path="/reports/alerts" element={<ReportAlertsPage />} /></Routes>, { route: '/reports/alerts' });

describe('Instant report alerts', () => {
  it('shows the live strip and the hits of one report, and subscribes', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('report-alerts-strip');
    expect(screen.getByTestId('report-alerts-strip')).toHaveTextContent('evm-breach');
    fireEvent.change(screen.getByTestId('report-alerts-report-key'), { target: { value: 'register-risks' } });
    await screen.findByTestId('report-alerts-hits');
    expect(screen.getByTestId('report-alerts-hits')).toHaveTextContent('evm-breach');
    fireEvent.change(screen.getByTestId('report-alerts-alert-key'), { target: { value: 'evm-breach' } });
    fireEvent.click(screen.getByTestId('report-alerts-subscribe'));
    expect(subscribed).toHaveBeenCalledWith({ report_key: 'register-risks' });
  });

  it('mutes one alert with a reason', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('report-alerts-strip');
    fireEvent.change(screen.getByTestId('report-alerts-alert-key'), { target: { value: 'evm-breach' } });
    fireEvent.change(screen.getByTestId('report-alerts-mute-until'), { target: { value: '2026-12-13T10:00' } });
    fireEvent.change(screen.getByTestId('report-alerts-mute-reason'), { target: { value: 'Planned maintenance' } });
    fireEvent.click(screen.getByTestId('report-alerts-mute'));
    expect(muted).toHaveBeenCalledWith(expect.objectContaining({ reason: 'Planned maintenance' }));
  });
});
