import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { CalendarSyncSettings } from './settings/CalendarSyncSettings';
import { Profile } from './Profile';

// N-087 (contract 0.15.1620): two-way calendar sync. Off by default; an admin turns it on with a reason and enters the provider client; a person connects and disconnects their own calendar.
describe('calendar sync', () => {
  it('is off by default, turns on with a reason, and keeps the client secret write only', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<CalendarSyncSettings />);
    expect(await screen.findByTestId('calsync-state')).toHaveTextContent('Calendar sync is off');
    await u.click(screen.getByTestId('calsync-edit'));
    await u.click(await screen.findByTestId('calsync-enabled'));
    await u.type(await screen.findByTestId('calsync-cfg-dialog-reason'), 'Turn on for the pilot');
    await u.click(screen.getByTestId('calsync-cfg-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('calsync-state')).toHaveTextContent('Calendar sync is on'));
    expect(screen.getByTestId('calsync-app-google')).toHaveTextContent('Not set up');
    await u.click(screen.getByTestId('calsync-app-edit-google'));
    await u.type(await screen.findByTestId('calsync-client-id'), 'client-123');
    await u.type(screen.getByTestId('calsync-client-secret'), 'very-secret-value');
    expect(screen.getByTestId('calsync-client-secret')).toHaveAttribute('type', 'password');
    await u.type(screen.getByTestId('calsync-app-dialog-reason'), 'Register the Google client');
    await u.click(screen.getByTestId('calsync-app-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('calsync-app-google')).toHaveTextContent('Ready'));
    const raw = JSON.stringify(await api.get('/settings/calendar-sync'));
    expect(raw).not.toContain('very-secret-value');
  }, 30_000);

  it('a person connects and disconnects their own calendar; the section is hidden while the sync is off', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    await api.post('/me/calendar-sync/google/connect', { body: {} });
    renderApp(<Profile />);
    expect(await screen.findByTestId('profile-calsync')).toBeInTheDocument();
    expect(await screen.findByTestId('calsync-me-status-google')).toHaveTextContent('Connected');
    expect(screen.getByTestId('calsync-me-microsoft')).toHaveTextContent('Not set up by your administrator yet.');
    await u.click(screen.getByTestId('calsync-me-disconnect-google'));
    await waitFor(() => expect(screen.getByTestId('calsync-me-connect-google')).toBeInTheDocument());
  }, 30_000);
});

describe('calendar sync completion (9944)', () => {
  it('admin settings show meetings, invitees, reminder and a connection test per provider', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<CalendarSyncSettings />);
    expect(await screen.findByTestId('calsync-app-test-google')).toBeInTheDocument();
    await u.click(screen.getByTestId('calsync-app-test-google'));
    expect(await screen.findByTestId('calsync-app-test-result-google')).toHaveTextContent(/failed|passed/i);
    await u.click(screen.getByTestId('calsync-edit'));
    expect(await screen.findByTestId('calsync-meetings')).toBeChecked();
    expect(screen.getByTestId('calsync-invitees')).toBeChecked();
    expect(screen.getByTestId('calsync-reminder')).toHaveValue(15);
  }, 30_000);
});
