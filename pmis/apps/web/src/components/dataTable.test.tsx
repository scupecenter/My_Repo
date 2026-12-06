import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DataTable } from './DataTable';

describe('DataTable (E14)', () => {
  it('renders the header, one row per item, and the classes and attributes it is given', () => {
    render(<DataTable testid="t" bodyTestId="b" headClass="hc" rowClass="rc" tdClass="p-2" rows={[{ id: 'a', n: 1 }, { id: 'b', n: 2 }]} rowKey={(r) => r.id} rowTestId={(r) => `row-${r.id}`} rowAttrs={(r) => ({ 'data-n': String(r.n) })}
      cols={[{ id: 'id', head: 'Id', cell: (r) => r.id }, { id: 'n', head: 'N', td: 'text-end', tdAttrs: () => ({ dir: 'ltr' }), cell: (r) => r.n }]} />);
    expect(screen.getByTestId('t').tagName).toBe('TABLE');
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Id', 'N']);
    expect(screen.getByTestId('row-b')).toHaveAttribute('data-n', '2');
    expect(screen.getByTestId('row-a').className).toBe('rc');
    const cell = screen.getByTestId('row-a').querySelectorAll('td')[1]!;
    expect(cell.className).toBe('p-2 text-end');
    expect(cell).toHaveAttribute('dir', 'ltr');
  });
});

describe('DataTable (SL-11 batch 15 props)', () => {
  const rows = [{ id: 'a', g: 'G1' }, { id: 'b', g: 'G1' }, { id: 'c', g: 'G2' }];
  const cols = [{ id: 'id', head: 'Id', cell: (r: { id: string }) => r.id }];
  it('draws a group heading above an item only when before returns one', () => {
    render(<DataTable rows={rows} rowKey={(r) => r.id} rowTestId={(r) => `row-${r.id}`} cols={cols}
      before={(r, i) => (i === 0 || rows[i - 1]!.g !== r.g ? <tr data-testid={`head-${r.g}`}><td>{r.g}</td></tr> : null)} />);
    expect(screen.getByTestId('head-G1')).toBeInTheDocument();
    expect(screen.getByTestId('head-G2')).toBeInTheDocument();
    expect(screen.getAllByRole('row').filter((r) => r.getAttribute('data-testid')?.startsWith('head-'))).toHaveLength(2);
  });
  it('takes rowClass as a function of the row', () => {
    render(<DataTable rows={rows} rowKey={(r) => r.id} rowTestId={(r) => `row-${r.id}`} cols={cols} rowClass={(r) => (r.id === 'b' ? 'picked' : 'plain')} />);
    expect(screen.getByTestId('row-b').className).toBe('picked');
    expect(screen.getByTestId('row-a').className).toBe('plain');
  });
  it('makes rows focusable and lets Enter act like a click only with rowActivate', () => {
    const open = vi.fn();
    const { rerender } = render(<DataTable rows={rows} rowKey={(r) => r.id} rowTestId={(r) => `row-${r.id}`} cols={cols} onRowClick={open} />);
    expect(screen.getByTestId('row-a')).not.toHaveAttribute('tabindex');
    fireEvent.keyDown(screen.getByTestId('row-a'), { key: 'Enter' });
    expect(open).not.toHaveBeenCalled();
    rerender(<DataTable rows={rows} rowKey={(r) => r.id} rowTestId={(r) => `row-${r.id}`} cols={cols} onRowClick={open} rowActivate />);
    expect(screen.getByTestId('row-a')).toHaveAttribute('tabindex', '0');
    fireEvent.keyDown(screen.getByTestId('row-a'), { key: 'Enter' });
    expect(open).toHaveBeenCalledWith(rows[0]);
  });
});
