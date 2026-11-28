import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { signIn, renderApp } from '@/test/utils';
import { splitMentions } from '@/lib/x';
import { MentionBox } from './Comments';

describe('mention a group', () => {
  it('shows the chip of a group token as one mention', () => {
    expect(splitMentions('ping @group:site-teams and @1204 now').filter((p) => p.token).map((p) => p.text)).toEqual(['@group:site-teams', '@1204']);
  });
  it('offers the writer\'s own groups after "@" and writes the group token', async () => {
    await signIn('pm');
    const send = vi.fn();
    renderApp(<MentionBox label="Comment" pending={false} onSend={send} />);
    const user = userEvent.setup();
    await user.type(screen.getByTestId('comment-input'), 'hello @site');
    await user.click(await screen.findByTestId('mention-group-site-teams'));
    expect((screen.getByTestId('comment-input') as HTMLInputElement).value).toBe('hello @group:site-teams ');
    await user.click(screen.getByTestId('comment-send'));
    expect(send).toHaveBeenCalledWith('hello @group:site-teams', []);
  });
});
