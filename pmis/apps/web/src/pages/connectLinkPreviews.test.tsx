import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { API_BASE } from '@/api/client';
import { renderApp, signIn } from '@/test/utils';
import { Messages } from './Messages';
import { ConnectLinkPreviewsSettings } from './settings/ConnectLinkPreviewsSettings';

// Link previews (8074, contract 0.15.9876; design docs/spec/connect-link-previews.md). The mock module is OFF by
// default; a test turns it on through the settings door. The mock never fetches: every card of an on message is ready.
const THREAD = '97000000-0000-4000-8000-000000000002';
const LINK = 'https://example.com/articles/alpha';
const lpOn = async (over: Record<string, unknown> = {}) => {
  await fetch(`${API_BASE}/__mock/step-up`, { method: 'POST', credentials: 'include' });
  const put = await fetch(`${API_BASE}/settings/connect-link-previews`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': '1' },
    body: JSON.stringify({ reason: 'The test turns link previews on', value: { enabled: true, ...over } }),
  });
  expect(put.status).toBe(200);
};
const at = (route = `/connect/chat/${THREAD}`) => renderApp(
  <Routes><Route path="/connect/chat" element={<Messages />} /><Route path="/connect/chat/:threadId" element={<Messages />} /></Routes>, { route });
const replyWith = async (u: ReturnType<typeof userEvent.setup>, body: string) => {
  await u.type(screen.getByTestId('reply-body'), body);
  await u.click(screen.getByTestId('reply-send'));
};
const cards = () => document.querySelectorAll('[data-testid$="-preview-link"]');

describe('connect link previews (8074)', () => {
  it('off by default: no staged chip and no card, the link stays plain', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    at();
    await screen.findByTestId('thread-title');
    await replyWith(u, `look ${LINK}`);
    await waitFor(() => expect(screen.queryByTestId('reply-staged-previews')).toBeNull());
    await waitFor(() => expect(document.querySelectorAll('[data-testid$="-previews"]').length).toBe(0));
    expect(cards().length).toBe(0);
  });

  it('the composer stages a chip per link; after the send the card renders under the bubble', async () => {
    await signIn('pm');
    await lpOn();
    const u = userEvent.setup();
    at();
    await screen.findByTestId('thread-title');
    await u.type(screen.getByTestId('reply-body'), `look ${LINK}`);
    await screen.findByTestId('reply-staged-example.com');
    await u.click(screen.getByTestId('reply-send'));
    await waitFor(() => expect(cards().length).toBeGreaterThan(0));
    expect(document.querySelector('[data-testid$="-preview-link"]')?.textContent).toContain('example.com');
  });

  it('crossing out a staged chip hides the card on the sent message for everyone', async () => {
    await signIn('pm');
    await lpOn();
    const u = userEvent.setup();
    at();
    await screen.findByTestId('thread-title');
    await u.type(screen.getByTestId('reply-body'), `look ${LINK}`);
    await u.click(await screen.findByTestId('reply-staged-x-example.com'));
    await screen.findByTestId('reply-staged-restore');
    await u.click(screen.getByTestId('reply-send'));
    await waitFor(() => expect(screen.queryByTestId('reply-staged-restore')).toBeNull());
    await waitFor(() => expect(document.querySelectorAll('[data-testid$="-previews"]').length).toBe(0));
    expect(cards().length).toBe(0);
  });

  it('the sender removes a card for everyone with Undo; a reader dismisses a card for themselves', async () => {
    await signIn('pm');
    await lpOn();
    const u = userEvent.setup();
    at();
    await screen.findByTestId('thread-title');
    await replyWith(u, `look ${LINK}`);
    await waitFor(() => expect(cards().length).toBeGreaterThan(0));
    // sender removes for everyone, then undoes
    const hideBtn = document.querySelector('[data-testid$="-preview-hide"]') as HTMLElement;
    await u.click(hideBtn);
    await waitFor(() => expect(cards().length).toBe(0));
    await u.click(await screen.findByRole('button', { name: /undo/i }));
    await waitFor(() => expect(cards().length).toBeGreaterThan(0));
    // the reader menu: dismiss for me (personal and silent)
    await u.click(document.querySelector('[data-testid$="-preview-menu"]') as HTMLElement);
    await u.click(document.querySelector('[data-testid$="-preview-dismiss"]') as HTMLElement);
    await waitFor(() => expect(cards().length).toBe(0));
  });

  it('the settings page: read-only without the right, an admin saves with a reason', async () => {
    await signIn('pm');
    renderApp(<Routes><Route path="/settings/connect/link-previews" element={<ConnectLinkPreviewsSettings />} /></Routes>, { route: '/settings/connect/link-previews' });
    await screen.findByTestId('page-connect-link-previews-settings');
    const toggle = screen.getByTestId('lp-set-enabled') as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    const u = userEvent.setup();
    await u.click(toggle);
    await u.click(screen.getByTestId('lp-set-save'));
    const dialog = await screen.findByTestId('lp-set-dialog');
    await u.type(within(dialog).getByTestId('lp-set-dialog-reason'), 'Turning on for the pilot');
    await u.click(within(dialog).getByTestId('lp-set-dialog-submit'));
    await waitFor(() => expect((screen.getByTestId('lp-set-enabled') as HTMLInputElement).checked).toBe(true));
  });

  it('the settings page is read-only without the admin right', async () => {
    await signIn('reviewer');
    renderApp(<Routes><Route path="/settings/connect/link-previews" element={<ConnectLinkPreviewsSettings />} /></Routes>, { route: '/settings/connect/link-previews' });
    await screen.findByTestId('page-connect-link-previews-settings');
    expect(screen.getByTestId('lp-set-readonly')).toBeInTheDocument();
    expect(screen.getByTestId('lp-set-enabled')).toBeDisabled();
  });
});
