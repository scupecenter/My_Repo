import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { Comment, Session } from '@/api/types';
import { CommentsPanel } from '@/components/Comments';
import { renderApp, signIn } from '@/test/utils';
import { SettingsRoutes } from './Settings';

const REASON = 'Story rules WF-03 and WF-07';

/** Task options (5157, AUD-WF-03 and AUD-WF-07): both off by default; Settings turns the comment edit window on; the author then sees Edit on a fresh own comment only. */
describe('Task options', () => {
  it('starts off, saves the edit window with a reason, and the panel then offers Edit on an own fresh comment only', async () => {
    await signIn('pm');
    await api.post('/__mock/step-up');
    const u = userEvent.setup();
    const { unmount } = renderApp(<Routes><Route path="/admin/settings/*" element={<SettingsRoutes />} /></Routes>, { route: '/admin/settings/workflow/task-options' });
    await screen.findByTestId('page-task-options');
    expect(screen.getByTestId('taskopts-d6')).not.toBeChecked();
    expect(screen.getByTestId('taskopts-minutes')).toHaveValue(0);
    expect(screen.getByTestId('taskopts-save')).toBeDisabled();
    await u.clear(screen.getByTestId('taskopts-minutes'));
    await u.type(screen.getByTestId('taskopts-minutes'), '15');
    await u.click(screen.getByTestId('taskopts-save'));
    await u.type(await screen.findByTestId('taskopts-dialog-reason'), REASON);
    await u.click(screen.getByTestId('taskopts-dialog-submit'));
    await waitFor(async () => expect((await api.get<{ comment_edit_minutes: number }>('/settings/task-options')).comment_edit_minutes).toBe(15));
    unmount();

    const me = (await api.get<Session>('/auth/session')).user!;
    const mk = (id: string, authorId: string, over: Partial<Comment> = {}): Comment => ({ id, author: { id: authorId, display_name: 'X' }, body: `body ${id}`, is_rejection_note: false, mentions: [], reactions: [], created_at: new Date().toISOString(), ...over });
    const onEdit = vi.fn();
    renderApp(<CommentsPanel items={[mk('c-1', me.id), mk('c-2', 'someone-else'), mk('c-3', me.id, { created_at: '2020-01-01T00:00:00Z' }), mk('c-4', me.id, { is_rejection_note: true })]} loaded pending={false} onSend={vi.fn()} onEdit={onEdit} />);
    await screen.findByTestId('comment-edit-c-1');
    expect(screen.queryByTestId('comment-edit-c-2')).toBeNull(); // not the author
    expect(screen.queryByTestId('comment-edit-c-3')).toBeNull(); // outside the window
    expect(screen.queryByTestId('comment-edit-c-4')).toBeNull(); // a rejection note
    await u.click(screen.getByTestId('comment-edit-c-1'));
    await u.clear(screen.getByTestId('comment-edit-text-c-1'));
    await u.type(screen.getByTestId('comment-edit-text-c-1'), 'new wording');
    await u.click(screen.getByTestId('comment-edit-save-c-1'));
    expect(onEdit).toHaveBeenCalledWith('c-1', 'new wording');
  });
});
