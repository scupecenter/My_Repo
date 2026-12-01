import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { App } from '@/App';
import { renderApp, signIn } from '@/test/utils';

describe('Settings > Screens > Tables > Site task Gantt (0.15.1450)', () => {
  it('is off by default; the admin turns it on with a reason', async () => {
    await signIn('pm');
    renderApp(<App />, { route: '/admin/settings/screens/tables' });
    const sw = (await screen.findByTestId('sg-tasks')) as HTMLInputElement;
    expect(sw.checked).toBe(false);
    const u = userEvent.setup();
    await u.click(sw);
    await u.click(screen.getByTestId('sg-save'));
    await u.type(await screen.findByTestId('sg-dialog-reason'), 'pilot task gantt');
    await u.click(screen.getByTestId('sg-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('sg-save')).toBeDisabled());
    expect((screen.getByTestId('sg-tasks') as HTMLInputElement).checked).toBe(true);
  });

  it('is read only for a user who cannot edit display defaults', async () => {
    await signIn('reviewer');
    renderApp(<App />, { route: '/admin/settings/screens/tables' });
    expect(await screen.findByTestId('sg-read-only')).toBeInTheDocument();
  });
});
