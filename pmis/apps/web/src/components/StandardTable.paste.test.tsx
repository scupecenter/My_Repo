import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { renderApp } from '@/test/utils';
import { StandardTable, type StdCol } from './StandardTable';

type Row = { id: string; name: string; qty: number; on: boolean };

function Grid({ readOnlyB = false }: { readOnlyB?: boolean }) {
  const [rows, setRows] = useState<Row[]>([
    { id: 'a', name: 'Alpha', qty: 1, on: true }, { id: 'b', name: 'Beta', qty: 2, on: false }, { id: 'c', name: 'Gamma', qty: 3, on: false },
  ]);
  const set = (id: string, p: Partial<Row>) => setRows((l) => l.map((r) => (r.id === id ? { ...r, ...p } : r)));
  const cols: StdCol<Row>[] = [
    { id: 'name', label: 'Name', w: 160, card: 'title', edit: true, paste: (r) => ({ edit: readOnlyB && r.id === 'b' ? null : { input: 'text', initial: r.name }, save: (v) => set(r.id, { name: String(v) }) }), text: (r) => r.name, cell: (r) => <input data-testid={`n-${r.id}`} value={r.name} onChange={(e) => set(r.id, { name: e.target.value })} /> },
    { id: 'qty', label: 'Qty', w: 80, edit: true, paste: (r) => ({ edit: { input: 'number', initial: String(r.qty) }, save: (v) => set(r.id, { qty: Number(v) }) }), text: (r) => String(r.qty), cell: (r) => <input data-testid={`q-${r.id}`} value={r.qty} onChange={(e) => set(r.id, { qty: Number(e.target.value) })} /> },
  ];
  return <StandardTable<Row> screen="paste-demo" testid="demo" cols={cols} rows={rows} rowId={(r) => r.id} noun="items" exportName="demo" />;
}
const paste = (el: HTMLElement, text: string) => fireEvent.paste(el, { clipboardData: { getData: () => text } });

describe('StandardTable paste and fill down (R3-4)', () => {
  it('previews a pasted range, writes only after Apply, and refuses a bad number', async () => {
    renderApp(<Grid />);
    const a = await screen.findByTestId('n-a');
    paste(a, 'One\t10\nTwo\tx');
    expect(await screen.findByTestId('demo-paste-preview')).toBeInTheDocument();
    expect(a).toHaveValue('Alpha');
    expect(screen.getByTestId('demo-paste-item-1-qty')).toHaveAttribute('data-ok', 'false');
    await userEvent.click(screen.getByTestId('demo-paste-apply'));
    await waitFor(() => expect(screen.queryByTestId('demo-paste-preview')).toBeNull());
    expect(screen.getByTestId('n-a')).toHaveValue('One');
    expect(screen.getByTestId('q-a')).toHaveValue('10');
    expect(screen.getByTestId('n-b')).toHaveValue('Two');
    expect(screen.getByTestId('q-b')).toHaveValue('2');
  });
  it('one pasted value goes to the control as usual, a cell that cannot be edited is not written', async () => {
    renderApp(<Grid readOnlyB />);
    const a = await screen.findByTestId('n-a');
    paste(a, 'Solo');
    expect(screen.queryByTestId('demo-paste-preview')).toBeNull();
    paste(a, 'P\nQ');
    expect(await screen.findByTestId('demo-paste-item-1-name')).toHaveAttribute('data-ok', 'false');
    await userEvent.click(screen.getByTestId('demo-paste-apply'));
    await waitFor(() => expect(screen.getByTestId('n-a')).toHaveValue('P'));
    expect(screen.getByTestId('n-b')).toHaveValue('Beta');
  });
  it('Ctrl+D fills the cell from the row above after a preview', async () => {
    renderApp(<Grid />);
    const b = await screen.findByTestId('n-b');
    fireEvent.keyDown(b, { key: 'd', ctrlKey: true });
    await userEvent.click(await screen.findByTestId('demo-paste-apply'));
    await waitFor(() => expect(screen.getByTestId('n-b')).toHaveValue('Alpha'));
  });
  it('a multi-select column reads a comma list through its own check and refuses an unknown value', async () => {
    const KNOWN = ['a', 'b', 'c'];
    function Multi() {
      const [v, setV] = useState<Record<string, string[]>>({ x: ['a'], y: [] });
      const cols: StdCol<{ id: string }>[] = [
        { id: 't', label: 'T', w: 100, card: 'title', edit: true, text: (r) => v[r.id]!.join(', '),
          paste: (r) => ({ edit: { input: 'text', initial: v[r.id]!.join(', ') }, check: (raw) => { const w = raw.split(/[,;]/).map((q) => q.trim()).filter(Boolean); return w.every((q) => KNOWN.includes(q)) ? { ok: true, value: KNOWN.filter((k) => w.includes(k)).join(', ') } : { ok: false }; }, save: (val) => setV((o) => ({ ...o, [r.id]: String(val) === '' ? [] : String(val).split(', ') })) }),
          cell: (r) => <input data-testid={`m-${r.id}`} readOnly value={v[r.id]!.join(', ')} /> },
      ];
      return <StandardTable<{ id: string }> screen="multi-demo" testid="mul" cols={cols} rows={[{ id: 'x' }, { id: 'y' }]} rowId={(r) => r.id} noun="items" exportName="m" />;
    }
    renderApp(<Multi />);
    paste(await screen.findByTestId('m-x'), 'c;a\nzz');
    expect(await screen.findByTestId('mul-paste-item-1-t')).toHaveAttribute('data-ok', 'false');
    await userEvent.click(screen.getByTestId('mul-paste-apply'));
    await waitFor(() => expect(screen.getByTestId('m-x')).toHaveValue('a, c'));
    expect(screen.getByTestId('m-y')).toHaveValue('');
  });
});
