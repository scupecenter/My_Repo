import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Q294 (migration 0880): block fully is the default; warn only is a choice with a reason. */
describe('company status policy settings', () => {
  it('shows block as the default and saves warn only with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/registers/contractors' });
    const mode = (await screen.findByTestId('csp-mode')) as HTMLSelectElement;
    expect(mode.value).toBe('block');
    expect(screen.getByTestId('csp-save')).toBeDisabled();
    fireEvent.change(mode, { target: { value: 'warn' } });
    expect(screen.getByTestId('csp-save')).not.toBeDisabled();
    fireEvent.click(screen.getByTestId('csp-save'));
    fireEvent.change(await screen.findByTestId('csp-dialog-reason'), { target: { value: 'Allow with warning' } });
    fireEvent.click(screen.getByTestId('csp-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('csp-dialog')).toBeNull());
    await waitFor(() => expect((screen.getByTestId('csp-mode') as HTMLSelectElement).value).toBe('warn'));
  });
});
