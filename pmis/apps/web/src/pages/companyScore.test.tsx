import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ContractorsReports } from './ContractorsReports';
import { SettingsRoutes } from './settings/Settings';

/** K5 (migration 0878): the company score is computed; only the weights, the limits and a bounded adjustment with a reason are typed. */
describe('company score', () => {
  it('shows the ranking with the computed factors, a missing factor without data, and a bounded manual adjustment with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/reports/contractors" element={<ContractorsReports />} /></Routes>, { route: '/reports/contractors' });
    fireEvent.click(await screen.findByTestId('rank-open-Delta Build'));
    expect(await screen.findByTestId('factor-schedule')).toHaveTextContent('80');
    expect(screen.getByTestId('factor-cost_of_delay')).toHaveTextContent(/no data/i);
    expect(screen.getByTestId('score-flow')).toHaveTextContent(/3 of 4/);
    const before = Number(screen.getByTestId('score-total').getAttribute('data-total'));
    fireEvent.click(await screen.findByTestId('score-adjust'));
    fireEvent.change(await screen.findByTestId('score-points'), { target: { value: '11' } });
    expect(screen.getByTestId('score-dialog-submit')).toBeDisabled();
    fireEvent.change(screen.getByTestId('score-points'), { target: { value: '-4' } });
    fireEvent.change(screen.getByTestId('score-dialog-reason'), { target: { value: 'Late reports' } });
    fireEvent.click(screen.getByTestId('score-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('score-manual')).toBeInTheDocument());
    await waitFor(() => expect(Number(screen.getByTestId('score-total').getAttribute('data-total'))).toBe(before - 4));
  });

  it('the settings need weights that add up to 100 and a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });
    const w = await screen.findByTestId('cscore-w-quality');
    fireEvent.change(w, { target: { value: '30' } });
    expect(screen.getByTestId('cscore-save')).toBeDisabled();
    fireEvent.change(screen.getByTestId('cscore-w-schedule'), { target: { value: '20' } });
    expect(screen.getByTestId('cscore-save')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('cscore-save'));
    fireEvent.change(await screen.findByTestId('cscore-dialog-reason'), { target: { value: 'Rebalance' } });
    fireEvent.click(screen.getByTestId('cscore-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('cscore-dialog')).toBeNull());
  });

  it('the cap of the manual adjustment offers 5, 10, 20 and no limit', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });
    const sel = await screen.findByTestId('cscore-adjust_bound');
    expect(Array.from(sel.querySelectorAll('option')).map((o) => o.getAttribute('value'))).toEqual(['5', '10', '20', '100']);
    expect(sel.querySelectorAll('option')[3]).toHaveTextContent(/no limit/i);
  });
});
