import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { API_BASE, api } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { ChatAsk } from './ChatAsk';

/**
 * Ask inside Connect Chat (3249, QAL/ASK): off by default (no entry); on, one clearly labelled
 * private entry with context; the "/ask" composer command (chat-ask:question) opens the panel and
 * queues the question privately; excluding the Connect surface hides only this entry.
 */
const enableAsk = async (experience?: Record<string, boolean>) => {
  await api.post('/__mock/step-up');
  const cur = await (await fetch(`${API_BASE}/settings/connect-ask`, { credentials: 'include' })).json() as { version: number; value: Record<string, unknown> };
  const put = await fetch(`${API_BASE}/settings/connect-ask`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': String(cur.version) },
    body: JSON.stringify({ reason: 'The test sets Ask', value: { ...cur.value, enabled: true } }),
  });
  expect(put.status).toBe(200);
  const curAsk = await api.get<{ version: number }>('/settings/ask-features');
  await api.put('/settings/ask-features', {
    version: curAsk.version,
    body: { enabled: true, reason: 'The test sets Ask', ...(experience ? { experience } : {}) },
  });
};

describe('Ask inside Connect Chat (3249)', () => {
  it('off by default: no chat Ask entry', async () => {
    await signIn('pm');
    renderApp(<ChatAsk threadId="thread-1" />);
    await waitFor(() => expect(screen.queryByTestId('chat-ask')).toBeNull());
  }, 30_000);

  it('on: labelled private entry, context chip, and the /ask command queues privately', async () => {
    await signIn('pm');
    await enableAsk();
    const u = userEvent.setup();
    renderApp(<ChatAsk threadId="thread-1" />);
    const toggle = await screen.findByTestId('chat-ask-toggle');
    expect(toggle).toHaveAccessibleName(/ask|اسأل/i);
    expect(screen.getByTestId('chat-ask-hint')).toBeInTheDocument();
    await u.click(toggle);
    expect(await screen.findByTestId('chat-ask-context')).toBeInTheDocument();
    expect(screen.getByTestId('chat-ask-private-note')).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new CustomEvent('chat-ask:question', { detail: { threadId: 'thread-1', question: 'How many sites are late?' } }));
    });
    await waitFor(() => {
      expect(screen.queryByTestId('chat-ask-waiting') ?? screen.queryByTestId('chat-ask-msg-question')).not.toBeNull();
    });
  }, 30_000);

  it('excluding the Connect surface hides the chat entry', async () => {
    await signIn('pm');
    await enableAsk({ header: true, command_palette: true, contextual: true, connect: false, reports: true, records: true, tables: true, centres: true, mobile_entry: true, quick_actions: true, feedback: true });
    renderApp(<ChatAsk threadId="thread-1" />);
    await waitFor(() => expect(screen.queryByTestId('chat-ask')).toBeNull());
  }, 30_000);
});
