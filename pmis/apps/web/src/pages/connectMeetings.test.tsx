import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { renderApp, signIn, pickSelect } from '@/test/utils';
import { Connect } from './Connect';
import { MeetingsSettings } from './settings/MeetingsSettings';

// M3 (0.15.2120): meetings in Connect. The mock module is OFF by default; a test turns it on through the real mock door.
const meetingsOn = async (over: Record<string, unknown> = {}) => {
  await api.post('/__mock/step-up'); // the settings door asks for a recent step-up
  const put = await fetch(`${API_BASE}/settings/meetings-features`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns meetings on', value: { enabled: true, ...over } }),
  });
  expect(put.status).toBe(200);
};
// 8072 base repair: the availability doors now sit behind the connect presence master (off by default); the test turns it on.
const presenceOn = async () => {
  await api.post('/__mock/step-up');
  const put = await fetch(`${API_BASE}/settings/connect-presence`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns presence on', value: { enabled: true } }),
  });
  expect(put.status).toBe(200);
};
const at = (route = '/connect/meetings') => renderApp(
  <Routes><Route path="/connect/chat" element={<Connect />} /><Route path="/connect/chat/:threadId" element={<Connect />} /><Route path="/connect/meetings" element={<Connect />} /><Route path="/connect/meetings/:meetingId" element={<Connect />} /></Routes>, { route });

const pick = async (u: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, id: string, emp: string) => {
  await u.type(within(dialog).getByTestId(`${id}-search`), 'Demo User');
  await u.click(await within(dialog).findByTestId(`${id}-opt-${emp}`));
};

/** Creates a meeting as the signed-in admin, inviting the reviewer (1102), and lands on its detail. */
const createMeeting = async (u: ReturnType<typeof userEvent.setup>) => {
  await u.click(await screen.findByTestId('meet-new-open'));
  const dialog = await screen.findByTestId('meet-new');
  await u.type(within(dialog).getByTestId('meet-new-title'), 'Weekly delivery sync');
  await u.type(within(dialog).getByTestId('meet-new-starts'), '2027-01-05T10:00');
  await u.type(within(dialog).getByTestId('meet-new-ends'), '2027-01-05T11:00');
  await pickSelect(u, within(dialog).getByTestId('meet-new-provider'), 'zoom');
  await u.type(within(dialog).getByTestId('meet-new-join'), 'https://zoom.example.test/j/123');
  await pick(u, dialog, 'meet-new-picker', '1102');
  await u.click(within(dialog).getByTestId('meet-new-submit'));
  await screen.findByTestId('meet-detail');
};

describe('connect meetings (M3)', () => {
  it('hides the meetings tab while the module is off', async () => {
    await signIn('pm');
    at('/connect/chat');
    await screen.findByTestId('connect-tab-chat');
    expect(screen.queryByTestId('connect-tab-meetings')).toBeNull();
  });

  it('creates a meeting with a join link and shows it in the upcoming list', async () => {
    await signIn('pm');
    await meetingsOn();
    const u = userEvent.setup();
    at();
    await createMeeting(u);
    expect(screen.getByTestId('meet-join')).toHaveAttribute('href', 'https://zoom.example.test/j/123');
    await u.click(screen.getByTestId('meet-back'));
    const list = await screen.findByTestId('page-meetings');
    expect(within(list).getByText('Weekly delivery sync')).toBeInTheDocument();
  });

  it('an invitee answers the invitation and the organizer sees the RSVP', async () => {
    await signIn('pm');
    await meetingsOn();
    const u = userEvent.setup();
    const asOrganizer = at();
    await createMeeting(u);
    asOrganizer.unmount();
    await signIn('reviewer');
    const asInvitee = at();
    await u.click(await screen.findByText('Weekly delivery sync'));
    await u.click(await screen.findByTestId('meet-rsvp-yes'));
    expect((await screen.findByTestId('meet-rsvp')).textContent).toContain('Yes');
    asInvitee.unmount();
    await signIn('pm');
    at();
    await u.click(await screen.findByText('Weekly delivery sync'));
    const parts = await screen.findByTestId('meet-participants');
    expect(parts.textContent).toContain('Demo User 02');
    expect(within(parts).getAllByText('Yes').length).toBeGreaterThan(0);
  });

  it('the organizer writes minutes and records a decision linked to a task', async () => {
    await signIn('pm');
    await meetingsOn();
    const u = userEvent.setup();
    at();
    await createMeeting(u);
    await u.type(await screen.findByTestId('meet-minutes-edit'), 'Agreed the roll-out order.');
    await u.click(screen.getByTestId('meet-minutes-save'));
    await screen.findByText(/Last written by/);
    await u.type(screen.getByTestId('meet-decision-new'), 'Region 2 goes first');
    await u.click(screen.getByTestId('meet-decision-add'));
    const list = await screen.findByTestId('meet-decisions');
    expect(list.textContent).toContain('Region 2 goes first');
    const input = within(list).getByTestId(/meet-decision-task-input-/);
    await u.type(input, '97000000-0000-4000-8000-0000000000aa');
    await u.click(within(list).getByTestId(/meet-decision-link-/));
    await within(list).findByText('Linked to a task');
  });

  it('the settings screen edits every option with a reason and a step-up', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/connect/meetings" element={<MeetingsSettings />} /></Routes>, { route: '/settings/connect/meetings' });
    const u = userEvent.setup();
    await u.click(await screen.findByTestId('metset-enabled'));
    await u.click(screen.getByTestId('metset-maybe'));
    await pickSelect(u, screen.getByTestId('metset-minutes-edit'), 'participants');
    await u.click(screen.getByTestId('metset-save'));
    const dialog = await screen.findByTestId('metset-dialog');
    await api.post('/__mock/step-up');
    await u.type(within(dialog).getByTestId('metset-dialog-reason'), 'Turn meetings on for the pilot');
    await u.click(within(dialog).getByTestId('metset-dialog-submit'));
    await screen.findByText(/Last changed by/);
  });

  it('sets my availability status from the Connect header', async () => {
    await signIn('pm');
    await meetingsOn();
    await presenceOn();
    const u = userEvent.setup();
    at();
    await u.click(await screen.findByTestId('presence-open'));
    const dialog = await screen.findByTestId('presence-dialog');
    await u.click(within(dialog).getByTestId('presence-opt-dnd'));
    await u.type(within(dialog).getByTestId('presence-message'), 'In the field');
    await pickSelect(u, within(dialog).getByTestId('presence-duration'), '60');
    await u.click(within(dialog).getByTestId('presence-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('presence-open').textContent).toContain('Do not disturb'));
  });
});
