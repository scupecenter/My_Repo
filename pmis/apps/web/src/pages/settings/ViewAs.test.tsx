import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { App } from '@/App';
import { viewAsBox } from '@/mocks/viewAs';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Security > View as (N-092, view-as part, 0905 / 0.15.905): a System Admin views the workspace as another user
 * sees it, read-only; the banner on every screen says who, and the end restores the admin's own workspace. */
describe('View as', () => {
  afterEach(() => { viewAsBox.current = null; });

  it('a System Admin starts a view-as for a picked user; the session and the banner show it; ending restores', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<App />, { route: '/admin/settings/security/viewas' });
    await screen.findByTestId('page-view-as');
    expect(screen.getByTestId('viewas-start')).toBeDisabled();
    await u.type(screen.getByTestId('viewas-search'), '1204');
    await u.click(await screen.findByTestId('viewas-pick-00000000-0000-4000-8000-000000001204'));
    expect(screen.getByTestId('viewas-picked')).toHaveTextContent('Demo User 06');
    await u.click(screen.getByTestId('viewas-start'));
    const dialog = await screen.findByTestId('viewas-start-dialog');
    expect(dialog.textContent).toContain('Demo User 06');
    await u.type(screen.getByTestId('viewas-start-dialog-reason'), 'Checking that access');
    await u.click(screen.getByTestId('viewas-start-dialog-submit'));
    await screen.findByTestId('toast');
    const s = await api.get<{ view_as: { user: { display_name: string } } | null }>('/auth/session');
    expect(s.view_as?.user.display_name).toBe('Demo User 06');
    expect(await screen.findByTestId('viewas-banner')).toHaveTextContent('Demo User 06');
    await u.click(screen.getByTestId('viewas-banner-end'));
    await screen.findByTestId('toast');
    const s2 = await api.get<{ view_as: unknown }>('/auth/session');
    expect(s2.view_as).toBeNull();
  });

  it('a second view-as while one is in force is refused (409)', async () => {
    viewAsBox.current = { user: { id: '00000000-0000-4000-8000-000000001204', display_name: 'Demo User 06', employee_id: '1204' }, started_at: new Date().toISOString() };
    await signIn('pm');
    await api.post('/__mock/step-up');
    await expect(api.post('/settings/view-as/start', { body: { user_id: '00000000-0000-4000-8000-000000001102', reason: 'Another one' } })).rejects.toMatchObject({ status: 409 });
  });

  it('is listed under the Security tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security' });
    expect(await screen.findByTestId('settings-section-security-viewas')).toBeInTheDocument();
  });
});
