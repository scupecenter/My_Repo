import { screen, waitFor } from '@testing-library/react';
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

/** The T1 thread, but its original message mentions @1102 (FT-10, 0.15.4256). */
const threadWithMentionAndFile = () => ({
  id: T1, subject: 'Site visit schedule for Tripoli', participants: [ref('1103', 'Demo User 03'), ref('1102', 'Demo User 02')],
  original: {
    id: '98000000-0000-4000-8000-000000000001', author: ref('1103', 'Demo User 03'),
    body: 'Hi @1102, see the plan.', created_at: '2026-10-26T08:00:00Z',
    mentions: [ref('1102', 'Demo User 02')],
  },
  replies: [], last_read_at: null,
});

const hits: string[] = [];

describe('chat mentions (FT-10, 0.15.4256)', () => {
  it('shows a @token as a chip', async () => {
    await signIn('reviewer');
    server.use(http.get(`${API_BASE}/messages/threads/:id`, () => HttpResponse.json(threadWithMentionAndFile())));
    messagesAt(`/messages/${T1}`);
    const original = await screen.findByTestId('msg-original');
    expect(original).toHaveTextContent('@1102');
    expect(original.querySelector('[data-testid="mention-token"]')).toHaveTextContent('@1102');
  });

  it('offers the other participant when @ is typed', async () => {
    await signIn('reviewer');
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    await screen.findByTestId('msg-original');
    expect(screen.getByTestId('reply-mention-hint')).toBeTruthy();
    await u.type(screen.getByTestId('reply-body'), 'Hi @11');
    await waitFor(() => expect(screen.getByTestId('mention-suggest')).toHaveTextContent('Demo User 03'));
    await u.click(screen.getByTestId('mention-suggest'));
    expect(screen.getByTestId('reply-body')).toHaveValue('Hi @1103 ');
  });

  it('shows a linked file next to the mention as a download button that fetches it', async () => {
    await signIn('reviewer');
    const fid = '99000000-0000-4000-8000-000000000001';
    const t = threadWithMentionAndFile();
    server.use(
      http.get(`${API_BASE}/messages/threads/:id`, () => HttpResponse.json({ ...t, original: { ...t.original, attachments: [{ id: fid, original_name: 'plan.pdf', mime_type: 'application/pdf', size_bytes: 2048 }] } })),
      http.get(`${API_BASE}/messages/attachments/:id/download`, () => { hits.push('download'); return new HttpResponse('%PDF-1.4', { headers: { 'Content-Type': 'application/pdf' } }); }),
    );
    const u = userEvent.setup();
    messagesAt(`/messages/${T1}`);
    const original = await screen.findByTestId('msg-original');
    expect(original.querySelector('[data-testid="mention-token"]')).toHaveTextContent('@1102');
    const btn = await screen.findByTestId(`msg-original-att-${fid}`);
    expect(btn).toHaveTextContent('plan.pdf');
    expect(btn.tagName).toBe('BUTTON');
    await u.click(btn);
    await waitFor(() => expect(hits).toContain('download'));
  });
});
