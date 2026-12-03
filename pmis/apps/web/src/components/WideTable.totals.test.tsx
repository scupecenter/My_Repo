import '@/i18n';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setExtra } from '@/lib/uiExtras';
import { WideTable, type WideColumn, type WideTableRow } from './WideTable';

/** N-019 item 1: the totals row of the wide table, under the numeric columns only, while the display extra is on. */
type R = WideTableRow & { qty: number | null; label: string };
const rows: R[] = [{ id: 'a', code: 'S-1', qty: 10, label: 'x' }, { id: 'b', code: 'S-2', qty: 5, label: 'y' }, { id: 'c', code: 'S-3', qty: null, label: 'z' }];
const columns: WideColumn[] = [{ key: 'label', header: 'Label' }, { key: 'qty', header: 'Qty' }];
const table = (withTotals: boolean) => (
  <WideTable<R> testid="w" tableTestid="w-table" scrollTestid="w-scroll" label="W" idHeader="Site ID" columns={columns} rows={rows} height={400}
    cell={(r, c) => ({ text: c.key === 'qty' ? String(r.qty ?? '') : r.label })} onSave={async () => undefined}
    picked={new Set()} onPick={() => undefined} onPickAll={() => undefined} hasMore={false} loadingMore={false} onMore={() => undefined} moreTestid="m"
    loaded filtered={false} onClear={() => undefined} emptyTestid="e" emptyTitle="Empty"
    totals={withTotals ? { storeKey: 'wt', numeric: (c) => c.key === 'qty', value: (r) => r.qty } : undefined} />
);
beforeEach(() => localStorage.clear());
afterEach(() => { act(() => setExtra('totals_row', true)); });

describe('wide table totals row', () => {
  it('sums the numeric column, leaves the other column empty, and is absent without the totals prop', () => {
    act(() => setExtra('totals_row', true));
    const { unmount } = render(table(true));
    expect(screen.getByTestId('totals-value-qty')).toHaveTextContent('15');
    expect(screen.queryByTestId('totals-cell-label')).toBeNull();
    unmount();
    render(table(false));
    expect(screen.queryByTestId('w-table-totals')).toBeNull();
  });
  it('is hidden while the totals_row extra is off', () => {
    act(() => setExtra('totals_row', false));
    render(table(true));
    expect(screen.queryByTestId('w-table-totals')).toBeNull();
  });
});
