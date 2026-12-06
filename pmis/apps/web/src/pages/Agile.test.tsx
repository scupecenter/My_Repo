import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './settings/Settings';
import { Agile } from './Agile';

/** Sprints, agile reports and cumulative flow (FT-28/29/30, 4285): plan a sprint, start it, read the report and series, and the Settings switch. */
describe('Sprints', () => {
  it('plans a sprint, starts it and shows the report and the daily series', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<Agile />);
    await screen.findByTestId('agile-page');
    await u.type(await screen.findByTestId('agile-name'), 'Wave 1');
    await u.click(screen.getByTestId('agile-create'));
    const list = await screen.findByTestId('agile-sprint-list');
    await waitFor(() => expect(list).toHaveTextContent('Wave 1'));
    await u.click(await screen.findByTestId('agile-start-sprint'));
    await waitFor(() => expect(screen.queryByTestId('agile-start-sprint')).toBeNull());
    expect(await screen.findByTestId('agile-report')).toBeInTheDocument();
    expect(await screen.findByTestId('agile-series')).toBeInTheDocument();
    expect(screen.getByTestId('chart-burndown')).toBeInTheDocument();
    expect(screen.getByTestId('agile-complete-sprint')).toBeInTheDocument();
  });

  it('the settings section turns planning off with a reason', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const { unmount } = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/sprints' });
    await screen.findByTestId('page-agile-settings');
    expect(screen.getByTestId('agile-settings-save')).toBeDisabled();
    await u.click(screen.getByTestId('agile-enabled'));
    await u.click(screen.getByTestId('agile-settings-save'));
    await u.type(await screen.findByTestId('agile-settings-dialog-reason'), 'Sprints paused for the audit');
    await u.click(screen.getByTestId('agile-settings-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ enabled: boolean }>('/settings/agile')).enabled).toBe(false));
    unmount();
    renderApp(<Agile />);
    expect(await screen.findByTestId('agile-off')).toBeInTheDocument();
    expect(screen.queryByTestId('agile-plan')).toBeNull();
  });
});
