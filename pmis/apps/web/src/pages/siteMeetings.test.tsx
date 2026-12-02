import { screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { uid } from '@/mocks/ids';
import { siteIdOf } from '@/mocks/sites';
import { renderApp, signIn } from '@/test/utils';
import { Site } from './Site';

const SiteAt = () => <Routes><Route path="/sites/:siteId" element={<Site />} /></Routes>;

// the same mock door the Connect meetings tests use: the settings write asks for a recent step-up
const meetingsOn = async () => {
  await api.post('/__mock/step-up');
  const put = await fetch(`${API_BASE}/settings/meetings-features`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns meetings on', value: { enabled: true } }),
  });
  expect(put.status).toBe(200);
};

/** M11 (folded into M3, migration 2120): the Meetings section of the Site page lists the caller's meetings of that site, with minutes, deep-linked to Connect. */
describe('Site Meetings tab (M11)', () => {
  it('hides the tab while meetings are off', async () => {
    await signIn('pm');
    renderApp(<SiteAt />, { route: `/sites/${siteIdOf(2)}` });
    await screen.findByTestId('site-section-tasks');
    expect(screen.queryByTestId('site-section-meetings')).toBeNull();
  });

  it('lists the meetings of the site only, with a minutes chip and a deep link to the detail', async () => {
    await signIn('pm');
    await meetingsOn();
    const siteId = siteIdOf(2);
    const mk = await api.post<{ id: string }>('/meetings', { body: { title: 'Weekly delivery sync', site_id: siteId, starts_at: '2027-01-05T10:00:00Z', ends_at: '2027-01-05T11:00:00Z', participants: [{ user_id: uid('1102') }] } });
    await api.put(`/meetings/${mk.id}/minutes`, { version: 1, body: { minutes: 'Agreed the rollout order.' } });
    await api.post('/meetings', { body: { title: 'Other site sync', site_id: siteIdOf(3), starts_at: '2027-01-06T10:00:00Z', ends_at: '2027-01-06T11:00:00Z', participants: [{ user_id: uid('1102') }] } });
    renderApp(<SiteAt />, { route: `/sites/${siteId}?tab=meetings` });
    expect(await screen.findByTestId('site-section-meetings')).toHaveAttribute('aria-selected', 'true');
    const row = await screen.findByTestId(`site-meeting-${mk.id}`);
    expect(row).toHaveTextContent('Weekly delivery sync');
    expect(row).toHaveAttribute('href', `/connect/meetings/${mk.id}`);
    await screen.findByTestId(`site-meeting-minutes-${mk.id}`);
    expect(screen.queryByText('Other site sync')).toBeNull();
  });
});
