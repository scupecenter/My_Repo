import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { mfaGlobal } from '@/mocks/handlers.settings';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings > Security > MFA (audit gap P10, Q621; 9633 / 0.15.9633): the global MFA switch. Off by default; an
 * administrator turns it on with a reason and a step-up; the change is audited and the trail travels with the state. */
describe('MFA global enforcement', () => {
  afterEach(() => { Object.assign(mfaGlobal, { enabled: false, is_set: false, exemptions_in_force: 0, version: 1, updated_at: null, updated_by: null, audit_trail: [] }); });

  it('a System Admin turns MFA on with a reason; the state shows it and the trail lists the change', async () => {
    Object.assign(mfaGlobal, { exemptions_in_force: 2 });
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/mfa' });
    await screen.findByTestId('page-mfa-global');
    expect(screen.getByTestId('mfaglobal-exemptions')).toHaveTextContent('2');
    expect(screen.getByTestId('mfaglobal-save')).toBeDisabled();
    await u.click(screen.getByTestId('mfaglobal-enabled'));
    expect(screen.getByTestId('mfaglobal-save')).toBeEnabled();
    await u.click(screen.getByTestId('mfaglobal-save'));
    const dialog = await screen.findByTestId('mfaglobal-dialog');
    expect(dialog.textContent).toContain('requires MFA of everyone');
    await u.type(screen.getByTestId('mfaglobal-dialog-reason'), 'IT enables MFA');
    await u.click(screen.getByTestId('mfaglobal-dialog-submit'));
    await screen.findByTestId('toast');
    const st = await api.get<{ enabled: boolean; is_set: boolean }>('/settings/security-mfa');
    expect(st.enabled).toBe(true);
    expect(st.is_set).toBe(true);
    expect(await screen.findByTestId('mfaglobal-trail')).toBeInTheDocument();
  });

  it('deleting the setting from the screen returns the safe default and audits it', async () => {
    Object.assign(mfaGlobal, { enabled: true, is_set: true, version: 2, updated_at: new Date().toISOString(), updated_by: { id: 'u1', display_name: 'Admin', employee_id: '1' } });
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security/mfa' });
    await screen.findByTestId('page-mfa-global');
    expect(screen.getByTestId('mfaglobal-delete')).toBeEnabled();
    await u.click(screen.getByTestId('mfaglobal-delete'));
    expect((await screen.findByTestId('mfaglobal-delete-dialog')).textContent).toContain('safe default');
    await u.type(screen.getByTestId('mfaglobal-delete-dialog-reason'), 'Back to the default');
    await u.click(screen.getByTestId('mfaglobal-delete-dialog-submit'));
    await screen.findByTestId('toast');
    const st = await api.get<{ enabled: boolean; is_set: boolean; version: number; audit_trail: { reason: string | null }[] }>('/settings/security-mfa');
    expect(st.enabled).toBe(false);
    expect(st.is_set).toBe(false);
    expect(st.version).toBe(0);
    expect(st.audit_trail[0]?.reason).toBe('Back to the default');
  });

  it('is listed under the Security tab for a System Admin', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/security' });
    expect(await screen.findByTestId('settings-section-security-mfa')).toBeInTheDocument();
  });
});
