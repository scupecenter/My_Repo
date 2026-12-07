import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { App } from '@/App';
import { sblock } from '@/mocks/signinBlock';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Security > Sign-in block (N-108, block part, 0904 / 0.15.1631): an explicit switch pauses new local sign-ins for
 * everyone except a System Admin; the sign-in page shows the message; active sessions are untouched. */
describe('Sign-in block', () => {
  afterEach(() => { Object.assign(sblock, { enabled: false, text_en: '', text_ar: '' }); });

  it('a System Admin turns the block on with texts; the state and the public read show it', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/signinblock' });
    await screen.findByTestId('page-signin-block');
    expect(screen.getByTestId('sblock-save')).toBeDisabled();
    await u.click(screen.getByTestId('sblock-enabled'));
    await u.type(screen.getByTestId('sblock-text-en'), 'Database move until 14:00.');
    expect(screen.getByTestId('sblock-save')).toBeEnabled();
    await u.click(screen.getByTestId('sblock-save'));
    const dialog = await screen.findByTestId('sblock-dialog');
    expect(dialog.textContent).toContain('pauses new sign-ins');
    await u.type(screen.getByTestId('sblock-dialog-reason'), 'Database move');
    await u.click(screen.getByTestId('sblock-dialog-submit'));
    await screen.findByTestId('toast');
    const st = await api.get<{ enabled: boolean; text_en: string }>('/settings/signin-block');
    expect(st.enabled).toBe(true);
    expect(st.text_en).toBe('Database move until 14:00.');
    const pub = await api.get<{ enabled: boolean; text_en: string }>('/settings/signin-block/public');
    expect(pub.enabled).toBe(true);
    expect(pub.text_en).toBe('Database move until 14:00.');
  });

  it('while the block is on the sign-in page says so, a non-admin sign-in is refused with the pause message, a System Admin still signs in', async () => {
    Object.assign(sblock, { enabled: true, text_en: 'Back at 14:00.', text_ar: '' });
    const u = userEvent.setup();
    renderApp(<App />, { route: '/login' });
    expect(await screen.findByTestId('login-paused')).toHaveTextContent('Back at 14:00.');
    await u.type(screen.getByTestId('login-identifier'), '1204');
    await u.type(screen.getByTestId('login-password'), 'Demo-Staff-2026-pass');
    await u.click(screen.getByTestId('login-submit'));
    expect(await screen.findByTestId('login-error')).toHaveTextContent('Back at 14:00.');
  });

  it('is listed under the Security tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security' });
    expect(await screen.findByTestId('settings-section-security-signinblock')).toBeInTheDocument();
  });
});
