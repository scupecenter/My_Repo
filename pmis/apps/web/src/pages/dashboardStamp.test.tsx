import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, describe, expect, it } from 'vitest';
import '@/i18n';
import { Card } from './dashboardBits';
import { DashStampSettings } from './settings/DashStampSettings';
import { readCardStamp, stampSource } from './dashboardStamp';

const wrap = (ui: React.ReactElement, qc = new QueryClient()) => render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);

describe('Dashboard per-card source stamp (DB-5)', () => {
  afterEach(() => localStorage.removeItem('dash.cardStamp'));
  it('is on by default and picks the source family by card', () => {
    expect(readCardStamp()).toBe(true);
    expect(stampSource('dash-map').family).toBe('dashboard-site-map');
    expect(stampSource('dash-ps').family).toBe('project-status-by-phase');
    expect(stampSource('dash-health').family).toBe('dashboard');
  });
  it('shows the stamp once a live query has loaded, and the Settings switch hides it', async () => {
    const qc = new QueryClient();
    qc.setQueryData(['dashboard', {}], { a: 1 });
    wrap(<><Card title="T" testid="dash-health"><i /></Card><DashStampSettings /></>, qc);
    expect(await screen.findByTestId('dash-health-stamp')).toBeTruthy();
    await userEvent.click(screen.getByTestId('dash-stamp-toggle'));
    expect(screen.queryByTestId('dash-health-stamp')).toBeNull();
    expect(readCardStamp()).toBe(false);
  });
});
