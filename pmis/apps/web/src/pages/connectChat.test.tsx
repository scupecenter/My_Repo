import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';

// M1 (0.15.8056): open 1:1 messaging - attachments, record links, edit/delete/forward, read state, search. The mock module is OFF by default; a test turns it on.
const T1 = '97000000-0000-4000-8000-000000000001'; // Demo User 03 (1103) -> Demo User 02 (1102)
const messagesAt = (route = '/messages') => renderApp(<Routes><Route path="/messages" element={<Messages />} /><Route path="/messages/:threadId" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });
/** 8068: the search box renders only while the connect-search module is on; this M1-era test predates the switch. */
const searchOn = async () => {
  await api.post('/__mock/step-up'); // the settings door asks for a recent step-up
  const put = await fetch(`${API_BASE}/settings/connect-search`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns search on', value: { enabled: true } }),
  });
  expect(put.status).toBe(200);
};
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
    expect(screen.queryByTestId('reply-attach-input')).toBeNull(); // the M1 attach control (FT-10's own reply-attach button is not an M1 extra)
    expect(screen.queryByTestId('reply-add-link')).toBeNull();
    expect(screen.queryByTestId('reply-extras')).toBeNull();
    expect(screen.queryByTestId('reply-voice')).toBeNull();
  });

  it('proposes a task from a message, links an existing task and withdraws another (GAP-3)', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    await u.click(screen.getByTestId('msg-original-propose-task'));
    const title = (await screen.findByTestId('msg-original-propose-title')) as HTMLInputElement;
    expect(title.value).not.toBe('');
    await u.clear(title);
    await u.type(title, 'Chase the permit owner');
    await u.click(screen.getByTestId('msg-original-propose-save'));
    await u.click(screen.getByTestId('task-proposals-toggle'));
    const row = await screen.findByTestId(/^task-proposal-(?!s)/);
    expect(row).toHaveTextContent('Chase the permit owner');
    const id = row.getAttribute('data-testid')!.replace('task-proposal-', '');
    await u.type(screen.getByTestId(`proposal-task-input-${id}`), '12345678-1234-4234-8234-123456789012');
    await u.click(screen.getByTestId(`proposal-link-${id}`));
    await waitFor(() => expect(screen.getByTestId(`task-proposal-status-${id}`)).toHaveTextContent('linked'));
    await u.click(screen.getByTestId('msg-original-propose-task'));
    await u.click(screen.getByTestId('msg-original-propose-save'));
    await waitFor(() => expect(screen.getAllByTestId(/^task-proposal-(?!s)/)).toHaveLength(2));
    const rows = screen.getAllByTestId(/^task-proposal-(?!s)/);
    const other = rows.map((r) => r.getAttribute('data-testid')!.replace('task-proposal-', '')).find((x) => x !== id)!;
    await u.click(screen.getByTestId(`proposal-withdraw-${other}`));
    await waitFor(() => expect(screen.getByTestId(`task-proposal-status-${other}`)).toHaveTextContent('withdrawn'));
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
    await signIn('pm');
    await searchOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt();
    await screen.findByTestId('thread-list');
    await u.type(await screen.findByTestId('msg-search-input'), 'WM105');
    const hit = await screen.findByTestId('msg-hit-98000000-0000-4000-8000-000000000002');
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
    await u.upload(await screen.findByTestId('reply-attach-input'), file);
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
});

describe('attachment limits (Settings > Messaging)', () => {
  it('shows the attachment limits from the messaging settings next to the attach control', async () => {
    featuresOn();
    await signIn('reviewer');
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    expect(await screen.findByTestId('reply-attach-limits')).toHaveTextContent('Up to 5 files, 10 MB each.');
  });
});

describe('voice notes (MSG-1 GAP-1)', () => {
  const withAudio = (types: string[]) => server.use(http.get(`${API_BASE}/messages/features`, () => HttpResponse.json({
    enabled: true, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true,
    max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 10, allowed_attachment_types: types, allow_record_links: true,
    max_record_links: 5, show_read_state: true, recipient_id_display: 'employee_id', version: 1, can_edit: false, updated_at: null, updated_by: null,
  })));
  const fakeRecorder = () => {
    const stopped: { n: number } = { n: 0 };
    class FakeRecorder {
      static isTypeSupported = () => true;
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      constructor(public stream: unknown, public opts: { mimeType: string }) {}
      start() { /* recording */ }
      stop() { stopped.n += 1; this.ondataavailable?.({ data: new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/webm' }) }); this.onstop?.(); }
    }
    Object.defineProperty(globalThis, 'MediaRecorder', { value: FakeRecorder, configurable: true, writable: true });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [{ stop: () => undefined }] }) }, configurable: true });
    return stopped;
  };

  it('shows no microphone button until an audio type is on the allowed list', async () => {
    fakeRecorder();
    withAudio(['pdf', 'png']);
    await signIn('reviewer');
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('reply-extras');
    expect(screen.queryByTestId('reply-voice')).toBeNull();
  });

  it('records, stops and attaches the voice note as a file chip', async () => {
    const stopped = fakeRecorder();
    withAudio(['pdf', 'webm']);
    server.use(http.post(`${API_BASE}/messages/uploads`, () => HttpResponse.json({ id: '98000000-0000-4000-8000-0000000000aa', original_name: 'voice-1.webm', ext: 'webm', mime_type: 'video/webm', size_bytes: 3 })));
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await u.click(await screen.findByTestId('reply-voice'));
    await u.click(await screen.findByTestId('reply-voice-stop'));
    expect(stopped.n).toBe(1);
    await screen.findByTestId('reply-file-98000000-0000-4000-8000-0000000000aa');
  });
});

describe('mentions (CON-1)', () => {
  const withContact = () => server.use(http.get(`${API_BASE}/messages/contacts`, () => HttpResponse.json({
    manager: { id: '97000000-0000-4000-8000-000000000099', display_name: 'Demo User 03', employee_id: '1103' },
    reports: [], can_message_anyone: false, open: true,
  })));

  it('suggests people after @, inserts the pick and draws the chip on the sent message', async () => {
    featuresOn();
    withContact();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    await u.type(screen.getByTestId('reply-body'), 'Hi @Demo');
    await u.click(await screen.findByTestId('reply-body-mention-1103'));
    expect(screen.getByTestId('reply-body')).toHaveValue('Hi @1103 '); // a pick now writes the #3088 @1234 token
    await u.click(screen.getByTestId('reply-send'));
    const list = screen.getByTestId('reply-list');
    const first = await waitFor(() => within(list).getAllByTestId(/^reply-(?!list)/)[0]!);
    await within(first).findByText('@1103'); // the token chip on the sent message
    // a legacy plain "@Display Name" body still draws its chip
    await u.type(screen.getByTestId('reply-body'), 'See @Demo User 03 now');
    await u.click(screen.getByTestId('reply-send'));
    const second = await waitFor(() => within(list).getAllByTestId(/^reply-(?!list)/)[0]!);
    await within(second).findByText('@Demo User 03');
  });

  it('stays quiet without an @ and Escape closes the list', async () => {
    featuresOn();
    withContact();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    await u.type(screen.getByTestId('reply-body'), 'plain text');
    expect(screen.queryByTestId('reply-body-mentions')).toBeNull();
    await u.type(screen.getByTestId('reply-body'), ' @D');
    await screen.findByTestId('reply-body-mentions');
    await u.keyboard('{Escape}');
    expect(screen.queryByTestId('reply-body-mentions')).toBeNull();
  });
});
