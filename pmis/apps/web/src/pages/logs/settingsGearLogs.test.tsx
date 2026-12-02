import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { screenSettingsPath, type ScreenKey } from '@/lib/screenSettings';
import { SystemLog } from '@/pages/logs/SystemLog';
import { renderApp, signIn } from '@/test/utils';

const NEW_SCREENS: ScreenKey[] = ['system_log', 'field_changes', 'job_runs', 'mail_delivery', 'integrity_runs'];

describe('settings gear: log pages', () => {
  beforeEach(() => localStorage.clear());

  it.each(NEW_SCREENS)('%s points at the security retention section', (k) => {
    expect(screenSettingsPath(k)).toBe('/admin/settings/security/retention');
  });

  it('SystemLog shows the gear, tagged with its screen and linked to retention settings', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/logs/system" element={<SystemLog />} /></Routes>, { route: '/logs/system' });
    const gear = await screen.findByTestId('screen-settings-link');
    expect(gear.getAttribute('data-screen')).toBe('system_log');
    expect(gear.getAttribute('href')).toBe('/admin/settings/security/retention');
  });
});
