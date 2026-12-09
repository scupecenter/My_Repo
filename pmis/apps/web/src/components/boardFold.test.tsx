import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { BoardGrid } from '@/components/Board';
import { renderApp, signIn } from '@/test/utils';

const columns = [{ key: 'a', name: 'Open', count: 1 }, { key: 'b', name: 'Done', count: 0 }];
const board = (extra = {}) => (
  <BoardGrid<{ id: string }> columns={columns} lanes={[{ key: 'all', name: 'All', count: 1 }]} showLanes={false} testid="bg" emptyTestid="bg-empty" label={(c) => c.name}
    cell={(c) => (c === 'a' ? { cards: [{ id: 'c1' }] } : undefined)} card={(c) => <span data-testid="card">{c.id}</span>} cardKey={(c) => c.id} {...extra} />
);

/** N-085: a column can be folded (kept on the device); totals and the + are options that are off by default. */
describe('Board extras', () => {
  beforeEach(() => localStorage.clear());
  it('folds a column and remembers it', async () => {
    await signIn('pm');
    renderApp(board({ foldKey: 't1' }));
    const u = userEvent.setup();
    expect(await screen.findByTestId('card')).toBeInTheDocument();
    await u.click(screen.getByTestId('board-col-fold-a'));
    await waitFor(() => expect(screen.queryByTestId('card')).toBeNull());
    expect(JSON.parse(localStorage.getItem('pmis.board.folded.t1') ?? '[]')).toEqual(['a']);
    await u.click(screen.getByTestId('board-col-fold-a'));
    expect(await screen.findByTestId('card')).toBeInTheDocument();
  });
  it('shows no total and no + while the options are off, and no fold without a key', async () => {
    await signIn('pm');
    renderApp(board({ totals: { a: 'Qty: 5' }, onAdd: () => undefined }));
    await screen.findByTestId('card');
    expect(screen.queryByTestId('board-col-total-a')).toBeNull();
    expect(screen.queryByTestId('board-col-add-a')).toBeNull();
    expect(screen.queryByTestId('board-col-fold-a')).toBeNull();
  });
});
