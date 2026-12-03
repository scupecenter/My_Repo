import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { screenSettingsPath } from '@/lib/screenSettings';
import { RegisterPage } from './Register';

/** Site Requests (the renamed Permits & HSE register, migrations 0825/0826): the request kind dropdown and the gear to the Lists section. EN and AR. */
const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;

describe('Site Requests register', () => {
  it('offers the request kind in the new-record drawer and the gear points at Settings > Registers > Lists', { timeout: 30_000 }, async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/permits_hse' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    const kind = await screen.findByTestId('reg-field-request_kind');
    expect(within(kind).getAllByRole('option').map((o) => o.textContent)).toEqual(expect.arrayContaining(['Access permit', 'Assignment letter', 'Exploratory visit']));
    expect(screenSettingsPath('register_permits_hse')).toBe('/admin/settings/registers/lists');
  });

  it('shows the Arabic kind names', { timeout: 30_000 }, async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/permits_hse', locale: 'ar' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    const kind = await screen.findByTestId('reg-field-request_kind');
    expect(within(kind).getAllByRole('option').map((o) => o.textContent)).toEqual(expect.arrayContaining(['تصريح دخول', 'خطاب تكليف', 'زيارة استكشافية']));
  });
});
