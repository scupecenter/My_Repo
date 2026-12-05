import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';

// ASK-5: Ask inside Connect > Chat. Private by default, shared only by an explicit tap, off unless Ask and messaging are both on.
const T1 = '97000000-0000-4000-8000-000000000001';
const messagesAt = (route = '/messages') => renderApp(<Routes><Route path="/messages" element={<Messages />} /><Route path="/messages/:threadId" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });
const featuresOn = () => server.use(http.get(`${API_BASE}/messages/features`, () => HttpResponse.json({
  enabled: true, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true,
  max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 10,
  allowed_attachment_types: ['pdf', 'png', 'txt'], allow_record_links: true, max_record_links: 5,
  show_read_state: true, recipient_id_display: 'employee_id', version: 1, can_edit: false, updated_at: null, updated_by: null,
})));
const askOn = (enabled = true) => {
  server.use(http.get(`${API_BASE}/ask/features`, () => HttpResponse.json({ enabled, tier: 'deterministic', audit_all: true, confirm_query: true })));
  server.use(http.post(`${API_BASE}/ask`, () => HttpResponse.json({
    engine: 'count', resolved: {}, confirm_query: true, count: { total: 7, sample: [{ title: 'GM117', href: '/sites/x' }] },
  })));
};

describe('Ask in Connect Chat (ASK-5)', () => {
  it('shows nothing while Ask is off', async () => {
    featuresOn();
    askOn(false);
    await signIn('reviewer');
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    expect(screen.queryByTestId('chat-ask')).toBeNull();
  });

  it('shows nothing while messaging is off, even with Ask on', async () => {
    askOn();
    await signIn('reviewer');
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    expect(screen.queryByTestId('chat-ask')).toBeNull();
  });

  it('answers privately, and only writes to the thread on Share in chat', async () => {
    featuresOn();
    askOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    await u.click(await screen.findByTestId('chat-ask-toggle'));
    expect(screen.getByTestId('chat-ask-private')).toBeInTheDocument();
    await u.type(screen.getByTestId('chat-ask-input'), 'sites late in region 2');
    await u.click(screen.getByTestId('chat-ask-send'));
    expect(await screen.findByTestId('ask-answer')).toHaveTextContent('GM117');
    const before = within(screen.getByTestId('reply-list')).getAllByTestId(/^reply-(?!list)[0-9a-f-]+$/).length;
    expect(screen.getByTestId('reply-list')).not.toHaveTextContent('sites late in region 2');
    await u.click(screen.getByTestId('chat-ask-share'));
    await waitFor(() => expect(within(screen.getByTestId('reply-list')).getAllByTestId(/^reply-(?!list)[0-9a-f-]+$/)).toHaveLength(before + 1));
    expect(within(screen.getByTestId('reply-list')).getAllByTestId(/^reply-(?!list)[0-9a-f-]+$/)[0]).toHaveTextContent('sites late in region 2');
  }, 30_000);

  it('/ask in the reply box asks and does not send a message', async () => {
    featuresOn();
    askOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    await u.type(await screen.findByTestId('reply-body'), '/ask sites late in region 2');
    await u.click(screen.getByTestId('reply-send'));
    expect(await screen.findByTestId('ask-answer')).toBeInTheDocument();
    expect(screen.getByTestId('reply-body')).toHaveValue('');
    expect(screen.getByTestId('reply-list')).not.toHaveTextContent('/ask');
  }, 30_000);
});
