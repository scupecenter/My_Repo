import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';
import { ChannelsSettings } from './settings/ChannelsSettings';

// M2 (0.15.8057): channels in Connect. The mock module is OFF by default; a test turns it on.
/** Turns channels on through the real mock door (the internal state the POST handlers check) and pins the features read. */
const channelsOn = async (over: Record<string, unknown> = {}) => {
  await api.post('/__mock/step-up'); // the settings door asks for a recent step-up
  const put = await fetch(`${API_BASE}/settings/channels-features`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns channels on', value: { enabled: true, ...over } }),
  });
  expect(put.status).toBe(200);
  server.use(http.get(`${API_BASE}/messages/channels/features`, () =>
    HttpResponse.json({ enabled: true, max_members: 50, member_add: 'creator_admin', allow_rename: true, allow_archive: true, version: 2, can_edit: true, updated_at: null, updated_by: null, ...over })));
};
const at = (route = '/connect/chat') => renderApp(
  <Routes><Route path="/connect/chat" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });

const pick = async (u: ReturnType<typeof userEvent.setup>, dialog: HTMLElement, id: string, emp: string) => {
  await u.type(within(dialog).getByTestId(`${id}-search`), 'Demo User');
  await u.click(await within(dialog).findByTestId(`${id}-opt-${emp}`));
};

/** Creates a channel as the signed-in admin and lands on its page. */
const createChannel = async (u: ReturnType<typeof userEvent.setup>) => {
  await u.click(await screen.findByTestId('messages-new-channel'));
  const dialog = await screen.findByTestId('new-channel');
  await pick(u, dialog, 'new-channel-picker', '1102');
  await pick(u, dialog, 'new-channel-picker', '1103');
  await u.type(within(dialog).getByTestId('new-channel-subject'), 'Tripoli roll-out');
  await u.type(within(dialog).getByTestId('new-channel-body'), 'First post in the channel');
  await u.click(within(dialog).getByTestId('new-channel-submit'));
  await screen.findByTestId('channel-bar');
};

describe('connect channels (M2)', () => {
  it('hides the new-channel button while channels are off', async () => {
    await signIn('pm');
    at();
    await screen.findByTestId('messages-new');
    expect(screen.queryByTestId('messages-new-channel')).toBeNull();
  });

  it('creates a channel and shows the channel bar with its members', async () => {
    await signIn('pm');
    await channelsOn();
    const u = userEvent.setup();
    at();
    await createChannel(u);
    expect(screen.getByTestId('channel-badge')).toBeInTheDocument();
    await u.click(screen.getByTestId('channel-members'));
    const list = await screen.findByTestId('channel-member-list');
    expect(within(list).getAllByTestId(/^channel-member-/)).toHaveLength(3);
    expect(screen.getByTestId('msg-original')).toHaveTextContent('First post in the channel');
  });

  it('adds and removes a member (the creator stays)', async () => {
    await signIn('pm');
    await channelsOn();
    const u = userEvent.setup();
    at();
    await createChannel(u);
    await u.click(screen.getByTestId('channel-members'));
    await u.click(await screen.findByTestId('channel-add'));
    const list = screen.getByTestId('channel-member-list');
    await u.type(within(list).getByTestId('channel-add-picker-search'), 'Demo User');
    await u.click(await within(list).findByTestId('channel-add-picker-opt-1203'));
    await u.click(within(list).getByTestId('channel-add-submit'));
    await waitFor(() => expect(within(screen.getByTestId('channel-member-list')).getAllByTestId(/^channel-member-/)).toHaveLength(4));
    // The creator carries no remove button; the new member does.
    // Every member except the creator (me) carries a remove button.
    const removeButtons = within(screen.getByTestId('channel-member-list')).getAllByTestId(/^channel-remove-/);
    expect(removeButtons).toHaveLength(3); // 1102, 1103 and 1203; the creator row has none
    await u.click(removeButtons[2]); // remove the member just added
    await waitFor(() => expect(within(screen.getByTestId('channel-member-list')).getAllByTestId(/^channel-member-/)).toHaveLength(3));
  });

  it('renames, archives (read only) and restores a channel', async () => {
    await signIn('pm');
    await channelsOn();
    const u = userEvent.setup();
    at();
    await createChannel(u);
    await u.click(screen.getByTestId('channel-rename'));
    const dialog = await screen.findByTestId('channel-rename-dialog');
    await u.clear(within(dialog).getByTestId('channel-rename-subject'));
    await u.type(within(dialog).getByTestId('channel-rename-subject'), 'Tripoli roll-out v2');
    await u.click(within(dialog).getByTestId('channel-rename-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('thread-title')).toHaveTextContent('Tripoli roll-out v2'));
    await u.click(screen.getByTestId('channel-archive'));
    await screen.findByTestId('channel-archived');
    expect(screen.queryByTestId('reply-box')).toBeNull();
    expect(screen.getByTestId('thread-readonly')).toBeInTheDocument();
    await u.click(screen.getByTestId('channel-archive'));
    await waitFor(() => expect(screen.queryByTestId('channel-archived')).toBeNull());
    expect(screen.getByTestId('reply-box')).toBeInTheDocument();
  });

  it('mutes and unmutes the channel for me', async () => {
    await signIn('pm');
    await channelsOn();
    const u = userEvent.setup();
    at();
    await createChannel(u);
    const btn = screen.getByTestId('channel-mute');
    expect(btn).toHaveAttribute('aria-pressed', 'false');
    await u.click(btn);
    await waitFor(() => expect(screen.getByTestId('channel-mute')).toHaveAttribute('aria-pressed', 'true'));
    await u.click(screen.getByTestId('channel-mute'));
    await waitFor(() => expect(screen.getByTestId('channel-mute')).toHaveAttribute('aria-pressed', 'false'));
  });

  it('sets my notify level for the channel', async () => {
    await signIn('pm');
    await channelsOn();
    const u = userEvent.setup();
    at();
    await createChannel(u);
    const sel = screen.getByTestId('channel-notify') as HTMLSelectElement;
    expect(sel.value).toBe('all');
    await u.selectOptions(sel, 'first_unread');
    await waitFor(() => expect((screen.getByTestId('channel-notify') as HTMLSelectElement).value).toBe('first_unread'));
    await u.selectOptions(screen.getByTestId('channel-notify'), 'all');
    await waitFor(() => expect((screen.getByTestId('channel-notify') as HTMLSelectElement).value).toBe('all'));
  });

  it('lists channels once with a member count in the thread list', async () => {
    await signIn('pm');
    await channelsOn();
    const u = userEvent.setup();
    at();
    await createChannel(u);
    await u.click(screen.getByTestId('thread-back').querySelector('svg') ? screen.getByTestId('thread-back') : screen.getByTestId('thread-back'));
    const list = await screen.findByTestId('thread-list');
    const kinds = within(list).getAllByTestId(/^thread-kind-/);
    expect(kinds).toHaveLength(1);
    expect(kinds[0]).toHaveTextContent('3');
  });

  it('lets an admin turn channels on in Settings with a reason', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<ChannelsSettings />, { route: '/admin/settings/connect/channels' });
    await screen.findByTestId('page-channels-settings');
    expect(screen.getByTestId('cset-enabled')).not.toBeChecked();
    await u.click(screen.getByTestId('cset-enabled'));
    await u.click(screen.getByTestId('cset-save'));
    const dialog = await screen.findByTestId('cset-dialog');
    await u.type(within(dialog).getByTestId('cset-dialog-reason'), 'Turning channels on for the pilot');
    await u.click(within(dialog).getByTestId('cset-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('cset-enabled')).toBeChecked());
  });

  it('shows the settings read-only without the admin right', async () => {
    await signIn('reviewer');
    renderApp(<ChannelsSettings />, { route: '/admin/settings/connect/channels' });
    await screen.findByTestId('page-channels-settings');
    expect(screen.getByTestId('cset-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('cset-enabled')).toBeDisabled();
  });
});
