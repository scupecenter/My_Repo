import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { uid } from '@/mocks/ids';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';

const T1 = '97000000-0000-4000-8000-000000000001'; // Demo User 03 (1103) -> Demo User 02 (1102)
const messagesAt = (route = '/messages') => renderApp(<Routes><Route path="/messages" element={<Messages />} /><Route path="/messages/:threadId" element={<Messages />} /></Routes>, { route });
const ref = (employeeId: string, name: string) => ({ id: uid(employeeId), display_name: name, employee_id: employeeId });

/** The merged composer (M1, 0.15.8056) shows the attach control only while open messaging is on. */
const featuresOn = () => server.use(http.get(`${API_BASE}/messages/features`, () => HttpResponse.json({
  enabled: true, allow_edit: true, edit_window_minutes: 15, allow_delete: true, delete_window_minutes: 60, allow_forward: true,
  max_body_length: 5000, max_attachments_per_message: 5, max_attachment_size_mb: 10,
  allowed_attachment_types: ['pdf', 'png', 'txt'], allow_record_links: true, max_record_links: 5,
  show_read_state: true, recipient_id_display: 'employee_id', version: 1, can_edit: false, updated_at: null, updated_by: null,
})));

/** The T1 thread, but its original message mentions @1102 and carries one file (FT-10, 0.15.4256). */
const threadWithMentionAndFile = () => ({
  id: T1, subject: 'Site visit schedule for Tripoli', participants: [ref('1103', 'Demo User 03'), ref('1102', 'Demo User 02')],
  original: {
    id: '98000000-0000-4000-8000-000000000001', author: ref('1103', 'Demo User 03'),
    body: 'Hi @1102, see the plan.', created_at: '2026-10-26T08:00:00Z',
    mentions: [ref('1102', 'Demo User 02')],
    attachments: [{ id: '99000000-0000-4000-8000-000000000001', original_name: 'plan.pdf', mime_type: 'application/pdf', size_bytes: 2048 }],
  },
  replies: [], last_read_at: null,
});

describe('chat mentions and attachments (FT-10, 0.15.4256)', () => {
  it('shows a @token as a chip and a linked file as a download button', async () => {
    await signIn('reviewer');
    server.use(http.get(`${API_BASE}/messages/threads/:id`, () => HttpResponse.json(threadWithMentionAndFile())));
    messagesAt(`/messages/${T1}`);
    const original = await screen.findByTestId('msg-original');
    expect(original).toHaveTextContent('@1102');
    expect(original.querySelector('[data-testid="mention-token"]')).toHaveTextContent('@1102');
    expect(screen.getByTestId('msg-original-att-99000000-0000-4000-8000-000000000001')).toHaveTextContent('plan.pdf');
  });

  it('offers the other participant when @ is typed, and shows the attach control with its hint', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    expect(screen.getByTestId('reply-mention-hint')).toBeTruthy();
    expect(screen.getByTestId('reply-attach')).toBeTruthy();
    await u.type(screen.getByTestId('reply-body'), 'Hi @11');
    await waitFor(() => expect(screen.getByTestId('mention-suggest')).toHaveTextContent('Demo User 03'));
    await u.click(screen.getByTestId('mention-suggest'));
    expect(screen.getByTestId('reply-body')).toHaveValue('Hi @1103 ');
  });

  it('lists picked files and lets one be removed before sending', async () => {
    featuresOn();
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    const file = new File(['%PDF-1.4'], 'plan.pdf', { type: 'application/pdf' });
    await u.upload(screen.getByTestId('reply-attach-input'), file);
    const chip = (await within(screen.getByTestId('reply-extras')).findByText('plan.pdf')).closest('[data-testid^="reply-file-"]')!;
    await u.click(within(chip as HTMLElement).getByRole('button'));
    await waitFor(() => expect(screen.queryByText('plan.pdf')).toBeNull());
  });
});
