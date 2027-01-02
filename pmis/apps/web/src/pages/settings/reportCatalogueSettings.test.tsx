import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Board-pack (11619) and customized-reports/Ask (11720) settings live in full on the
 *  Report catalogue screen: off-by-default board pack, every custom/Ask switch and limit,
 *  citation locked on, each save with a reason and If-Match, audited server-side. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/report-catalogue' });

describe('Report board-pack and custom/Ask settings', () => {
  it('board pack is off by default and saves with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const box = await screen.findByTestId('report-board-pack-enabled');
    expect(box).not.toBeChecked();
    expect(screen.getByTestId('report-board-pack-save')).toBeDisabled();
    await u.click(box);
    await u.click(screen.getByTestId('report-board-pack-save'));
    await u.type(await screen.findByTestId('report-board-pack-dialog-reason'), 'Turn the board pack on');
    await u.click(screen.getByTestId('report-board-pack-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('report-board-pack-enabled')).toBeChecked());
  }, 30_000);

  it('custom/Ask settings show every switch, citation locked, and save with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    expect(await screen.findByTestId('report-custom-ask_visible')).toBeChecked();
    expect(screen.getByTestId('report-custom-citation_required')).toBeChecked();
    expect(screen.getByTestId('report-custom-citation_required')).toBeDisabled();
    expect(screen.getByTestId('report-custom-data_change_enabled')).not.toBeChecked();
    await u.click(screen.getByTestId('report-custom-ask_contextual'));
    await u.click(screen.getByTestId('report-custom-save'));
    await u.type(await screen.findByTestId('report-custom-dialog-reason'), 'Hide the contextual Ask action');
    await u.click(screen.getByTestId('report-custom-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('report-custom-ask_contextual')).not.toBeChecked());
  }, 30_000);
});
