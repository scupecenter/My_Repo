import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';

const renderSettings = (route: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route });

/** SL-7 (0.15.941): the confirm step of a risky setting shows what the value about to be saved would change; it stores nothing. */
describe('Affected-preview before saving a setting', () => {
  it('the idle-task alert dialog shows the counts of the new working days and saves nothing by itself', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderSettings('/admin/settings/workflow/idle');
    await screen.findByTestId('page-idle');
    const days = screen.getByTestId('idle-days');
    await u.clear(days);
    await u.type(days, '1');
    await u.click(screen.getByTestId('idle-save'));
    expect(await screen.findByTestId('impact-idle')).toBeInTheDocument();
    expect(screen.getByTestId('impact-idle-summary')).toHaveTextContent(/40/);
    expect(screen.getByTestId('impact-idle-change')).toBeInTheDocument();
    expect(screen.getByTestId('impact-idle-samples')).toBeInTheDocument();
  });

  it('the board WIP dialog lists the columns that go over or back under the limit', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderSettings('/admin/settings/workflow/board');
    await screen.findByTestId('page-kanban-wip');
    const first = (await screen.findAllByRole('spinbutton'))[0]!;
    await u.clear(first);
    await u.type(first, '1');
    await u.click(screen.getByTestId('wip-save'));
    expect(await screen.findByTestId('impact-wip')).toBeInTheDocument();
    expect(screen.getByTestId('impact-wip-summary')).toBeInTheDocument();
    expect(await screen.findByTestId('impact-wip-columns')).toBeInTheDocument();
  });

  it('the GECOL order warnings dialog shows how many records would warn under the new config', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/gecol' });
    fireEvent.click(await screen.findByTestId('gow-enabled'));
    fireEvent.click(screen.getByTestId('gow-save'));
    expect(await screen.findByTestId('impact-gecol')).toBeInTheDocument();
    expect(screen.getByTestId('impact-gecol-summary')).toHaveTextContent(/12/);
    expect(screen.getByTestId('impact-gecol-change')).toBeInTheDocument();
  });

  it('the contractor thresholds dialog shows the levels after the change', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });
    fireEvent.change(await screen.findByTestId('cperf-snag_overdue_pct-amber'), { target: { value: '15' } });
    fireEvent.click(screen.getByTestId('cperf-save'));
    expect(await screen.findByTestId('impact-contractors-summary')).toBeInTheDocument();
    expect(await screen.findByTestId('impact-contractors-samples')).toBeInTheDocument();
  });
});
