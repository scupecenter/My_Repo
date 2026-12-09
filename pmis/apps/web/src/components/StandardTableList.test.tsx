import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@/i18n';
import { StandardTable, type StdCol } from './StandardTable';
import { useTablePrefs } from './TableKit';

type R = { id: string; name: string; tmp?: boolean };
const ROWS: R[] = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }, { id: 'c', name: 'New', tmp: true }];
const COLS: StdCol<R>[] = [
  { id: 'rowno', label: '#', w: 40, text: () => '', action: true, cell: (_r, i) => <span data-testid="no">{i + 1}</span> },
  { id: 'name', label: 'Name', w: 120, text: (r) => r.name, cell: (r) => r.name },
];

function Harness({ onOpen, onKey }: { onOpen: (id: string) => void; onKey: (id: string, k: string) => void }) {
  const tbl = useTablePrefs('std-list-test', COLS.map((c) => ({ id: c.id, w: c.w })));
  const [picked, setPicked] = useState<Set<string>>(new Set());
  return (
    <StandardTable<R> screen="std-list-test" testid="std-list" exportName="x" cols={COLS} rows={ROWS} rowId={(r) => r.id}
      list={{
        table: tbl, cardTestId: 'card', scrollTestId: 'scroll', listTestId: 'list',
        select: {
          head: { checked: picked.size === 2, indeterminate: picked.size > 0, onChange: () => setPicked(new Set(['a', 'b'])), label: 'all', testid: 'sel-all' },
          checked: (r) => picked.has(r.id), onChange: (r) => setPicked(new Set([...picked, r.id])),
          label: (r) => `pick ${r.name}`, testid: (r) => `sel-${r.id}`, hidden: (r) => !!r.tmp,
        },
        rowProps: (r) => ({ attrs: { 'data-testid': `row-${r.id}`, 'data-state': 'open' }, current: picked.has(r.id), onClick: () => onOpen(r.id), onKeyDown: (e) => onKey(r.id, e.key) }),
        cellProps: (cid, r) => ({ attrs: { 'data-fmt': cid === 'name' && r.id === 'b' ? 'warn' : undefined } }),
        footer: <div data-testid="foot">footer</div>,
      }} />
  );
}

describe('StandardTable list mode (the register list)', () => {
  it('renders the card, the scroll box and the list roles, one row per record, a select box except on a draft row, the screen row attributes, the cell format attribute and the footer', () => {
    const onOpen = vi.fn(), onKey = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><Harness onOpen={onOpen} onKey={onKey} /></QueryClientProvider>);
    expect(screen.getByTestId('card')).toBeInTheDocument();
    expect(screen.getByTestId('scroll')).toBeInTheDocument();
    expect(screen.getByTestId('list')).toHaveAttribute('role', 'list');
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByTestId('row-a')).toHaveAttribute('data-state', 'open');
    expect(screen.getAllByTestId('no').map((x) => x.textContent)).toEqual(['1', '2', '3']);
    expect(screen.getByTestId('sel-a')).toBeInTheDocument();
    expect(screen.queryByTestId('sel-c')).toBeNull();
    expect(screen.getByTestId('row-b').querySelector('[data-col="name"]')).toHaveAttribute('data-fmt', 'warn');
    expect(screen.getByTestId('foot')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('row-a'));
    expect(onOpen).toHaveBeenCalledWith('a');
    fireEvent.keyDown(screen.getByTestId('row-b'), { key: ' ' });
    expect(onKey).toHaveBeenCalledWith('b', ' ');
    fireEvent.click(screen.getByTestId('sel-all'));
    expect(screen.getByTestId('row-a')).toHaveAttribute('aria-current', 'true');
  });
});
