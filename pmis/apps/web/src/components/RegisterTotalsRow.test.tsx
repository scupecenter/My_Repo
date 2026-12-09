import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/api/dashNumberFormat', () => ({ useGridNumFmt: () => (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 }).format(n) }));
import './../i18n';
import { RegisterTotalsRow } from './RegisterTotalsRow';

describe('RegisterTotalsRow (grid Excel b3)', () => {
  const cols = [{ id: 'qty', label: 'Quantity' }, { id: 'cost', label: 'Cost' }];
  it('shows the sum of each number column and a dash for a column with no values', () => {
    render(<RegisterTotalsRow cols={cols} loading={false} data={{ cols: { qty: { count: 3, sum: 1234.5, avg: 411.5 }, cost: { count: 0, sum: null, avg: null } } }} />);
    expect(screen.getByTestId('register-total-qty').textContent).toContain('1,234.5');
    expect(screen.getByTestId('register-total-cost').textContent).toContain('-');
    expect(screen.getByTestId('register-total-qty').getAttribute('title')).toContain('3');
  });
  it('renders nothing without number columns', () => {
    const { container } = render(<RegisterTotalsRow cols={[]} loading={false} data={undefined} />);
    expect(container.firstChild).toBeNull();
  });
});
