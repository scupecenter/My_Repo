import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { DashboardOps } from '@/api/dashboard';
import { HubCardsCard } from './dashboardHubCards';

const fin = vi.hoisted(() => ({ v: null as unknown }));
vi.mock('@/api/financeHub', () => ({ useFinanceOrders: () => ({ data: fin.v }) }));

const strip = vi.hoisted(() => ({ v: undefined as unknown }));
vi.mock('@/api/dashboard', () => ({ useAlertsStrip: () => ({ data: strip.v }) }));

const na = { available: false };
const ops = (over: Record<string, unknown>) => ({ approvals: na, warehouse_pending: na, quality: na, permits_hse: na, compare: na, finance: na, ...over }) as unknown as DashboardOps;
const show = (o: DashboardOps | undefined) => render(<MemoryRouter><HubCardsCard ops={o} /></MemoryRouter>);

describe('HubCardsCard (FINAL-D1)', () => {
  it('draws nothing while the answer is loading', () => {
    show(undefined);
    expect(screen.queryByTestId('dash-hub-cards')).toBeNull();
  });
  it('shows only the tiles the caller may see', () => {
    show(ops({ approvals: { available: true, total: 7 }, quality: { available: true, ncrs: { open: 2 }, snags: { open: 5 }, first_pass_pct: 91.5 } }));
    expect(screen.getByTestId('dash-hub-work')).toHaveTextContent('7');
    expect(screen.getByTestId('dash-hub-ncr')).toHaveTextContent('2');
    expect(screen.getByTestId('dash-hub-pass')).toHaveTextContent('91.5%');
    expect(screen.queryByTestId('dash-hub-stock')).toBeNull();
    expect(screen.queryByTestId('dash-hub-finance')).toBeNull();
  });
  it('shows the finance per order tile only when the finance hub answers', () => {
    fin.v = { currency: 'LYD', orders: 12, flagged: 3, rows: [], truncated: false };
    show(ops({}));
    expect(screen.getByTestId('dash-hub-orders')).toHaveTextContent('3');
    fin.v = null;
    show(ops({}));
    expect(screen.getAllByTestId('dash-hub-none').length).toBe(1);
  });
  it('shows the warranty and DLP tile from the alerts strip when that register has dates to watch', () => {
    strip.v = { expiries: [{ register_key: 'warranty_dlp', name_en: 'Warranty', name_ar: null, field: 'end_date', expired: 2, soon: 5, lead_days: 90 }], failed_jobs: null, link_health: null };
    show(ops({}));
    expect(screen.getByTestId('dash-hub-warranty')).toHaveTextContent('7');
    strip.v = undefined;
  });
  it('says so when no tile is available', () => {
    fin.v = null;
    show(ops({}));
    expect(screen.getByTestId('dash-hub-none')).toBeTruthy();
  });
});
