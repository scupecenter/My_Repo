import { fireEvent, screen } from '@testing-library/react';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { ChatChannelsPage } from './ChatChannels';

/** C1-6 (10283): Slack / Teams / WhatsApp channels. The API module is mocked; the database functions are tested by the API test. */
const tested = vi.fn();
const prefed = vi.fn();
vi.mock('@/api/chatChannels', () => ({
  useChatSettings: () => ({ data: { version: 1, enabled: true, slack: { enabled: true, workspace: 'w', channel: '#reports', secret_ref: 'slack-key' }, teams: { enabled: false }, whatsapp: { enabled: false }, rate_limit_per_hour: 20, templates: { slack: 'x', teams: 'y', whatsapp: 'z' }, updated_at: null, updated_by: null }, isLoading: false }),
  useSetChatSettings: () => ({ mutate: () => undefined, isPending: false }),
  useChannelTest: () => ({ mutate: (body: unknown, opts: { onSuccess?: (r: unknown) => void }) => { tested(body); opts.onSuccess?.({ delivery_id: 'd1' }); }, isPending: false }),
  useChannelDeliveries: () => ({ data: [{ id: 'd0', channel: 'slack', recipient_key: '#reports', kind: 'report_delivery', status: 'sent', error: null, created_at: '2026-12-12T00:00:00Z', sent_at: '2026-12-12T00:01:00Z' }], isLoading: false }),
  useChannelPrefs: () => ({ data: [], isLoading: false }),
  useSaveChannelPref: () => ({ mutate: (body: unknown, opts: { onSuccess?: () => void }) => { prefed(body); opts.onSuccess?.(); }, isPending: false }),
}));

const page = () => renderApp(<Routes><Route path="/notifications/channels" element={<ChatChannelsPage />} /></Routes>, { route: '/notifications/channels' });

describe('Slack / Teams / WhatsApp channels', () => {
  it('shows the per-channel switches, tests one channel and saves a recipient link', async () => {
    await signIn('pm');
    page();
    await screen.findByTestId('chat-channels-list');
    expect(screen.getByTestId('chat-channels-switches')).toHaveTextContent('Slack');
    fireEvent.change(screen.getByTestId('chat-channels-target'), { target: { value: '#reports' } });
    fireEvent.click(screen.getByTestId('chat-channels-test'));
    expect(tested).toHaveBeenCalledWith({ channel: 'slack', target: '#reports' });
    fireEvent.click(screen.getByTestId('chat-channels-save-pref'));
    expect(prefed).toHaveBeenCalledWith({ channel: 'slack', target: '#reports', enabled: true });
  });
});
