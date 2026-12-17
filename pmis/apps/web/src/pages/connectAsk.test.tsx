/* Ask assistant (8080): OFF by default (no top-bar entry, the settings page shows the closed door); the settings
 * door turns it on with a reason; the ask flow queues a question (waiting skeleton, follow-ups keep the
 * conversation); each conversation deletes; an answer renders its citation chips and shares into a Connect thread;
 * a question outside the asker's View shows the no-access line. The engine (N-140) answers asynchronously, so the
 * tests seed the answer row the callback would write. */
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { API_BASE, api } from '@/api/client';
import { AskButton } from '@/components/AskPanel';
import { uid } from '@/mocks/ids';
import { O } from '@/mocks/orgState';
import { server } from '@/mocks/server';
import { renderApp, signIn } from '@/test/utils';
import { ConnectAskSettings } from './settings/ConnectAskSettings';

const askSet = async (value: Record<string, unknown>) => {
  await api.post('/__mock/step-up');
  const cur = await (await fetch(`${API_BASE}/settings/connect-ask`, { credentials: 'include' })).json() as { version: number };
  const put = await fetch(`${API_BASE}/settings/connect-ask`, {
    method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json', 'If-Match': String(cur.version) },
    body: JSON.stringify({ reason: 'The test sets Ask', value }),
  });
  expect(put.status).toBe(200);
  const curAsk = await api.get<{ version: number }>('/settings/ask-features');
  await api.put('/settings/ask-features', { version: curAsk.version, body: { enabled: true, reason: 'The test sets Ask' } });
};

const openPanel = async () => {
  const u = userEvent.setup();
  renderApp(<AskButton />);
  await u.click(await screen.findByTestId('topbar-ask'));
  await screen.findByTestId('ask-panel');
  await u.click(await screen.findByTestId('ask-tab-conversations'));
  return u;
};

describe('Connect Ask assistant', () => {
  it('off by default: no top-bar Ask and the settings page shows the closed door', async () => {
    await signIn('pm');
    renderApp(<AskButton />);
    await waitFor(() => expect(screen.queryByTestId('topbar-ask')).toBeNull()); // after the features read, still nothing
    renderApp(<ConnectAskSettings />);
    const page = await screen.findByTestId('page-connect-ask-settings');
    expect(within(page).getByTestId('ask-set-enabled')).not.toBeChecked();
  });

  it('the settings door: turn it on with a reason; the features read opens', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up'); // the dialog's save rides the stepped-up session
    const u = userEvent.setup();
    renderApp(<ConnectAskSettings />);
    const page = await screen.findByTestId('page-connect-ask-settings');
    await u.click(within(page).getByTestId('ask-set-enabled'));
    fireEvent.change(within(page).getByTestId('ask-set-cap'), { target: { value: '25' } }); // a number input ignores clear+type once the guard drops the empty value
    await u.click(within(page).getByTestId('ask-set-save'));
    const dialog = await screen.findByTestId('ask-set-dialog');
    await u.type(within(dialog).getByTestId('ask-set-dialog-reason'), 'Turning Ask on for the test');
    await u.click(within(dialog).getByTestId('ask-set-dialog-submit'));
    await waitFor(() => expect(screen.queryByTestId('ask-set-dialog')).toBeNull());
    const f = await (await fetch(`${API_BASE}/connect/ask/features`, { credentials: 'include' })).json() as { enabled: boolean; daily_questions_per_user: number };
    expect(f.enabled).toBe(true);
    expect(f.daily_questions_per_user).toBe(25);
  });

  it('the ask flow: a new conversation queues the question (waiting skeleton), follow-ups stay, delete cleans up', async () => {
    await signIn('pm');
    await askSet({ enabled: true });
    const u = await openPanel();
    await screen.findByTestId('ask-list-empty'); // no conversations yet
    await u.click(screen.getByTestId('ask-new'));
    await u.type(await screen.findByTestId('ask-input'), 'Which acceptance tests failed this week?');
    await u.click(screen.getByTestId('ask-send'));
    const msgs = O().askMessages;
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.role).toBe('question');
    expect(await screen.findByTestId(`ask-msg-question-${msgs[0]!.id}`)).toBeInTheDocument();
    expect(await screen.findByTestId('ask-waiting')).toBeInTheDocument(); // the engine answers asynchronously
    const tid = msgs[0]!.thread_id;
    // the follow-up keeps the same conversation
    await u.type(screen.getByTestId('ask-input'), 'Only Tripoli North');
    await u.click(screen.getByTestId('ask-send'));
    await waitFor(() => expect(O().askMessages).toHaveLength(2));
    expect(O().askMessages[1]!.thread_id).toBe(tid);
    // back to the list: one conversation titled by its first question, and the trash deletes it
    await u.click(screen.getByTestId('ask-back'));
    await u.click(await screen.findByTestId(`ask-thread-del-${tid}`));
    await screen.findByTestId('ask-list-empty');
    expect(O().askMessages).toHaveLength(0);
  });

  it('a question outside the asker View shows the no-access line and keeps the text', async () => {
    await signIn('pm');
    await askSet({ enabled: true });
    server.use(http.post(`${API_BASE}/connect/ask/questions`, () =>
      HttpResponse.json({ type: 'about:blank', title: 'Forbidden', status: 403, code: 'action_forbidden', detail: 'you do not have View on this data' }, { status: 403 })));
    const u = await openPanel();
    await u.click(screen.getByTestId('ask-new'));
    await u.type(await screen.findByTestId('ask-input'), 'Show salaries');
    await u.click(screen.getByTestId('ask-send'));
    expect(await screen.findByTestId('ask-no-access')).toBeInTheDocument();
    expect(screen.getByTestId('ask-input')).toHaveValue('Show salaries');
  });

  it('an answer shows its citation chips and shares, citations attached, into a Connect thread', async () => {
    await signIn('pm');
    await askSet({ enabled: true });
    const me = uid('1001');
    const tid = crypto.randomUUID(), qid = crypto.randomUUID(), aid = crypto.randomUUID(), at = new Date().toISOString(), at2 = new Date(Date.now() + 1000).toISOString();
    O().askThreads.push({ id: tid, user_id: me, title: 'Failures this week', created_at: at, last_message_at: at });
    O().askMessages.push(
      { id: qid, thread_id: tid, role: 'question', body: 'Which acceptance tests failed this week?', citations: [], created_at: at },
      { id: aid, thread_id: tid, role: 'answer', body: 'Two acceptance tests failed this week.',
        citations: [{ href: '/registers/acceptance_tests/abc', label: 'AT-1042' }, { href: '/registers/acceptance_tests/def', label: 'AT-1051' }], created_at: at2 });
    const u = await openPanel();
    await u.click(await screen.findByTestId(`ask-thread-${tid}`));
    await screen.findByTestId(`ask-msg-answer-${aid}`);
    expect(screen.getByTestId(`ask-cite-${aid}-0`)).toHaveAttribute('href', '/registers/acceptance_tests/abc');
    expect(screen.getByTestId(`ask-cite-${aid}-1`)).toHaveAttribute('href', '/registers/acceptance_tests/def');
    expect(screen.queryByTestId('ask-waiting')).toBeNull(); // the last word is the answer
    await u.click(screen.getByTestId(`ask-share-${aid}`));
    const picker = await screen.findByTestId('ask-share-picker');
    const target = picker.querySelector('[data-testid^="ask-share-target-"]') as HTMLElement;
    const targetId = target.getAttribute('data-testid')!.replace('ask-share-target-', '');
    await u.click(target);
    expect(await screen.findByTestId('ask-share-done')).toHaveAttribute('href', `/connect/chat/${targetId}`);
    const th = O().threads.find((t) => t.id === targetId)!;
    const reply = th.replies[th.replies.length - 1]!;
    expect(reply.body).toContain('Two acceptance tests failed this week.');
    expect(reply.body).toContain('- AT-1042: /registers/acceptance_tests/abc');
  });
});
