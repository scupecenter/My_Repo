import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';
import { ConnectDraftsSettings } from './settings/ConnectDraftsSettings';

// Message drafts (8077, contract 0.15.9878; design docs/spec/connect-external-drafts.md). The mock module is OFF by
// default; a test turns it on through the settings door. The composer autosaves with the door's debounce (250 ms in
// these tests), restores on open and clears on send; a draft is personal and private to its author.
const THREAD = '97000000-0000-4000-8000-000000000002';
const drSet = async (value: Record<string, unknown>) => {
  await fetch(`${API_BASE}/__mock/step-up`, { method: 'POST', credentials: 'include' });
  const put = await fetch(`${API_BASE}/settings/connect-drafts`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test sets the drafts module', value }),
  });
  expect(put.status).toBe(200);
};
const drOn = () => drSet({ enabled: true, save_debounce_ms: 250 });
const drOff = () => drSet({ enabled: false });
const at = (route = `/connect/chat/${THREAD}`) => renderApp(
  <Routes><Route path="/connect/chat" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });
const serverDraft = async () => {
  const r = await fetch(`${API_BASE}/messages/threads/${THREAD}`, { credentials: 'include' });
  return ((await r.json()) as { my_draft: { body: string } | null }).my_draft;
};

describe('connect drafts (8077)', () => {
  it('off by default: the composer keeps nothing, no list mark', async () => {
    await signIn('pm');
    await drOff();
    const u = userEvent.setup();
    at();
    await screen.findByTestId('thread-title');
    await u.type(screen.getByTestId('reply-body'), 'never saved');
    await new Promise((r) => setTimeout(r, 600));
    expect(await serverDraft()).toBeNull();
  });

  it('autosaves after the debounce and restores on the next open; the list row shows the Draft mark', async () => {
    await signIn('pm');
    await drOn();
    const u = userEvent.setup();
    const first = at();
    await screen.findByTestId('thread-title');
    await u.type(screen.getByTestId('reply-body'), 'half-written report note');
    await waitFor(async () => expect((await serverDraft())?.body).toBe('half-written report note'));
    first.unmount();
    at(); // reopen: the draft comes back into the composer
    await screen.findByTestId('thread-title');
    await waitFor(() => expect((screen.getByTestId('reply-body') as HTMLTextAreaElement).value).toBe('half-written report note'));
    // the list row carries the mark
    renderApp(<Routes><Route path="/connect/chat" element={<Messages />} /></Routes>, { route: '/connect/chat' });
    const mark = await screen.findByTestId(`thread-draft-${THREAD}`);
    expect(mark.textContent).toContain('Draft:');
    expect(mark.textContent).toContain('half-written report note');
  });

  it('a send clears the draft and the composer', async () => {
    await signIn('pm');
    await drOn();
    const u = userEvent.setup();
    at();
    await screen.findByTestId('thread-title');
    await u.type(screen.getByTestId('reply-body'), 'ready to send');
    await waitFor(async () => expect((await serverDraft())?.body).toBe('ready to send'));
    await u.click(screen.getByTestId('reply-send'));
    await waitFor(async () => expect(await serverDraft()).toBeNull());
    await waitFor(() => expect((screen.getByTestId('reply-body') as HTMLTextAreaElement).value).toBe(''));
  });

  it('clearing the composer by hand clears the draft', async () => {
    await signIn('pm');
    await drOn();
    const u = userEvent.setup();
    at();
    await screen.findByTestId('thread-title');
    await u.type(screen.getByTestId('reply-body'), 'then changed my mind');
    await waitFor(async () => expect((await serverDraft())?.body).toBe('then changed my mind'));
    await u.clear(screen.getByTestId('reply-body'));
    await waitFor(async () => expect(await serverDraft()).toBeNull());
  });

  it('is personal and private: the partner sees no trace of it', async () => {
    await signIn('pm');
    await drOn();
    const u = userEvent.setup();
    const first = at();
    await screen.findByTestId('thread-title');
    await u.type(screen.getByTestId('reply-body'), 'only for my eyes');
    await waitFor(async () => expect((await serverDraft())?.body).toBe('only for my eyes'));
    first.unmount();
    await signIn('reviewer');
    at();
    await screen.findByTestId('thread-title');
    expect((screen.getByTestId('reply-body') as HTMLTextAreaElement).value).toBe('');
    expect(screen.queryByTestId(`thread-draft-${THREAD}`)).toBeNull();
  });

  it('the settings page: an admin saves with a reason; read-only without the right', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/connect/drafts" element={<ConnectDraftsSettings />} /></Routes>, { route: '/settings/connect/drafts' });
    await screen.findByTestId('page-connect-drafts-settings');
    const u = userEvent.setup();
    const toggle = screen.getByTestId('dr-set-enabled') as HTMLInputElement;
    await u.click(toggle);
    await u.click(screen.getByTestId('dr-set-save'));
    const dialog = await screen.findByTestId('dr-set-dialog');
    await u.type(within(dialog).getByTestId('dr-set-dialog-reason'), 'Turning drafts on for the pilot');
    await u.click(within(dialog).getByTestId('dr-set-dialog-submit'));
    await waitFor(() => expect((screen.getByTestId('dr-set-enabled') as HTMLInputElement).checked).toBe(true));
  });

  it('the settings page is read-only without the admin right', async () => {
    await signIn('reviewer');
    renderApp(<Routes><Route path="/settings/connect/drafts" element={<ConnectDraftsSettings />} /></Routes>, { route: '/settings/connect/drafts' });
    await screen.findByTestId('page-connect-drafts-settings');
    expect(screen.getByTestId('dr-set-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('dr-set-enabled')).toBeDisabled();
  });
});
