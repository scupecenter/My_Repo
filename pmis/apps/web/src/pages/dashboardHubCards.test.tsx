import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { DashboardOps } from '@/api/dashboard';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { HubCardsCard } from './dashboardHubCards';

const strip = vi.hoisted(() => ({ v: undefined as unknown }));
vi.mock('@/api/dashboard', () => ({ useAlertsStrip: () => ({ data: strip.v }) }));

const na = { available: false };
const ops = (over: Record<string, unknown>) => ({ approvals: na, warehouse_pending: na, quality: na, permits_hse: na, compare: na, finance: na, ...over }) as unknown as DashboardOps;
const show = (o: DashboardOps | undefined) => renderApp(<HubCardsCard ops={o} />);

describe('HubCardsCard (FINAL-D1)', () => {
  it('draws nothing while the answer is loading', async () => {
    await signIn('pm');
    show(undefined);
    expect(screen.queryByTestId('dash-hub-cards')).toBeNull();
  });
  it('shows only the tiles the caller may see', async () => {
    await signIn('pm');
    show(ops({ approvals: { available: true, total: 7 }, quality: { available: true, ncrs: { open: 2 }, snags: { open: 5 }, first_pass_pct: 91.5 } }));
    expect(screen.getByTestId('dash-hub-work')).toHaveTextContent('7');
    expect(screen.getByTestId('dash-hub-ncr')).toHaveTextContent('2');
    expect(screen.getByTestId('dash-hub-pass')).toHaveTextContent('91.5%');
    expect(screen.queryByTestId('dash-hub-stock')).toBeNull();
    expect(screen.queryByTestId('dash-hub-finance')).toBeNull();
    expect(screen.queryByTestId('dash-hub-portfolio')).toBeNull();
  });
  it('shows the warranty and DLP tile from the alerts strip when that register has dates to watch', async () => {
    await signIn('pm');
    strip.v = { expiries: [{ register_key: 'warranty_dlp', name_en: 'Warranty', name_ar: null, field: 'end_date', expired: 2, soon: 5, lead_days: 90 }], failed_jobs: null, link_health: null };
    show(ops({}));
    expect(screen.getByTestId('dash-hub-warranty')).toHaveTextContent('7');
    strip.v = undefined;
  });
  it('says so when no tile is available', async () => {
    await signIn('pm');
  it('shows the warranty and DLP tile from the alerts strip when that register has dates to watch', () => {
    strip.v = { expiries: [{ register_key: 'warranty_dlp', name_en: 'Warranty', name_ar: null, field: 'end_date', expired: 2, soon: 5, lead_days: 90 }], failed_jobs: null, link_health: null };
    show(ops({}));
    expect(screen.getByTestId('dash-hub-warranty')).toHaveTextContent('7');
    strip.v = undefined;
  });
  it('says so when no tile is available', () => {
    show(ops({}));
    expect(screen.getByTestId('dash-hub-none')).toBeTruthy();
  });
  it('adds the portfolio tile only while the setting is on (N-133, 0.15.2003)', async () => {
    await signIn('pm');
    show(ops({}));
    expect(screen.getByTestId('dash-hub-none')).toBeTruthy();
    expect(screen.queryByTestId('dash-hub-portfolio')).toBeNull();
    const s = await api.get<{ version: number }>('/settings/dashboard/portfolio');
    await api.put('/settings/dashboard/portfolio', { version: s.version, body: { enabled: true, reason: 'Turn the portfolio on for the programme' } });
    show(ops({}));
    // the one portfolio rollup mock carries two projects (north, south)
    expect(await screen.findByTestId('dash-hub-portfolio')).toHaveTextContent('2');
  });
});
