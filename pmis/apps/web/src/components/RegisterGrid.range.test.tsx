import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@/i18n';
import type { RegisterRecord } from '@/api/types';
import { RegisterGrid } from './RegisterGrid';

const recs = (n: number) => Array.from({ length: n }, (_, i) => ({
  id: `r${i + 1}`,
  state: 'draft',
  data: { name: `N${i + 1}`, amount: (i + 1) * 10 },
  version: 1,
  allowed_actions: ['edit'],
}) as unknown as RegisterRecord);

const columns = [
  { id: 'f:name', label: 'Name', type: 'text' },
  { id: 'f:amount', label: 'Amount', type: 'number' },
];
const cellText = (cid: string, r: RegisterRecord) => {
  if (cid === 'f:name') return String((r.data as Record<string, unknown>).name ?? '');
  if (cid === 'f:amount') return String((r.data as Record<string, unknown>).amount ?? '');
  return '';
};

const setup = (n = 3) => {
  const onWriteCells = vi.fn(async () => ({ done: 1, skipped: 0 }));
  const onStartEdit = vi.fn();
  const onOpen = vi.fn();
  render(
    <RegisterGrid
      columns={columns}
      rows={recs(n)}
      cell={(c, r) => cellText(c, r)}
      cellText={cellText}
      rangeEdit
      onWriteCells={onWriteCells}
      onStartEdit={onStartEdit}
      onOpen={onOpen}
      canEdit={() => true}
    />,
  );
  return { onWriteCells, onStartEdit, onOpen };
};

const cellEl = (rowId: string, col: string) =>
  document.querySelector(`[data-testid="reg-grid-row-${rowId}"] [data-col="${col}"]`) as HTMLElement;

/** C3-6: the grid's range selection, copy, fill-down, cut, keyboard navigation and totals row. */
describe('RegisterGrid phase 2 (range editing)', () => {
  it('a click selects one cell and the status bar and live region announce the loaded rows only', () => {
    setup();
    fireEvent.mouseDown(cellEl('r1', 'f:name'));
    expect(screen.getByTestId('register-grid-selection')).toBeInTheDocument();
    expect(screen.getByTestId('register-grid-announce').textContent).toMatch(/1.*1.*1.*3/);
    expect(cellEl('r1', 'f:name').getAttribute('data-selected')).toBe('true');
    expect(cellEl('r2', 'f:name').getAttribute('data-selected')).toBeNull();
  });

  it('Shift+ArrowDown extends the selection and Ctrl+D fills the top value down', async () => {
    const { onWriteCells } = setup();
    fireEvent.mouseDown(cellEl('r1', 'f:name'));
    fireEvent.keyDown(cellEl('r1', 'f:name'), { key: 'ArrowDown', shiftKey: true });
    expect(screen.getByTestId('register-grid-announce').textContent).toMatch(/2.*1.*2.*3/);
    fireEvent.keyDown(cellEl('r2', 'f:name'), { key: 'd', ctrlKey: true });
    await waitFor(() => expect(onWriteCells).toHaveBeenCalled());
    expect(onWriteCells).toHaveBeenCalledWith([{ rowId: 'r2', col: 'f:name', value: 'N1' }], 'fill_down');
    await screen.findByTestId('register-grid-range-note');
  });

  it('Ctrl+C copies the selected rectangle as TSV', () => {
    setup();
    fireEvent.mouseDown(cellEl('r1', 'f:name'));
    fireEvent.keyDown(cellEl('r1', 'f:name'), { key: 'ArrowDown', shiftKey: true });
    const setData = vi.fn();
    fireEvent.copy(screen.getByTestId('register-grid'), {
      clipboardData: { setData, getData: () => '' },
    });
    expect(setData).toHaveBeenCalledWith('text/plain', 'N1\nN2');
  });

  it('the cut button copies the range and clears its writable cells', async () => {
    const { onWriteCells } = setup();
    const writeText = vi.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    fireEvent.mouseDown(cellEl('r1', 'f:amount'));
    fireEvent.click(screen.getByTestId('register-grid-cut'));
    await waitFor(() => expect(onWriteCells).toHaveBeenCalled());
    expect(writeText).toHaveBeenCalledWith('10');
    expect(onWriteCells).toHaveBeenCalledWith([{ rowId: 'r1', col: 'f:amount', value: null }], 'cut');
  });

  it('F2 starts the editor on the focused cell and Enter opens the record', () => {
    const { onStartEdit, onOpen } = setup();
    fireEvent.mouseDown(cellEl('r2', 'f:amount'));
    fireEvent.keyDown(cellEl('r2', 'f:amount'), { key: 'F2' });
    expect(onStartEdit).toHaveBeenCalledWith('r2', 'f:amount');
    fireEvent.keyDown(cellEl('r2', 'f:amount'), { key: 'Enter' });
    expect(onOpen).toHaveBeenCalledWith('r2');
  });

  it('Escape clears the selection', () => {
    setup();
    fireEvent.mouseDown(cellEl('r1', 'f:name'));
    expect(screen.getByTestId('register-grid-selection')).toBeInTheDocument();
    fireEvent.keyDown(cellEl('r1', 'f:name'), { key: 'Escape' });
    expect(screen.queryByTestId('register-grid-selection')).toBeNull();
  });

  it('the totals row shows the sum of the numeric column over the loaded rows', () => {
    setup();
    expect(screen.getByTestId('register-grid-totals')).toBeInTheDocument();
    expect(screen.getByTestId('wide-totals-value-f:amount').textContent).toBe('60');
  });
});
