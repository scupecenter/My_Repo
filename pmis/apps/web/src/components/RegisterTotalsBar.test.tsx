import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
vi.mock('@/api/dashNumberFormat', () => ({ useGridNumFmt: () => (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 20 }).format(n) }));
import './../i18n';
import { RegisterTotalsBar } from './RegisterTotalsBar';

describe('RegisterTotalsBar (grid Excel b3, column-aligned)', () => {
  const cols = [
    { id: 'rowno', px: 48, pinned: true },
    { id: 'site', px: 100, pinned: true },
    { id: 'f:qty', px: 150 },
    { id: 'f:name', px: 150 },
  ];
  it('aligns one cell per column: the count first, the sum under its number column, blanks elsewhere', () => {
    render(<RegisterTotalsBar cols={cols} width={448} count={42} loading={false} data={{ cols: { qty: { count: 3, sum: 1234.5, avg: 411.5 } } }} />);
    const bar = screen.getByTestId('register-totals-bar');
    const cells = [...bar.querySelectorAll('[data-col]')] as HTMLElement[];
    expect(cells.map((c) => c.dataset.col)).toEqual(['rowno', 'site', 'f:qty', 'f:name']);
    expect(screen.getByTestId('register-totals-count').textContent).toBe('42');
    expect(screen.getByTestId('register-total-qty').textContent).toContain('1,234.5');
    expect(screen.getByTestId('register-total-qty').getAttribute('title')).toContain('3');
    expect(cells[3]!.textContent).toBe(''); // a text column stays blank
    expect(bar.style.gridTemplateColumns).toContain('150px');
  });
});
