import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HeaderRow, type TableApi } from './TableKit';
import { dragTo } from '@/test/dnd';

/** MO-4: a column header is moved with the shared drag layer; a pinned column is neither picked up nor a drop target. */
const mk = (drop: (a: string, b: string) => void) => ({
  cols: [{ id: 'a', px: 100, pinned: true }, { id: 'b', px: 100 }, { id: 'c', px: 100 }],
  drop, resize: () => undefined, autoSize: () => undefined,
}) as unknown as TableApi;

describe('TableKit header drag (MO-4)', () => {
  it('reorders a column by dropping its header on another', async () => {
    const drop = vi.fn();
    render(<HeaderRow api={mk(drop)} label={(id) => id} colTestId={(id) => `h-${id}`} />);
    await dragTo(screen.getByTestId('col-grip-b'), screen.getByTestId('h-c'));
    expect(drop).toHaveBeenCalledWith('b', 'c');
  });
  it('does not drop onto a pinned column and does not pick one up', async () => {
    const drop = vi.fn();
    render(<HeaderRow api={mk(drop)} label={(id) => id} colTestId={(id) => `h-${id}`} />);
    await dragTo(screen.getByTestId('col-grip-b'), screen.getByTestId('h-a'));
    await dragTo(screen.getByTestId('col-grip-a'), screen.getByTestId('h-c'));
    expect(drop).not.toHaveBeenCalled();
  });
});
