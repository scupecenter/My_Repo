import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { CalendarSyncSettings } from './settings/CalendarSyncSettings';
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

  it('an admin turns it off and on with a reason, and the client secret is write only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<CalendarSyncSettings />);
    expect(await screen.findByTestId('calsync-state')).toHaveTextContent('Calendar sync is on');
    await u.click(screen.getByTestId('calsync-edit'));
    await u.click(await screen.findByTestId('calsync-enabled'));
    await u.type(await screen.findByTestId('calsync-cfg-dialog-reason'), 'Pause for the audit');
    await u.click(screen.getByTestId('calsync-cfg-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('calsync-state')).toHaveTextContent('Calendar sync is off'));
    await u.click(screen.getByTestId('calsync-edit'));
    await u.click(await screen.findByTestId('calsync-enabled'));
    await u.type(await screen.findByTestId('calsync-cfg-dialog-reason'), 'Back on after the audit');
    await u.click(screen.getByTestId('calsync-cfg-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('calsync-state')).toHaveTextContent('Calendar sync is on'));
    expect(screen.getByTestId('calsync-app-outlook')).toHaveTextContent('Not set up');
    await u.click(screen.getByTestId('calsync-app-edit-outlook'));
    await u.type(await screen.findByTestId('calsync-client-id'), 'client-456');
    await u.type(screen.getByTestId('calsync-client-secret'), 'very-secret-value');
    expect(screen.getByTestId('calsync-client-secret')).toHaveAttribute('type', 'password');
    await u.type(screen.getByTestId('calsync-app-dialog-reason'), 'Register the Outlook client');
    await u.click(screen.getByTestId('calsync-app-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('calsync-app-outlook')).toHaveTextContent('Ready'));
    expect(JSON.stringify(await api.get('/settings/calendar-sync'))).not.toContain('very-secret-value');
  }, 30_000);

  it('my own events show read only in the My Work calendar once I have a connection', async () => {
    await signIn('engineer');
    await api.post('/me/calendar-sync/auth/google', { body: {} });
    renderApp(<MyWorkCalendar late={[]} doNow={[]} onOpen={() => undefined} />);
    expect(await screen.findByText('Client visit')).toBeInTheDocument();
  }, 30_000);
});
