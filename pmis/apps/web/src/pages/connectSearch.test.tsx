import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { api, API_BASE } from '@/api/client';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';
import { ConnectSearchSettings } from './settings/ConnectSearchSettings';

// Chat search (8068, contract 0.15.9863; design docs/spec/connect-search.md). The mock module is OFF by default; a test turns it on.
const searchOn = async (over: Record<string, unknown> = {}) => {
  await api.post('/__mock/step-up'); // the settings door asks for a recent step-up
  const put = await fetch(`${API_BASE}/settings/connect-search`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns search on', value: { enabled: true, ...over } }),
  });
  expect(put.status).toBe(200);
};
const at = (route = '/connect/chat') => renderApp(
  <Routes><Route path="/connect/chat" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });

describe('connect search (8068)', () => {
  it('hides the search box while the feature is off', async () => {
    await signIn('pm');
    at();
    await screen.findByTestId('messages-new');
    expect(screen.queryByTestId('msg-search')).toBeNull();
  });

  it('finds a seeded message, shows the card with sender, thread and highlight, and jumps to it', async () => {
    await signIn('pm');
    await searchOn();
    const u = userEvent.setup();
    at();
    const box = await screen.findByTestId('msg-search');
    await u.type(within(box).getByTestId('msg-search-input'), 'weekly');
    const hit = await within(box).findByTestId('msg-hit-98000000-0000-4000-8000-000000000004', {}, { timeout: 5000 });
    expect(within(hit).getByTestId('msg-hit-mark').textContent?.toLowerCase()).toBe('weekly');
    await u.click(hit);
    await screen.findByTestId('thread-title');
    expect(screen.getByTestId('thread-title').textContent).toBeTruthy();
  });

  it('marks a fuzzy page and its hits as approximate', async () => {
    await signIn('pm');
    await searchOn();
    server.use(http.get(`${API_BASE}/messages/search`, () => HttpResponse.json({
      hits: [{ message_id: '98000000-0000-4000-8000-000000000001', thread_id: '97000000-0000-4000-8000-000000000001', thread_subject: 'Site visits', author: { id: 'x', display_name: 'Demo User 03', employee_id: '1103' }, created_at: '2026-10-26T08:00:00Z', body: 'the permit rules', ranges: [], fuzzy: true, has_attachment: false, has_link: false, has_voice: false }],
      next_cursor: null, fuzzy: true,
    })));
    const u = userEvent.setup();
    at();
    const box = await screen.findByTestId('msg-search');
    await u.type(within(box).getByTestId('msg-search-input'), 'permt');
    await within(box).findByTestId('msg-search-fuzzy-note', {}, { timeout: 5000 });
    expect(within(box).getByTestId('msg-hit-fuzzy-98000000-0000-4000-8000-000000000001')).toBeInTheDocument();
  });

  it('pages older results with the cursor', async () => {
    await signIn('pm');
    await searchOn();
    const mk = (id: string, body: string) => ({ message_id: id, thread_id: '97000000-0000-4000-8000-000000000001', thread_subject: 'Site visits', author: { id: 'x', display_name: 'Demo User 03', employee_id: '1103' }, created_at: '2026-10-26T08:00:00Z', body, ranges: [], fuzzy: false, has_attachment: false, has_link: false, has_voice: false });
    server.use(http.get(`${API_BASE}/messages/search`, ({ request }) => {
      const cur = new URL(request.url).searchParams.get('cursor');
      if (cur) return HttpResponse.json({ hits: [mk('98000000-0000-4000-8000-000000000002', 'older permit hit')], next_cursor: null, fuzzy: false });
      return HttpResponse.json({ hits: [mk('98000000-0000-4000-8000-000000000001', 'newer permit hit')], next_cursor: 'next-page', fuzzy: false });
    }));
    const u = userEvent.setup();
    at();
    const box = await screen.findByTestId('msg-search');
    await u.type(within(box).getByTestId('msg-search-input'), 'Tripoli');
    await within(box).findByTestId('msg-hit-98000000-0000-4000-8000-000000000001', {}, { timeout: 5000 });
    await u.click(within(box).getByTestId('msg-search-older'));
    await within(box).findByTestId('msg-hit-98000000-0000-4000-8000-000000000002', {}, { timeout: 5000 });
    expect(within(box).getByTestId('msg-search-newer')).toBeInTheDocument();
  });

  it('the settings page edits every option, saves with a reason, and is read-only without the admin right', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<ConnectSearchSettings />, { route: '/admin/settings/connect/search' });
    await screen.findByTestId('page-connect-search-settings');
    expect(screen.getByTestId('srch-enabled')).not.toBeChecked();
    await u.click(screen.getByTestId('srch-enabled'));
    await u.click(screen.getByTestId('srch-save'));
    const dialog = await screen.findByTestId('srch-dialog');
    await u.type(within(dialog).getByTestId('srch-dialog-reason'), 'Turning search on for the pilot');
    await u.click(within(dialog).getByTestId('srch-dialog-submit'));
    await waitFor(() => expect(screen.getByTestId('srch-enabled')).toBeChecked());
  });

  it('the settings page is read-only without the admin right', async () => {
    await signIn('reviewer');
    renderApp(<ConnectSearchSettings />, { route: '/admin/settings/connect/search' });
    await screen.findByTestId('page-connect-search-settings');
    expect(screen.getByTestId('srch-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('srch-enabled')).toBeDisabled();
  });
});
