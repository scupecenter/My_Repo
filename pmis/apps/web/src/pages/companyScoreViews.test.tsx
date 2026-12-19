import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { avgTotal, bestFirst, tradeSummary, typeSummary } from '@/lib/companyScoreGroups';
import { renderApp, signIn } from '@/test/utils';
import { ContractorsReports } from './ContractorsReports';
import { Dashboard } from './Dashboard';

describe('company score views (K6)', () => {
  it('groups by type, averages and ranks best first with no-data last', () => {
    const items = [
      { party_id: 'a', name: 'A', total: 60 }, { party_id: 'b', name: 'B', total: 80 }, { party_id: 'c', name: 'C', total: null }, { party_id: 'd', name: 'D', total: 90 },
    ];
    const typeOf = (id: string) => (id === 'd' ? 'supplier' : 'cw_contractor');
    expect(typeSummary(items, typeOf)).toEqual([{ type: 'cw_contractor', count: 3, avg: 70 }, { type: 'supplier', count: 1, avg: 90 }]);
    expect(avgTotal([{ party_id: 'c', name: 'C', total: null }])).toBeNull();
    expect(bestFirst(items).map((i) => i.name)).toEqual(['D', 'B', 'A', 'C']);
  });

  it('counts a company under each trade of its teams and leaves a company with none out of the trade tabs', () => {
    const items = [{ party_id: 'a', name: 'A', total: 60 }, { party_id: 'b', name: 'B', total: 80 }, { party_id: 'c', name: 'C', total: 90 }];
    const trades: Record<string, string[]> = { a: ['Fiber', 'Survey'], b: ['Fiber'], c: [] };
    expect(tradeSummary(items, (id) => trades[id] ?? [])).toEqual([{ trade: 'Fiber', count: 2, avg: 70 }, { trade: 'Survey', count: 1, avg: 60 }]);
  });

  it('filters the ranking by trade', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/reports/contractors" element={<ContractorsReports />} /></Routes>, { route: '/reports/contractors' });
    expect(await screen.findByTestId('rank-Delta Build')).toBeInTheDocument();
    expect(screen.getByTestId('rank-trade-Fiber')).toHaveTextContent('1');
    fireEvent.click(screen.getByTestId('rank-trade-Fiber'));
    expect(screen.getByTestId('rank-Delta Build')).toBeInTheDocument();
    expect(screen.getByTestId('rank-trade-Tower RT')).toHaveTextContent('1');
    fireEvent.click(screen.getByTestId('rank-trade-Tower RT'));
    expect(screen.getByTestId('rank-Delta Build')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('rank-trade-all'));
    expect(screen.getByTestId('rank-Delta Build')).toBeInTheDocument();
  }, 30_000);

  it('switches the ranking to cards and filters by company type', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/reports/contractors" element={<ContractorsReports />} /></Routes>, { route: '/reports/contractors' });
    expect(await screen.findByTestId('rank-Delta Build')).toBeInTheDocument();
    expect(screen.getByTestId('rank-type-all')).toHaveTextContent('1');
    fireEvent.click(screen.getByTestId('rank-type-cw_contractor'));
    expect(screen.getByTestId('rank-type-cw_contractor')).toHaveTextContent('CW contractor');
    fireEvent.click(screen.getByTestId('rank-view-cards'));
    const card = await screen.findByTestId('rank-card-Delta Build');
    expect(card).toHaveTextContent('#1');
    expect(card).toHaveTextContent('Schedule');
    fireEvent.click(screen.getByTestId('rank-type-all'));
    fireEvent.click(screen.getByTestId('rank-open-Delta Build'));
    expect(await screen.findByTestId('factor-schedule')).toHaveTextContent('80');
  }, 30_000);

  it('prints the ranking as an A4 landscape report grouped by company type, with the filter line and the print button', async () => {
    await signIn('pm');
    const spy = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderApp(<Routes><Route path="/reports/contractors" element={<ContractorsReports />} /></Routes>, { route: '/reports/contractors' });
    expect(await screen.findByTestId('score-print')).toHaveAttribute('data-orientation', 'landscape');
    expect(screen.getByTestId('score-print-head')).toHaveTextContent('Company score report');
    expect(screen.getByTestId('score-print-filters')).toHaveTextContent('All');
    const row = await screen.findByTestId('score-print-row-Delta Build');
    expect(row).toHaveTextContent('80');
    expect(screen.getByTestId('score-print-group-cw_contractor')).toHaveTextContent('Average');
    fireEvent.click(screen.getByTestId('score-print-button'));
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  }, 30_000);

  it('shows the company score on the dashboard scorecard', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/dashboard" element={<Dashboard />} /></Routes>, { route: '/dashboard' });
    const block = await screen.findByTestId('dash-company-score', {}, { timeout: 10000 });
    expect(block).toHaveTextContent('Company score');
    expect(await screen.findByTestId('dash-cscore-Delta Build')).toBeInTheDocument();
    expect(screen.getByTestId('dash-cscore-avg')).toHaveTextContent('Average');
  }, 30_000);
});
