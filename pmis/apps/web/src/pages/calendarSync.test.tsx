import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { MyWorkCalendar } from '@/components/MyWorkCalendar';
import { Profile } from './Profile';

// FT-17 (contract 0.15.4252): two-way calendar sync. A person connects, syncs and disconnects their own calendar; a provider the server has no client for says so.
describe('calendar sync', () => {
  it('a person syncs now and disconnects; a provider with no client on the server shows not set up', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    renderApp(<Profile />);
    expect(await screen.findByTestId('profile-calsync')).toBeInTheDocument();
    expect(await screen.findByTestId('calsync-me-connect-google')).toBeInTheDocument();
    await api.post('/me/calendar-sync/auth/google', { body: {} });
    renderApp(<Profile />);
    const status = await screen.findAllByTestId('calsync-me-status-google');
    expect(status[0]).toHaveTextContent('Connected');
    await u.click(screen.getAllByTestId('calsync-me-sync-google')[0]!);
    expect(await screen.findByTestId('calsync-me-note')).toHaveTextContent('Synced');
    expect((await screen.findAllByTestId('calsync-me-unready-outlook'))[0]).toHaveTextContent('Not set up by your administrator yet.');
    await u.click(screen.getAllByTestId('calsync-me-disconnect-google')[0]!);
    await waitFor(() => expect(screen.getAllByTestId('calsync-me-connect-google').length).toBeGreaterThan(0));
  }, 30_000);

  it('my own events show read only in the My Work calendar once I have a connection', async () => {
    await signIn('engineer');
    await api.post('/me/calendar-sync/auth/google', { body: {} });
    renderApp(<MyWorkCalendar late={[]} doNow={[]} onOpen={() => undefined} />);
    expect(await screen.findByText('Client visit')).toBeInTheDocument();
  }, 30_000);
});
