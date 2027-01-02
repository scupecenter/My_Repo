import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { WideTable, type WideColumn, type WideTableRow, type WideTotals } from './WideTable';
import { renderApp } from '@/test/utils';

const cols: WideColumn[] = [
  { key: 'qty', header: 'Qty' },
  { key: 'price', header: 'Price' },
  { key: 'note', header: 'Note' },
];
const rows: WideTableRow[] = [
  { id: 'r1', code: 'S-001' },
  { id: 'r2', code: 'S-002' },
];
const values: Record<string, Record<string, number | null>> = {
  r1: { qty: 2, price: 10 },
  r2: { qty: 4, price: null },
};
const totals: WideTotals<WideTableRow> = {
  storeKey: 'test-wide',
  numeric: (k) => k !== 'note',
  value: (k, r) => values[r.id]?.[k],
};

function renderWide(withTotals = true) {
  return renderApp(
    <WideTable
      testid="wt"
      tableTestid="wt-table"
      scrollTestid="wt-scroll"
      label="wide"
      idHeader="Site ID"
      columns={cols}
      rows={rows}
      cell={() => ({ text: 'x' })}
      onSave={async () => {}}
      picked={new Set<string>()}
      onPick={() => {}}
      onPickAll={() => {}}
      height={300}
      hasMore={false}
      loadingMore={false}
      onMore={() => {}}
      moreTestid="wt-more"
      loaded
      filtered={false}
      onClear={() => {}}
      emptyTestid="wt-empty"
      emptyTitle="none"
      {...(withTotals ? { totals } : {})}
    />,
  );
}

describe('wide table totals row (display extra totals_row)', () => {
  beforeEach(() => localStorage.clear());

  it('shows one figure per numeric column at the foot, sum by default, skipping empty cells', () => {
    renderWide();
    const foot = screen.getByTestId('wt-table-totals');
    expect(foot).toBeTruthy();
    expect(screen.getByTestId('wide-totals-value-qty').textContent).toBe('6');
    expect(screen.getByTestId('wide-totals-value-price').textContent).toBe('10');
    expect(foot.querySelector('[data-col="note"]')!.textContent).toBe('');
  });

  it('switches the function of one column and remembers the choice on the device', () => {
    renderWide();
    fireEvent.change(screen.getByTestId('wide-totals-fn-qty'), { target: { value: 'avg' } });
    expect(screen.getByTestId('wide-totals-value-qty').textContent).toBe('3');
    expect(localStorage.getItem('workspace.totals.test-wide.qty')).toBe('"avg"');
    fireEvent.change(screen.getByTestId('wide-totals-fn-price'), { target: { value: 'count' } });
    expect(screen.getByTestId('wide-totals-value-price').textContent).toBe('1');
  });

  it('draws no footer without a totals prop', () => {
    renderWide(false);
    expect(screen.queryByTestId('wt-table-totals')).toBeNull();
  });
});
