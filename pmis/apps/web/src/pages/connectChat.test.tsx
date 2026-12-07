import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';

// M1 (0.15.2100): open 1:1 messaging - attachments, record links, edit/delete/forward, read state, search. The mock module is OFF by default; a test turns it on.
const T1 = '97000000-0000-4000-8000-000000000001'; // Demo User 03 (1103) -> Demo User 02 (1102)
const messagesAt = (route = '/messages') => renderApp(<Routes><Route path="/messages" element={<Messages />} /><Route path="/messages/:threadId" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });
const featuresOn = () => server.use(http.get(`${API_BASE}/messages/features`, () => HttpResponse.json({
  enabled: true, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true,
  max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 10,
  allowed_attachment_types: ['pdf', 'png', 'txt'], allow_record_links: true, max_record_links: 5,
  show_read_state: true, recipient_id_display: 'employee_id', version: 1, can_edit: false, updated_at: null, updated_by: null,
})));

describe('connect chat (M1)', () => {
  it('hides the M1 extras while the module is off', async () => {
    await signIn('reviewer');
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    expect(screen.queryByTestId('reply-attach')).toBeNull();
    expect(screen.queryByTestId('reply-add-link')).toBeNull();
    expect(screen.queryByTestId('reply-extras')).toBeNull();
  });

  const sendReply = async (u: ReturnType<typeof userEvent.setup>, text: string) => {
    await u.type(await screen.findByTestId('reply-body'), text);
    await u.click(screen.getByTestId('reply-send'));
    await waitFor(() => expect(within(screen.getByTestId('reply-list')).getAllByTestId(/^reply-(?!list)/)[0]).toHaveTextContent(text));
    return within(screen.getByTestId('reply-list')).getAllByTestId(/^reply-(?!list)[0-9a-f-]+$/)[0];
  };

  it('edits my own message inside the window and marks it edited', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    const bubble = await sendReply(u, 'A first wording');
    await u.click(within(bubble).getByTestId(/-edit$/));
    const box = within(bubble).getByTestId(/-edit-body$/);
    await u.clear(box);
    await u.type(box, 'A better wording');
    await u.click(within(bubble).getByTestId(/-edit-save$/));
    await waitFor(() => expect(within(bubble).getByTestId(/-body$/)).toHaveTextContent('A better wording'));
    expect(within(bubble).getByTestId(/-edited$/)).toBeInTheDocument();
  });

  it('deletes my own message to a tombstone after a confirm', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    const bubble = await sendReply(u, 'Said too soon');
    await u.click(within(bubble).getByTestId(/-delete$/));
    await u.click(within(bubble).getByTestId(/-confirm-yes$/));
    await waitFor(() => expect(within(bubble).getByTestId(/-tombstone$/)).toBeInTheDocument());
    expect(within(bubble).queryByTestId(/-body$/)).toBeNull();
  });

  it('forwards a message to a new thread and names it as forwarded', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    const original = await screen.findByTestId('msg-original');
    await u.click(within(original).getByTestId('msg-original-forward'));
    const dialog = await screen.findByTestId('forward-dialog');
    await u.type(within(dialog).getByTestId('forward-picker-search'), 'Demo User 01');
    await u.click(await within(dialog).findByTestId('forward-picker-opt-1001'));
    await u.click(within(dialog).getByTestId('forward-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('forward-dialog')).toBeNull());
    await screen.findByTestId('msg-original-forwarded');
  });

  it('finds a message with the search and opens its thread', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt();
    await screen.findByTestId('thread-list');
    await u.type(screen.getByTestId('msg-search-input'), 'WM105');
    const hit = await screen.findByTestId(/^msg-hit-/);
    expect(hit).toHaveTextContent('Site visit schedule for Tripoli');
    await u.click(hit);
    await screen.findByTestId('thread-title');
  });

  it('attaches a file to a reply and shows the chip on the sent message', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    const file = new File(['hello'], 'visit-notes.txt', { type: 'text/plain' });
    await u.upload(screen.getByTestId('reply-attach-input'), file);
    await within(screen.getByTestId('reply-extras')).findByText('visit-notes.txt');
    await u.type(screen.getByTestId('reply-body'), 'The notes from today');
    await u.click(screen.getByTestId('reply-send'));
    const list = screen.getByTestId('reply-list');
    await waitFor(() => expect(within(list).getAllByTestId(/^reply-(?!list)/)[0]).toHaveTextContent('The notes from today'));
    await waitFor(() => expect(screen.getByTestId('reply-list').querySelector('[data-testid$="-attachments"]')).toHaveTextContent('visit-notes.txt'));
  });

  it('offers the people picker for any registered user when open messaging is on', async () => {
    featuresOn();
    server.use(http.get(`${API_BASE}/messages/contacts`, () => HttpResponse.json({ manager: null, reports: [], can_message_anyone: false, open: true })));
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt();
    await u.click(await screen.findByTestId('messages-new'));
    const dialog = await screen.findByTestId('new-message');
    expect(within(dialog).getByTestId('new-message-picker')).toBeInTheDocument();
    expect(within(dialog).queryByTestId('new-message-to')).toBeNull();
  });

  it('shows the attachment limits from the messaging settings next to the attach control', async () => {
    featuresOn();
    await signIn('reviewer');
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    expect(screen.getByTestId('reply-attach-limits')).toHaveTextContent('Up to 5 files, 10 MB each.');
  });

  it('stops offering the attach input once the per-message maximum of files is reached', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    for (let i = 0; i < 5; i += 1) {
      await u.upload(screen.getByTestId('reply-attach-input'), new File(['x'], `f${i}.txt`, { type: 'text/plain' }));
      await within(screen.getByTestId('reply-extras')).findByText(`f${i}.txt`);
    }
    expect(screen.getByTestId('reply-attach-input')).toBeDisabled();
  });

  it('lists a picked file as a chip and lets it be removed before sending', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    await u.upload(screen.getByTestId('reply-attach-input'), new File(['%PDF-1.4'], 'plan.pdf', { type: 'application/pdf' }));
    const extras = screen.getByTestId('reply-extras');
    await within(extras).findByText('plan.pdf');
    await u.click(within(extras).getAllByRole('button', { name: /remove|إزالة/i })[0]!);
    expect(within(extras).queryByText('plan.pdf')).toBeNull();
  });
});
