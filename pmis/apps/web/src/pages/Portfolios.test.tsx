import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import type { PortfolioDetail, PortfolioSummary } from '@/api/types';
import { Portfolios } from './Portfolios';
import { PortfolioDetail as PortfolioDetailPage } from './PortfolioDetail';

const OWNER = { id: '11111111-1111-4111-8111-111111111111', display_name: 'Demo User 01', employee_id: '1001' };
const P1 = '22222222-2222-4222-8222-222222222222';
const S1 = '33333333-3333-4333-8333-333333333333';

const summaries: PortfolioSummary[] = [
  { grouping_kind: 'operational_site_group', id: P1, name: 'North batch', description: 'First group', owner: OWNER, site_count: 2, latest_status: null, version: 1, can_edit: true, created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z' },
  { grouping_kind: 'operational_site_group', id: '44444444-4444-4444-8444-444444444444', name: 'Empty one', description: null, owner: OWNER, site_count: 0, latest_status: { id: '55555555-5555-4555-8555-555555555555', week_start: '2026-11-29', health: 'at_risk', summary: 'Behind plan.', author: OWNER, created_at: '2026-12-01T08:00:00Z' }, version: 3, can_edit: false, created_at: '2026-12-01T08:00:00Z', updated_at: '2026-12-01T08:00:00Z' },
];

const detail: PortfolioDetail = {
  ...summaries[0],
  progress_pct: 42.5, planned_pct: 50, spi: 0.85, rag: 'at_risk',
  rows: [
    {
      site: { id: S1, code: 'WM105', name: 'Site One', region_id: 5 }, status: 'in_progress', phase: 'Phase 1',
      progress_pct: 42.5, planned_pct: 50, spi: 0.85, rag: 'at_risk', priority: 'high', owner: OWNER,
      start_date: '2026-01-05', end_date: '2026-12-20', open_tasks: 3, overdue_tasks: 1,
    },
    {
      site: { id: '66666666-6666-4666-8666-666666666666', code: 'GM117', name: 'Site Two', region_id: 5 }, status: 'not_started', phase: null,
      progress_pct: null, planned_pct: null, spi: null, rag: null, priority: 'medium', owner: OWNER,
      start_date: null, end_date: null, open_tasks: 0, overdue_tasks: 0,
    },
  ],
  status_updates: [{ id: '77777777-7777-4777-8777-777777777777', week_start: '2026-11-29', health: 'at_risk', summary: 'Two sites behind plan.', author: OWNER, created_at: '2026-12-01T08:00:00Z' }],
};

const listData = { v: summaries };
const detailData = { v: detail };
vi.mock('@/api/portfolios', () => ({
  usePortfolios: () => ({ data: { items: listData.v }, isLoading: false, isError: false, refetch: vi.fn() }),
  usePortfolio: () => ({ data: detailData.v, isLoading: false, isError: false, refetch: vi.fn() }),
  useCreatePortfolio: () => ({ mutate: vi.fn(), isPending: false, isError: false, isSuccess: false }),
  useUpdatePortfolio: () => ({ mutate: vi.fn(), isPending: false, isError: false, isSuccess: false }),
  useDeletePortfolio: () => ({ mutate: vi.fn(), isPending: false, isError: false, isSuccess: false }),
  useAddPortfolioSite: () => ({ mutate: vi.fn(), isPending: false, isError: false, isSuccess: false }),
  useSetPortfolioSite: () => ({ mutate: vi.fn(), isPending: false, isError: false, isSuccess: false }),
  useRemovePortfolioSite: () => ({ mutate: vi.fn(), isPending: false, isError: false, isSuccess: false }),
  usePostPortfolioStatus: () => ({ mutate: vi.fn(), isPending: false, isError: false, isSuccess: false }),
}));

describe('Portfolios page (FT-02, 0.15.4253)', () => {
  it('lists portfolios with site counts and the latest status', () => {
    renderApp(<Portfolios />);
    expect(screen.getByTestId('portfolios-table')).toBeTruthy();
    expect(screen.getByTestId(`portfolio-row-${P1}`)).toHaveTextContent('North batch');
    expect(screen.getByTestId(`portfolio-row-${P1}`)).toHaveTextContent('2');
    expect(screen.getByTestId('portfolio-row-44444444-4444-4444-8444-444444444444')).toHaveTextContent('At risk');
    // only the portfolio the caller may edit offers deletion
    expect(screen.getByTestId(`portfolio-delete-${P1}`)).toBeTruthy();
    expect(screen.queryByTestId('portfolio-delete-44444444-4444-4444-8444-444444444444')).toBeNull();
  });

  it('shows the empty state when there are no portfolios', () => {
    listData.v = [];
    try {
      renderApp(<Portfolios />);
      expect(screen.getByTestId('portfolios-empty')).toBeTruthy();
    } finally {
      listData.v = summaries;
    }
  });
});

describe('Portfolio detail grid (FT-02, 0.15.4253)', () => {
  it('rolls each site up with progress, priority, owner, dates and workload', () => {
    renderApp(<PortfolioDetailPage />);
    expect(screen.getByTestId('portfolio-summary')).toHaveTextContent('42.5%');
    const row = screen.getByTestId(`portfolio-row-${S1}`);
    expect(row).toHaveTextContent('WM105');
    expect(row).toHaveTextContent('Site One');
    expect(row).toHaveTextContent('in_progress');
    expect(row).toHaveTextContent('42.5%');
    expect(row).toHaveTextContent('50.0%');
    expect(row).toHaveTextContent('0.850');
    expect(row).toHaveTextContent('At risk');
    expect(row).toHaveTextContent('Demo User 01');
    expect(row).toHaveTextContent('1 overdue');
    expect(screen.getByTestId(`portfolio-priority-${S1}`)).toHaveValue('high');
    // a site with nothing measured yet shows dashes, not zeroes
    const row2 = screen.getByTestId('portfolio-row-66666666-6666-4666-8666-666666666666');
    expect(row2).toHaveTextContent('GM117');
    expect(row2).toHaveTextContent('—');
    // the latest status update is listed
    expect(screen.getByTestId('portfolio-status-77777777-7777-4777-8777-777777777777')).toHaveTextContent('Two sites behind plan.');
  });

  it('offers the status form and the add-site form to an editor', async () => {
    const u = userEvent.setup();
    renderApp(<PortfolioDetailPage />);
    expect(screen.getByTestId('portfolio-status-form')).toBeTruthy();
    expect(screen.getByTestId('portfolio-add-site')).toBeTruthy();
    await u.type(screen.getByTestId('portfolio-status-summary'), 'Still behind.');
    expect(screen.getByTestId('portfolio-status-post')).not.toBeDisabled();
  });
});
