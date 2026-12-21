import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { uid } from '@/mocks/ids';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';
import { ConnectChannelThreadsSettings } from './settings/ConnectChannelThreadsSettings';

// Channel threads (8071, contract 0.15.9866; design docs/spec/connect-channel-threads.md). The mock module is OFF by default; a test turns it on.
const cthOn = async (over: Record<string, unknown> = {}) => {
  await api.post('/__mock/step-up'); // the settings door asks for a recent step-up
  const put = await fetch(`${API_BASE}/settings/connect-channel-threads`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns channel threads on', value: { enabled: true, ...over } }),
  });
  expect(put.status).toBe(200);
};
const channelsOn = async () => {
  await api.post('/__mock/step-up');
  const put = await fetch(`${API_BASE}/settings/channels-features`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns channels on', value: { enabled: true } }),
  });
  expect(put.status).toBe(200);
};
/** Creates a channel through the real mock door and returns its id. */
const makeChannel = async () => {
  const res = await api.post<{ id: string }>('/messages/channels', { body: { member_ids: [uid('1102'), uid('1103')], subject: 'Tripoli roll-out', body: 'First post in the channel' } });
  return res.id;
};
const at = (route = '/connect/chat') => renderApp(
  <Routes><Route path="/connect/chat" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });

describe('connect channel threads (8071)', () => {
  it('hides every thread action and the Threads toggle while the feature is off', async () => {
    await signIn('pm');
    await channelsOn();
    const ch = await makeChannel();
    at(`/connect/chat/${ch}`);
    await screen.findByTestId('msg-original');
    expect(screen.queryByTestId('msg-original-thread')).toBeNull();
    expect(screen.queryByTestId('channel-threads-toggle')).toBeNull();
  });

  it('starts a thread from a flow message: the panel opens with the parent on top, a panel reply lands and the mark shows', async () => {
    await signIn('pm');
    await channelsOn();
    await cthOn();
    const ch = await makeChannel();
    const u = userEvent.setup();
    at(`/connect/chat/${ch}`);
    await u.click(await screen.findByTestId('msg-original-thread'));
    const panel = await screen.findByTestId('cth-panel');
    expect(within(panel).getByTestId('cth-original')).toHaveTextContent('First post in the channel');
    // starting follows the thread (follow_on_start ships on)
    expect(screen.getByTestId('cth-follow')).toHaveAttribute('aria-pressed', 'true');
    await u.type(screen.getByTestId('cth-reply-body'), 'First threaded answer');
    await u.click(screen.getByTestId('cth-send'));
    await within(panel).findByText('First threaded answer');
    // the flow mark appears on the parent message with the reply count
    const mark = await screen.findByTestId('msg-original-thread-mark');
    expect(within(mark).getByTestId('msg-original-thread-mark-count')).toHaveTextContent('1');
  });

  it('follows and unfollows from the panel', async () => {
    await signIn('pm');
    await channelsOn();
    await cthOn();
    const ch = await makeChannel();
    const u = userEvent.setup();
    at(`/connect/chat/${ch}`);
    await u.click(await screen.findByTestId('msg-original-thread'));
    await screen.findByTestId('cth-panel');
    await u.click(screen.getByTestId('cth-follow'));
    await waitFor(() => expect(screen.getByTestId('cth-follow')).toHaveAttribute('aria-pressed', 'false'));
    await u.click(screen.getByTestId('cth-follow'));
    await waitFor(() => expect(screen.getByTestId('cth-follow')).toHaveAttribute('aria-pressed', 'true'));
  });

  it('the Threads view lists the roots with the All / Started by me / Following filters and opens a thread', async () => {
    await signIn('pm');
    await channelsOn();
    await cthOn();
    const ch = await makeChannel();
    const u = userEvent.setup();
    at(`/connect/chat/${ch}`);
    await u.click(await screen.findByTestId('msg-original-thread'));
    await screen.findByTestId('cth-panel');
    await u.click(screen.getByTestId('cth-close'));
    await u.click(screen.getByTestId('channel-threads-toggle'));
    const roots = await screen.findByTestId('cth-roots');
    expect(within(roots).getAllByTestId(/^cth-root-/)).toHaveLength(1);
    expect(within(roots).getByText('First post in the channel')).toBeInTheDocument();
    // Started by me shows it; a filter with no matches shows the empty line
    await u.click(screen.getByTestId('cth-filter-started'));
    await waitFor(() => expect(within(roots).getAllByTestId(/^cth-root-/)).toHaveLength(1));
    // unfollow, then the Following filter is empty
    const rootId = within(roots).getAllByTestId(/^cth-root-/)[0]!.getAttribute('data-testid')!.replace('cth-root-', '');
    await u.click(screen.getByTestId('cth-filter-all'));
    await u.click(within(roots).getByTestId(`cth-root-${rootId}`));
    await screen.findByTestId('cth-panel');
    await u.click(screen.getByTestId('cth-follow'));
    await waitFor(() => expect(screen.getByTestId('cth-follow')).toHaveAttribute('aria-pressed', 'false'));
    await u.click(screen.getByTestId('cth-close'));
    await u.click(screen.getByTestId('cth-filter-following'));
    await screen.findByTestId('cth-roots-empty');
  });

  it('the settings page edits every option, saves with a reason, and the change sticks', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<ConnectChannelThreadsSettings />, { route: '/admin/settings/connect/channel-threads' });
    await screen.findByTestId('page-connect-channel-threads-settings');
    expect(screen.getByTestId('cth-enabled')).not.toBeChecked();
    // the three auto-follow switches ship on
    expect(screen.getByTestId('cth-follow-start')).toBeChecked();
    expect(screen.getByTestId('cth-follow-reply')).toBeChecked();
    expect(screen.getByTestId('cth-follow-mention')).toBeChecked();
    await u.click(screen.getByTestId('cth-enabled'));
    await u.click(screen.getByTestId('cth-follow-mention'));
    await u.click(screen.getByTestId('cth-save'));
    const dialog = await screen.findByTestId('cth-dialog');
    await u.type(within(dialog).getByTestId('cth-dialog-reason'), 'Turning channel threads on for the pilot');
    await u.click(within(dialog).getByTestId('cth-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('cth-enabled')).toBeChecked());
    expect(screen.getByTestId('cth-follow-mention')).not.toBeChecked();
  });

  it('the settings page is read-only without the admin right', async () => {
    await signIn('reviewer');
    renderApp(<ConnectChannelThreadsSettings />, { route: '/admin/settings/connect/channel-threads' });
    await screen.findByTestId('page-connect-channel-threads-settings');
    expect(screen.getByTestId('cth-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('cth-enabled')).toBeDisabled();
  });
});
