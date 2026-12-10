import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { SITE_SCOPE_SEED } from '@/api/siteScope';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

describe('Site scope setting', () => {
  it('defaults the two Site Engineer roles to assigned sites and every other role to all sites', () => {
    expect(SITE_SCOPE_SEED.role_modes).toEqual({ SITE_ENG_CW: 'assigned', SITE_ENG_TE: 'assigned' });
  });
  it('lists the roles with a mode each, lets one be changed, and enables Save', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/site-scope' });
    const sel = (await screen.findAllByTestId(/^sscope-mode-/, {}, { timeout: 10_000 }))[0]!;
    expect(sel).toHaveValue('all');
    expect(screen.getByTestId('sscope-save')).toBeDisabled();
    fireEvent.change(sel, { target: { value: 'assigned' } });
    expect(screen.getByTestId('sscope-save')).not.toBeDisabled();
  });
});
