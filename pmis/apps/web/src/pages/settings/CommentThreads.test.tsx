import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { Comment } from '@/api/types';
import { CommentsPanel } from '@/components/Comments';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

const REASON = 'Comment threads for the field teams';
const c = (id: string, over: Partial<Comment> = {}): Comment => ({ id, author: { id: 'u-1', display_name: 'Demo User 01' }, body: `body ${id}`, is_rejection_note: false, mentions: [], reactions: [], created_at: '2026-11-27T08:00:00Z', ...over });

/** Comment threads (N-062, 0833): a reply sits under its first comment; a comment can be about one field; the Settings switch turns both off. */
describe('Comment threads', () => {
  it('shows a reply under its first comment and sends parent_id from the reply box', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const onSend = vi.fn();
    renderApp(<CommentsPanel items={[c('c-1'), c('c-2', { parent_id: 'c-1' })]} loaded pending={false} onSend={onSend} />);
    expect(within(screen.getByTestId('comment-replies-c-1')).getByTestId('comment-c-2')).toBeInTheDocument();
    await u.click(screen.getByTestId('comment-reply-c-1'));
    await u.type(screen.getByTestId('comment-input-reply-c-1'), 'answer');
    await u.click(screen.getByTestId('comment-send-reply-c-1'));
    expect(onSend).toHaveBeenCalledWith('answer', [], { parent_id: 'c-1' });
  });

  it('sends cell_key from the About select', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const onSend = vi.fn();
    renderApp(<CommentsPanel items={[]} loaded pending={false} onSend={onSend} cells={[{ key: 'due_date', label: 'Due date' }]} />);
    await u.click(await screen.findByTestId('comment-cell'));
    await u.click(await screen.findByTestId('comment-cell-opt-due_date'));
    await u.type(screen.getByTestId('comment-input'), 'why moved');
    await u.click(screen.getByTestId('comment-send'));
    expect(onSend).toHaveBeenCalledWith('why moved', [], { cell_key: 'due_date' });
  });

  it('the settings section turns it off with a reason and the panel then hides reply and About', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const { unmount } = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/threads' });
    await screen.findByTestId('page-comment-threads');
    expect(screen.getByTestId('threads-save')).toBeDisabled();
    await u.click(screen.getByTestId('threads-enabled'));
    await u.click(screen.getByTestId('threads-save'));
    await u.type(await screen.findByTestId('threads-dialog-reason'), REASON);
    await u.click(screen.getByTestId('threads-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ enabled: boolean }>('/settings/comment-threads')).enabled).toBe(false));
    unmount();
    renderApp(<CommentsPanel items={[c('c-1')]} loaded pending={false} onSend={vi.fn()} cells={[{ key: 'due_date', label: 'Due date' }]} />);
    await waitFor(() => expect(screen.queryByTestId('comment-reply-c-1')).toBeNull());
    expect(screen.queryByTestId('comment-cell')).toBeNull();
  });
});
