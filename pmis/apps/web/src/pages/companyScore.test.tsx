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

/** K8 (migration 1180) and K7 (migration 1181): custom factors from a closed list of measures; frozen months with a trend. */
describe('company score, custom factors and history', () => {
  it('adds a custom factor from the measure list, over 50 weight is refused, and it shows in the score', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });
    const addFactor = async (code: string, weight: string) => {
      fireEvent.click(await screen.findByTestId('cfactor-add'));
      fireEvent.change(await screen.findByTestId('cfactor-code'), { target: { value: code } });
      fireEvent.change(screen.getByTestId('cfactor-en'), { target: { value: 'Open orders' } });
      fireEvent.change(screen.getByTestId('cfactor-ar'), { target: { value: 'الطلبات المفتوحة' } });
      fireEvent.change(screen.getByTestId('cfactor-measure'), { target: { value: 'orders_open_pct' } });
      fireEvent.change(screen.getByTestId('cfactor-good'), { target: { value: '0' } });
      fireEvent.change(screen.getByTestId('cfactor-bad'), { target: { value: '0' } });
      expect(screen.getByTestId('cfactor-form-submit')).toBeDisabled(); // good and bad must differ
      fireEvent.change(screen.getByTestId('cfactor-bad'), { target: { value: '100' } });
      fireEvent.change(screen.getByTestId('cfactor-weight'), { target: { value: weight } });
      fireEvent.click(screen.getByTestId('cfactor-form-submit'));
      expect(await screen.findByTestId(`cfactor-${code}`)).toBeInTheDocument();
    };
    await addFactor('open_orders', '50');
    await waitFor(() => expect(screen.getByTestId('cfactor-save')).not.toBeDisabled());
    await addFactor('late_orders', '5');
    expect(screen.getByTestId('cfactor-save')).toBeDisabled(); // 55 is over 50
    fireEvent.click(screen.getByTestId('cfactor-toggle-late_orders'));
    await waitFor(() => expect(screen.getByTestId('cfactor-save')).not.toBeDisabled());
    fireEvent.click(screen.getByTestId('cfactor-save'));
    fireEvent.change(await screen.findByTestId('cfactor-dialog-reason'), { target: { value: 'Add open orders' } });
    fireEvent.click(screen.getByTestId('cfactor-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('cfactor-dialog')).toBeNull());
  });

  it('shows the frozen months of a company with the trend, and the frozen ranking of a month', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/reports/contractors" element={<ContractorsReports />} /></Routes>, { route: '/reports/contractors' });
    fireEvent.click(await screen.findByTestId('rank-open-Delta Build'));
    expect(await screen.findByTestId('trend-2026-10')).toHaveTextContent('70');
    fireEvent.change(await screen.findByTestId('score-month-input'), { target: { value: '2026-10' } });
    expect(await screen.findByTestId('score-month-list')).toHaveTextContent('Delta Build');
    fireEvent.change(screen.getByTestId('score-month-input'), { target: { value: '2026-09' } });
    expect(await screen.findByTestId('score-month-empty')).toBeInTheDocument();
  });
});
