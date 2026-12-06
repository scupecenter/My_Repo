import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
