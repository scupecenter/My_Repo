import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { Comment, Me } from '@/api/types';
import { CommentsPanel } from '@/components/Comments';
import { renderApp, signIn } from '@/test/utils';

const mk = (id: string, authorId: string, createdMsAgo: number, over: Partial<Comment> = {}): Comment => ({
  id, author: { id: authorId, display_name: 'Author' }, body: `text ${id}`, is_rejection_note: false, mentions: [], reactions: [],
  created_at: new Date(Date.now() - createdMsAgo).toISOString(), ...over,
});

/** WF-07 (0.15.8032): the author edits a comment for 15 minutes and the earlier texts stay visible. The server is the judge of the window. */
describe('Comment edit', () => {
  it('offers Edit to the author inside 15 minutes only, saves the new text, and hides it for others and after the window', async () => {
    await signIn('pm');
    const meId = (await api.get<Me>('/me')).user.id;
    const u = userEvent.setup();
    const onEdit = vi.fn();
    renderApp(<CommentsPanel loaded pending={false} onSend={vi.fn()} onEdit={onEdit}
      items={[mk('c-1', meId, 60_000), mk('c-2', meId, 16 * 60_000), mk('c-3', 'someone-else', 60_000)]} />);
    await screen.findByTestId('comment-edit-c-1');
    expect(screen.queryByTestId('comment-edit-c-2')).toBeNull();
    expect(screen.queryByTestId('comment-edit-c-3')).toBeNull();
    await u.click(screen.getByTestId('comment-edit-c-1'));
    const input = screen.getByTestId('comment-edit-input-c-1');
    expect(screen.getByTestId('comment-edit-save-c-1')).toBeDisabled();
    await u.clear(input);
    await u.type(input, 'better text');
    await u.click(screen.getByTestId('comment-edit-save-c-1'));
    expect(onEdit).toHaveBeenCalledWith('c-1', 'better text');
  });

  it('shows an Edited chip that opens the earlier texts, oldest first', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<CommentsPanel loaded pending={false} onSend={vi.fn()}
      items={[mk('c-1', 'x', 1000, { edited_at: new Date().toISOString(), edit_history: [{ body: 'first draft', replaced_at: '2026-12-05T08:00:00Z' }, { body: 'second draft', replaced_at: '2026-12-05T08:01:00Z' }] })]} />);
    await u.click(screen.getByTestId('comment-edited-c-1'));
    const list = screen.getByTestId('comment-history-c-1');
    expect(list.textContent?.indexOf('first draft')).toBeLessThan(list.textContent?.indexOf('second draft') ?? -1);
  });
});
