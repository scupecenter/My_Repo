import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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

/**
 * M11 (folded into M3, migration 2120) widened by 2121: the Meetings section of the Site page lists every meeting of the
 * site for any site viewer. The caller's own meetings deep-link to Connect; any other meeting of the site opens its minutes
 * inline through the audited site-level read.
 */
describe('Site Meetings tab (M11 + 2121)', () => {
  it('hides the tab while meetings are off', async () => {
    await signIn('pm');
    renderApp(<SiteAt />, { route: `/sites/${siteIdOf(2)}` });
    await screen.findByTestId('site-section-tasks');
    expect(screen.queryByTestId('site-section-meetings')).toBeNull();
  });

  it('lists the meetings of the site only, with a minutes chip and a deep link to the detail for the caller\'s own', async () => {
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

  it('a meeting of the site the caller does not attend opens its minutes inline (2121, the audited site-level read)', async () => {
    await signIn('pm');
    await meetingsOn();
    await signIn('engineer');
    const siteId = siteIdOf(2);
    const mk = await api.post<{ id: string }>('/meetings', { body: { title: 'Concrete pour review', site_id: siteId, starts_at: '2027-01-07T10:00:00Z', ends_at: '2027-01-07T11:00:00Z', participants: [{ user_id: uid('1102') }] } });
    await api.put(`/meetings/${mk.id}/minutes`, { version: 1, body: { minutes: 'Pour moved to the morning shift.' } });
    await signIn('pm');
    renderApp(<SiteAt />, { route: `/sites/${siteId}?tab=meetings` });
    await screen.findByTestId('site-section-meetings');
    const u = userEvent.setup();
    // pm does not attend it: no deep link, an expand button instead
    const open = await screen.findByTestId(`site-meeting-open-${mk.id}`);
    expect(screen.queryByTestId(`site-meeting-view-${mk.id}`)).toBeNull();
    await u.click(open);
    const view = await screen.findByTestId(`site-meeting-view-${mk.id}`);
    expect(view).toHaveTextContent('Pour moved to the morning shift.');
    expect(view).toHaveTextContent('Read at site level; every read is recorded.');
    await u.click(open);
    expect(screen.queryByTestId(`site-meeting-view-${mk.id}`)).toBeNull();
  });
});
