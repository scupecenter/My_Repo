import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Settings > Screens > Tables > Register grid menus (0.15.1650)', () => {
  it('is on by default; the admin turns the sort off with a reason', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/tables' });
    const sw = (await screen.findByTestId('gm-sort')) as HTMLInputElement;
    expect(sw.checked).toBe(true);
    const u = userEvent.setup();
    await u.click(sw);
    await u.click(screen.getByTestId('gm-save'));
    await u.type(await screen.findByTestId('gm-dialog-reason'), 'pilot without sort');
    await u.click(screen.getByTestId('gm-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('gm-save')).toBeDisabled());
    expect((screen.getByTestId('gm-sort') as HTMLInputElement).checked).toBe(false);
  });

  it('the checklist and totals switches are live with their batches', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/tables' });
    for (const id of ['gm-filter', 'gm-totals']) {
      const x = (await screen.findByTestId(id)) as HTMLInputElement;
      expect(x.disabled).toBe(false);
      expect(x.checked).toBe(true);
    }
  });

  it('is read only for a user who cannot edit display defaults', async () => {
    await signIn('reviewer');
    renderApp(<App />, { route: '/admin/settings/screens/tables' });
    expect(await screen.findByTestId('gm-read-only')).toBeInTheDocument();
  });
});
