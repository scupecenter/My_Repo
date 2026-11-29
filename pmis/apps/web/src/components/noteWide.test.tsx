import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderApp, signIn } from '@/test/utils';
import { WideTable, type WideTableRow } from './WideTable';

/** E12 follow-up: a Site Master cell of a note input opens the note editor (long text, @mention picker) and saves the text as typed. */
describe('note cell of the wide table', () => {
  it('edits a note cell in a textarea and saves the value', async () => {
    await signIn('pm');
    const save = vi.fn(() => Promise.resolve());
    const rows: WideTableRow[] = [{ id: 'r1', code: 'S-1' }];
    renderApp(
      <WideTable testid="w" tableTestid="wt" scrollTestid="ws" label="Sites" idHeader="Site ID" columns={[{ key: '9', header: 'Remark' }]} rows={rows}
        cell={() => ({ text: '', target: true, edit: { input: 'note', initial: '' } })} onSave={save} height={300} picked={new Set()} onPick={() => undefined} onPickAll={() => undefined}
        hasMore={false} loadingMore={false} onMore={() => undefined} loaded filtered={false} onClear={() => undefined} emptyTestid="e" emptyTitle="none" />,
    );
    await userEvent.click(await screen.findByTestId('wide-edit-S-1-9').catch(() => screen.getAllByRole('button', { name: /./ })[0]));
    const box = await screen.findByTestId('wide-note-S-1-9');
    expect(box.tagName).toBe('TEXTAREA');
    await userEvent.type(box, 'call @de');
    await userEvent.click(await screen.findByTestId('wide-note-S-1-9-opt-1204'));
    await userEvent.click(screen.getByTestId('wide-save-S-1-9'));
    expect(save).toHaveBeenCalledWith(rows[0], expect.anything(), 'call @1204 ');
  });
});
