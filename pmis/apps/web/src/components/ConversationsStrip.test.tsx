import { screen, waitFor } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { ConversationsStrip } from './ConversationsStrip';
import { API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';

// U-16: one unread line over messages, announcements and mentions.
describe('conversations strip', () => {
  it('names each store with its own count and links messages and mentions to their lists', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/me/conversations/unread`, () => HttpResponse.json({ messages: 2, announcements: 1, mentions: 3, total: 6 })));
    renderApp(<ConversationsStrip />);
    expect((await screen.findByTestId('conversations-messages')).getAttribute('href')).toBe('/messages');
    expect(screen.getByTestId('conversations-mentions').getAttribute('href')).toBe('/inbox?kind=mention');
    expect(screen.getByTestId('conversations-announcements').tagName).toBe('SPAN');
    expect(screen.getByTestId('conversations-messages').textContent).toContain('2');
    expect(screen.getByTestId('conversations-mentions').textContent).toContain('3');
  });

  it('shows nothing when nothing is unread', async () => {
    await signIn('pm');
    server.use(http.get(`${API_BASE}/me/conversations/unread`, () => HttpResponse.json({ messages: 0, announcements: 0, mentions: 0, total: 0 })));
    renderApp(<ConversationsStrip />);
    await waitFor(() => expect(screen.queryByTestId('conversations-unread')).toBeNull());
  });
});
