import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** SL-2 (mail kinds in the shared bar): the refused save, the forbidden read and the bulk buttons. Stacked on mailRetentionBar.test.tsx. */
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/mail' });
const problem = (status: number, code: string) => HttpResponse.json({ type: 'about:blank', title: code, status, code }, { status });

describe('Mail kinds page states', () => {
  it('a refused save shows the error in the dialog and keeps the change unsaved', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    server.use(http.put(`${API_BASE}/settings/mail-notification-kinds`, () => problem(422, 'validation_failed')));
    open();
    const bar = await screen.findByTestId('settings-bar');
    await u.click(await screen.findByTestId('mail-kind-mention'));
    await u.click(within(bar).getByTestId('mail-kinds-save'));
    const dlg = await screen.findByTestId('mail-kinds-dialog');
    await u.type(within(dlg).getByRole('textbox'), 'Change the mail kinds');
    await u.click(screen.getByTestId('mail-kinds-dialog-submit'));
    expect(await screen.findByTestId('mail-kinds-dialog-error')).toBeInTheDocument();
    expect(screen.getByTestId('mail-kinds-version')).toHaveTextContent(/unsaved/i);
    expect(within(bar).getByTestId('mail-kinds-save')).toBeEnabled();
  });

  it('a reader without the right sees the forbidden notice and no list', async () => {
    await signIn('engineer');
    server.use(http.get(`${API_BASE}/settings/mail-notification-kinds`, () => problem(403, 'action_forbidden')));
    open();
    expect(await screen.findByTestId('mail-kinds-forbidden')).toBeInTheDocument();
    expect(screen.queryByTestId('mail-kinds-list')).toBeNull();
  });

  it('"none" clears every kind and makes Save available, "recommended" picks the recommended ones back', async () => {
    const u = userEvent.setup();
    await signIn('pm');
    open();
    const bar = await screen.findByTestId('settings-bar');
    const list = await screen.findByTestId('mail-kinds-list');
    await u.click(screen.getByTestId('mail-kinds-none'));
    await waitFor(() => expect(within(list).queryAllByRole('checkbox').every((c) => !(c as HTMLInputElement).checked)).toBe(true));
    await u.click(screen.getByTestId('mail-kinds-recommended'));
    await waitFor(() => expect(within(list).queryAllByRole('checkbox').some((c) => (c as HTMLInputElement).checked)).toBe(true));
    expect(within(bar).getByTestId('mail-kinds-save')).toBeInTheDocument();
  });
});
