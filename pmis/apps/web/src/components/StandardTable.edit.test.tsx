import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { StandardTable, type StdCol } from './StandardTable';

type Row = { id: string; name: string; on: boolean };

function Grid() {
  const [rows, setRows] = useState<Row[]>([{ id: 'a', name: 'Alpha', on: true }, { id: 'b', name: 'Beta', on: false }]);
  const set = (id: string, p: Partial<Row>) => setRows((l) => l.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const cols: StdCol<Row>[] = [
    { id: 'name', label: 'Name', w: 160, card: 'title', edit: true, text: (r) => r.name, cell: (r) => <input data-testid={`n-${r.id}`} value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} /> },
    { id: 'on', label: 'On', w: 80, edit: true, text: (r) => (r.on ? 'yes' : 'no'), cell: (r) => <input type="checkbox" data-testid={`o-${r.id}`} checked={r.on} onChange={(e) => set(r.id, { on: e.target.checked })} /> },
  ];
  return <StandardTable<Row> screen="edit-demo" testid="demo" cols={cols} rows={rows} rowId={(r) => r.id} noun="items" exportName="demo" />;
}

describe('StandardTable edit cells (TA-9)', () => {
  it('keeps the control mounted and focused while typing, and the cell is not cut to one line', async () => {
    renderApp(<Grid />);
    const input = await screen.findByTestId('n-a');
    await userEvent.click(input);
    await userEvent.type(input, 'XY');
    expect(screen.getByTestId('n-a')).toBe(input);
    expect(input).toHaveFocus();
    expect(input).toHaveValue('AlphaXY');
    expect(input.closest('[role="cell"]')?.className).not.toContain('truncate');
  });
  it('searches the current value of an edit cell', async () => {
    renderApp(<Grid />);
    await screen.findByTestId('n-a');
    await userEvent.type(screen.getByTestId('demo-search'), 'beta');
    expect(screen.queryByTestId('n-a')).toBeNull();
    expect(screen.getByTestId('n-b')).toBeInTheDocument();
  });
});
