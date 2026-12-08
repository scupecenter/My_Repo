import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { API_BASE, api } from '@/api/client';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { RegisterPage } from './Register';

/** UX-5: a NEW register record opens one section at a time when the setting is on; Save stays in the footer and a refused field jumps to its step. */
const Routed = () => <Routes><Route path="/registers/:key" element={<RegisterPage />} /></Routes>;

describe('UX-5 stepper on a new register record', () => {
  beforeEach(() => localStorage.clear());
  it('off by default: no steps', { timeout: 30_000 }, async () => {
    await signIn('pm');
    renderApp(<Routed />, { route: '/registers/car_dispatcher', locale: 'en' });
    await userEvent.setup().click(await screen.findByTestId('register-new'));
    await screen.findByTestId('reg-record-type');
    expect(screen.queryByTestId('reg-stepper')).toBeNull();
  });
  it('on: the type first, then one section at a time, and Save sends the same record', { timeout: 30_000 }, async () => {
    await signIn('pm');
    await api.put<UiFeaturesSetting>('/settings/ui-features', { version: 0, body: { sections: { stepper: { enabled: true, save_draft: true } }, reason: 'Stepper' } });
    let sent: Record<string, unknown> | null = null;
    server.use(http.post(`${API_BASE}/registers/car_dispatcher/records`, async ({ request }) => { sent = (await request.clone().json()) as Record<string, unknown>; }));
    renderApp(<Routed />, { route: '/registers/car_dispatcher', locale: 'en' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('register-new'));
    const select = await screen.findByTestId('reg-record-type');
    expect(await screen.findByTestId('reg-stepper')).toBeInTheDocument();
    await u.selectOptions(select, 'vehicle');
    await u.click(screen.getByTestId('reg-stepper-next'));
    expect(screen.queryByTestId('reg-record-type')).toBeNull();
    await u.type(await screen.findByTestId('reg-field-plate_no'), 'TST-1');
    await u.click(screen.getByTestId('reg-save'));
    await waitFor(() => expect(sent).not.toBeNull());
    expect(sent!.record_type).toBe('vehicle');
    expect(sent!.data).toEqual({ plate_no: 'TST-1' });
  });
});
