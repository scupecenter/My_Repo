import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** SET-PROP-1 (contract 0.15.4873): the organisation time zone. The default is the zone used before. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/data/time-zone' });

describe('Time zone (Settings > Data)', () => {
  it('starts at Africa/Tripoli, shows the time in the zone, and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const input = await screen.findByTestId('tz-input');
    expect(input).toHaveValue('Africa/Tripoli');
    expect(screen.getByTestId('tz-now')).toBeInTheDocument();
    expect(screen.getByTestId('tz-save')).toBeDisabled();
    await u.clear(input);
    await u.type(input, 'Not/AZone');
    expect(await screen.findByTestId('tz-unknown')).toBeInTheDocument();
    expect(screen.getByTestId('tz-save')).toBeDisabled();
    await u.clear(input);
    await u.type(input, 'Europe/Paris');
    await u.click(screen.getByTestId('tz-save'));
    await u.type(await screen.findByTestId('tz-dialog-reason'), 'The company moved its head office');
    await u.click(screen.getByTestId('tz-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('tz-input')).toHaveValue('Europe/Paris'));
    expect(await api.get<{ version: number; time_zone: string; default: string }>('/settings/time-zone')).toMatchObject({ version: 1, time_zone: 'Europe/Paris', default: 'Africa/Tripoli' });
  }, T);

  it('refuses a missing reason and an unknown zone at the API', async () => {
    await signIn('pm');
    const { version } = await api.get<{ version: number }>('/settings/time-zone');
    expect(await errCode(api.put('/settings/time-zone', { version, body: { time_zone: 'Africa/Tripoli', reason: '' } }))).toMatch(/^422:/);
    expect(await errCode(api.put('/settings/time-zone', { version, body: { time_zone: 'Mars/Base', reason: 'Because' } }))).toMatch(/^422:/);
  }, T);
});
