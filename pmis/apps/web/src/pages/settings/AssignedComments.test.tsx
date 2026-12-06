import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { Comment } from '@/api/types';
import { AssignedCommentsCard } from '@/components/AssignedCommentsCard';
import { CommentsPanel } from '@/components/Comments';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

const REASON = 'Assigned comments for the site teams';
const c = (id: string, over: Partial<Comment> = {}): Comment => ({ id, author: { id: 'u-1', display_name: 'Demo User 01' }, body: `body ${id}`, is_rejection_note: false, mentions: [], reactions: [], created_at: '2026-12-01T08:00:00Z', ...over }) as Comment;

/** Assigned comments (FT-38, 4286): the assignment chip with done and unassign, the assign box on a new comment, the my-assigned card, and the Settings switch. */
describe('Assigned comments', () => {
  it('shows the assignment chip with done and unassign', async () => {
    await signIn('pm');
    const a = { assignee: { id: 'u-2', display_name: 'Demo User 02' }, assigned_by: null, due_on: '2026-12-10', done_at: null };
    renderApp(<CommentsPanel items={[c('c-1', { assignment: a })]} loaded pending={false} onSend={vi.fn()} />);
    expect(screen.getByTestId('comment-assignment-c-1')).toHaveTextContent('Demo User 02');
    expect(screen.getByTestId('comment-assignment-done-c-1')).toBeInTheDocument();
    expect(screen.getByTestId('comment-unassign-c-1')).toBeInTheDocument();
  });

  it('offers Assign on an unassigned comment', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<CommentsPanel items={[c('c-1')]} loaded pending={false} onSend={vi.fn()} />);
    await u.click(await screen.findByTestId('comment-assign-c-1'));
    expect(screen.getByTestId('comment-assign-form-c-1')).toBeInTheDocument();
    expect(screen.getByTestId('comment-assign-save-c-1')).toBeDisabled();
  });

  it('the my-assigned card is hidden when there is nothing to show', async () => {
    await signIn('pm');
    renderApp(<AssignedCommentsCard />);
    await waitFor(async () => expect((await api.get<{ items: unknown[] }>('/assigned-comments', { query: { scope: 'mine', status: 'open' } })).items).toHaveLength(0));
    expect(screen.queryByTestId('assigned-comments-card')).toBeNull();
  });

  it('the settings section turns it off with a reason and the panel then hides Assign', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const { unmount } = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/alerts/assigned' });
    await screen.findByTestId('page-assigned-comments');
    expect(screen.getByTestId('assigned-save')).toBeDisabled();
    await u.click(screen.getByTestId('assigned-enabled'));
    await u.click(screen.getByTestId('assigned-save'));
    await u.type(await screen.findByTestId('assigned-dialog-reason'), REASON);
    await u.click(screen.getByTestId('assigned-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ enabled: boolean }>('/settings/comments/assigned')).enabled).toBe(false));
    unmount();
    renderApp(<CommentsPanel items={[c('c-1')]} loaded pending={false} onSend={vi.fn()} />);
    await waitFor(() => expect(screen.queryByTestId('comment-assign-c-1')).toBeNull());
    expect(screen.queryByTestId('comment-new-assign')).toBeNull();
  });
});
