import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { Comment } from '@/api/types';
import type { UiFeaturesSetting } from '@/api/uiFeatures';
import { CommentsPanel } from '@/components/Comments';
import { renderApp, signIn } from '@/test/utils';

const mk = (id: string, extra: Partial<Comment> = {}): Comment => ({ id, author: { id: 'u-1', display_name: 'Demo User 01' }, body: `body ${id}`, is_rejection_note: false, mentions: [], reactions: [], created_at: '2026-11-27T08:00:00Z', ...extra });
const done = { at: '2026-11-28T09:00:00Z', by: { id: 'u-2', display_name: 'Demo User 02' } };

describe('resolving a comment thread (N-062)', () => {
  it('shows a resolved thread collapsed, names who and when, and expands it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<CommentsPanel items={[mk('c-1', { resolved: done }), mk('c-2'), mk('r-1', { parent_id: 'c-1' })]} loaded pending={false} onSend={vi.fn()} onToggleResolved={vi.fn()} />);
    const line = screen.getByTestId('comment-collapsed-c-1');
    expect(line).toHaveTextContent('Demo User 02');
    expect(screen.queryByTestId('comment-c-1')).toBeNull();
    expect(screen.getByTestId('comment-c-2')).toBeInTheDocument();
    await u.click(screen.getByTestId('comment-expand-c-1'));
    expect(screen.getByTestId('comment-resolved-c-1')).toHaveTextContent('Demo User 02');
    await u.click(screen.getByTestId('comment-collapse-c-1'));
    expect(screen.getByTestId('comment-collapsed-c-1')).toBeInTheDocument();
  });

  it('filters to the open threads and counts them', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    renderApp(<CommentsPanel items={[mk('c-1', { resolved: done }), mk('c-2')]} loaded pending={false} onSend={vi.fn()} onToggleResolved={vi.fn()} />);
    expect(screen.getByTestId('comment-open-count')).toHaveTextContent('1 open of 2');
    await u.click(screen.getByTestId('comment-open-only'));
    expect(screen.queryByTestId('comment-collapsed-c-1')).toBeNull();
    expect(screen.getByTestId('comment-c-2')).toBeInTheDocument();
    await u.click(screen.getByTestId('comment-open-only'));
    expect(screen.getByTestId('comment-collapsed-c-1')).toBeInTheDocument();
  });

  it('keeps a thread open on screen right after the person resolves it', async () => {
    await signIn('pm');
    const u = userEvent.setup();
    const on = vi.fn();
    renderApp(<CommentsPanel items={[mk('c-1')]} loaded pending={false} onSend={vi.fn()} onToggleResolved={on} />);
    await u.click(screen.getByTestId('comment-resolve-c-1'));
    expect(on).toHaveBeenCalledWith('c-1', true);
    expect(screen.getByTestId('comment-c-1')).toBeInTheDocument();
  });

  it('follows the setting: no collapse, and open threads only', async () => {
    await signIn('pm');
    const cur = await api.get<UiFeaturesSetting>('/settings/ui-features');
    await api.post('/__mock/step-up');
    await api.put('/settings/ui-features', { version: cur.version, body: { sections: { comment_resolve: { collapse: false, open_only: true } }, reason: 'test' } });
    renderApp(<CommentsPanel items={[mk('c-1', { resolved: done }), mk('c-2')]} loaded pending={false} onSend={vi.fn()} onToggleResolved={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('comment-open-only')).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByTestId('comment-c-2')).toBeInTheDocument();
    expect(screen.queryByTestId('comment-c-1')).toBeNull();
    expect(screen.queryByTestId('comment-collapsed-c-1')).toBeNull();
  });
});
