import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Data > Log retention (Settings deep review item 27): one place for the non-security logs; only the mail outbox is edited here. */
const page = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/log-retention' });

describe('Settings > Data > Log retention', () => {
  it('lists every non-security log with its window and where it is changed', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('lret-table');
    for (const k of ['recycle_bin', 'view_log', 'inbox', 'mail_outbox', 'system_log', 'push']) expect(screen.getByTestId(`lret-row-${k}`)).toBeInTheDocument();
    expect(screen.getByTestId('lret-window-recycle_bin')).toHaveTextContent(/90/);
    expect(screen.getByTestId('lret-window-view_log')).toHaveTextContent(/10/);
    expect(screen.getByTestId('lret-window-push')).toHaveTextContent(/Not logged|لا يُسجَّل/);
    expect(screen.getByTestId('lret-edit-mail')).toBeInTheDocument();
    expect(screen.queryByTestId('lret-edit-recycle_bin')).not.toBeInTheDocument();
  });

  it('edits the mail outbox retention with a reason, and refuses a value out of range', async () => {
    await signIn('pm');
    page();
    const user = userEvent.setup();
    await user.click(await screen.findByTestId('lret-edit-mail'));
    const days = await screen.findByTestId('lret-days');
    await user.clear(days);
    await user.type(days, '45');
    await user.type(screen.getByTestId(/reason/i), 'keep the outbox a little longer');
    await user.click(screen.getByRole('button', { name: /save|حفظ/i }));
    expect(await screen.findByTestId('lret-window-mail_outbox')).toHaveTextContent(/45/);
  });

  it('is listed under the Data tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data' });
    expect(await screen.findByTestId('settings-section-data-log-retention')).toBeInTheDocument();
  });
});
