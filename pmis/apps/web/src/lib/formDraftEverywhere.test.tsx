import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { getDraft } from '@/api/views';
import { MentionBox } from '@/components/Comments';
import { renderApp, signIn } from '@/test/utils';

function Box({ rec }: { rec: string }) {
  return <MentionBox draftId={`task.${rec}`} label="Comment" pending={false} onSend={() => undefined} />;
}

describe('E6 follow-up: the comment box keeps its text as a server draft (owner answer Q115)', () => {
  it('keeps what is typed per record on the server, offers it after a reload, restores it, and a send drops it', async () => {
    await signIn('engineer');
    const u = userEvent.setup();
    const a = renderApp(<Routes><Route path="*" element={<Box rec="t1" />} /></Routes>);
    await u.type(screen.getByTestId('comment-input'), 'hello');
    await waitFor(async () => expect((await getDraft('form.comment.task.t1'))?.payload).toEqual({ 'comment-input': 'hello' }), { timeout: 4000 });
    expect(JSON.stringify({ ...localStorage })).not.toContain('hello');
    a.unmount();
    const b = renderApp(<Routes><Route path="*" element={<Box rec="t2" />} /></Routes>);
    await screen.findByTestId('comment-input');
    expect(screen.queryByTestId('comment-box-draft')).toBeNull(); // another record: nothing offered
    b.unmount();
    renderApp(<Routes><Route path="*" element={<Box rec="t1" />} /></Routes>);
    expect(await screen.findByTestId('comment-box-draft')).toHaveTextContent('unsaved draft from');
    await u.click(await screen.findByTestId('comment-box-draft-restore'));
    expect(screen.getByTestId('comment-input')).toHaveValue('hello');
    await u.click(screen.getByTestId('comment-send'));
    await waitFor(async () => expect(await getDraft('form.comment.task.t1')).toBeNull());
  });
});
