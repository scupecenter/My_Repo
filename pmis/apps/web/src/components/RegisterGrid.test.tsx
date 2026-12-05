import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import '@/i18n';
import type { RegisterRecord } from '@/api/types';
import { RegisterGrid } from './RegisterGrid';

const rec = (id: string, docs?: RegisterRecord['docs']) => ({ id, state: 'draft', docs }) as unknown as RegisterRecord;

describe('RegisterGrid evidence dot', () => {
  it('draws a dot only for the records that need documents, beside the row number', () => {
    render(<RegisterGrid columns={[{ id: 'a', label: 'A' }]} rows={[rec('r1', { state: 'red', need: 2, approved: 0, pending: 0, missing: 2, rejected: 0, expired: 0 }), rec('r2')]} cell={() => 'x'} onOpen={() => {}} />);
    expect(screen.getByTestId('register-grid-dot-r1')).toHaveAttribute('data-state', 'red');
    expect(screen.queryByTestId('register-grid-dot-r2')).toBeNull();
  });
});

describe('RegisterGrid totals footer (FT-25)', () => {
  const rows = [
    { id: 'r1', state: 'draft', data: { qty: 2 } },
    { id: 'r2', state: 'draft', data: { qty: 3 } },
    { id: 'r3', state: 'draft', data: {} },
  ] as unknown as RegisterRecord[];
  const totals = {
    numeric: (id: string) => id === 'f:qty',
    value: (id: string, r: RegisterRecord) => {
      const v = (r.data as Record<string, unknown> | undefined)?.qty;
      return typeof v === 'number' && Number.isFinite(v) ? v : null;
    },
    storeKey: 'test.ft25',
  };
  it('shows the sum of a number column in the footer, and nothing for the other columns', () => {
    render(<RegisterGrid columns={[{ id: 'f:qty', label: 'Qty' }, { id: 'site', label: 'Site' }]} rows={rows} cell={() => 'x'} onOpen={() => {}} totals={totals} />);
    expect(screen.getByTestId('register-grid-totals')).toBeInTheDocument();
    expect(screen.getByTestId('wide-totals-value-f:qty')).toHaveTextContent('5');
    expect(screen.queryByTestId('wide-totals-cell-site')).toBeNull();
  });
  it('hides the footer when no column is numeric', () => {
    render(<RegisterGrid columns={[{ id: 'site', label: 'Site' }]} rows={rows} cell={() => 'x'} onOpen={() => {}} totals={{ ...totals, numeric: () => false }} />);
    expect(screen.queryByTestId('register-grid-totals')).toBeNull();
  });
});
