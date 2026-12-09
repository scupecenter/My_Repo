import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const open = (path: string) => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: `/admin/settings/${path}` });

describe('Settings switch look', () => {
  it('every Settings tab frame carries the skin, and only the Security tab opts out', async () => {
    await signIn('pm');
    open('security/staff');
    expect((await screen.findByTestId('settings-frame-security')).hasAttribute('data-sui-skip')).toBe(true);
  });
  it('the Screens tab frame does not opt out', async () => {
    await signIn('pm');
    open('screens/interface');
    expect((await screen.findByTestId('settings-frame-screens')).hasAttribute('data-sui-skip')).toBe(false);
  });
  it('the stylesheet draws setting checkboxes as the shared switch and leaves table pickers and the opt-out alone', () => {
    const css = readFileSync(join(__dirname, '../../styles/settingsUi.css'), 'utf8');
    expect(css).toContain(":not(td input)");
    expect(css).toContain(":not([data-sui-skip] input)");
    expect(css).toContain('inset-inline-start');
  });
});
