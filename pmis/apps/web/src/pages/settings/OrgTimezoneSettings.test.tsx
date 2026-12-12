import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { api, ApiError } from '@/api/client';
import { fmtDateTime } from '@/lib/time';
import { getOrgZone, setOrgZone } from '@/lib/orgZone';
import { tripoliToday } from '@/lib/today';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

/** Settings review item 1 (contract 0.15.2773): the organisation time zone. The default is the former hard-coded zone. */
const T = 30_000;
const errCode = async (p: Promise<unknown>) => p.then(() => null, (e: ApiError) => `${e.status}:${e.code}`);
const open = () => renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/screens/regional' });

describe('Organisation time zone (Settings > Screens > Regional)', () => {
  afterEach(() => setOrgZone(null));

  it('the date helpers follow the zone and fall back to Africa/Tripoli', () => {
    expect(getOrgZone()).toBe('Africa/Tripoli');
    const at = '2026-12-02T22:30:00Z';
    expect(fmtDateTime(at, 'en')).toContain('00:30');
    setOrgZone('America/New_York');
    expect(fmtDateTime(at, 'en')).toContain('17:30');
    expect(tripoliToday(new Date('2026-12-02T03:00:00Z'))).toBe('2026-12-01');
    setOrgZone('Not/AZone');
    expect(getOrgZone()).toBe('Africa/Tripoli');
  });

  it('starts at Africa/Tripoli and saves a change with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    open();
    const z = await screen.findByTestId('org-tz-zone');
    expect(z).toHaveValue('Africa/Tripoli');
    expect(screen.getByTestId('org-tz-save')).toBeDisabled();
    await u.selectOptions(z, 'Europe/London');
    await u.click(screen.getByTestId('org-tz-save'));
    await u.type(await screen.findByTestId('org-tz-dialog-reason'), 'The head office moved');
    await u.click(screen.getByTestId('org-tz-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('org-tz-zone')).toHaveValue('Europe/London'));
    expect(await api.get<{ version: number; timezone: string }>('/settings/org-timezone')).toMatchObject({ version: 1, timezone: 'Europe/London' });
  }, T);

  it('the server refuses an unknown zone, a missing reason and a stale version', async () => {
    await signIn('pm');
    const cur = await api.get<{ version: number }>('/settings/org-timezone');
    const put = (b: Record<string, unknown>, version = cur.version) => api.put('/settings/org-timezone', { version, body: { reason: 'Rules test', timezone: 'Africa/Tripoli', ...b } });
    expect(await errCode(put({ timezone: 'Mars/Base' }))).toBe('422:validation_failed');
    expect(await errCode(put({ reason: '' }))).toBe('422:validation_failed');
    expect(await errCode(put({}, cur.version + 5))).toBe('412:precondition_failed');
  }, T);
});
