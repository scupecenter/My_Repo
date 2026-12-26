import { fireEvent, renderHook, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '@/test/utils';
import { StandardTable, type StdCol } from './StandardTable';
import { compareEngineValues, densityRowHeight, normalizeSearchText, useTableEngine } from './TableEngine';

type Row = { id: string; name: string; city: string; amount: number | null };
const ROWS: Row[] = [
  { id: '1', name: 'أحمد', city: 'طرابلس', amount: 30 },
  { id: '2', name: 'سارة', city: 'بنغازي', amount: 10 },
  { id: '3', name: 'خالد', city: 'طرابلس', amount: null },
  { id: '4', name: 'ليلى', city: 'مصراتة', amount: 20 },
];
const COLS: StdCol<Row>[] = [
  { id: 'name', label: 'Name', w: 140, pinned: true, cell: (r) => r.name, text: (r) => r.name },
  { id: 'city', label: 'City', w: 120, cell: (r) => r.city, text: (r) => r.city },
  { id: 'amount', label: 'Amount', w: 100, numeric: true, value: (r) => r.amount, cell: (r) => r.amount ?? '-', text: (r) => String(r.amount ?? '') },
];
const rowIds = () => within(screen.getByTestId('eng-body')).getAllByRole('row').map((el) => el.getAttribute('data-testid'));

describe('table engine helpers', () => {
  it('folds Arabic search variants without rewriting the text', () => {
    expect(normalizeSearchText('أَحْمَد')).toBe(normalizeSearchText('احمد'));
    expect(normalizeSearchText('مدرسة')).toBe(normalizeSearchText('مدرسه'));
    expect(normalizeSearchText('  Tripoli ')).toBe('tripoli');
  });
  it('compares numbers numerically and Arabic text by collation', () => {
    expect(compareEngineValues(2, 10, 'ar')).toBeLessThan(0);
    expect(compareEngineValues('ب', 'أ', 'ar')).toBeGreaterThan(0);
    expect(compareEngineValues(null, 1, 'ar')).toBe(0); // blanks stay last via sortUndefined, both directions
  });
  it('maps density to the virtual row height', () => {
    expect(densityRowHeight('compact')).toBeLessThan(densityRowHeight('normal'));
    expect(densityRowHeight('normal')).toBeLessThan(densityRowHeight('comfortable'));
  });
});

describe('useTableEngine', () => {
  it('filters, totals and exports only the visible scope', () => {
    const { result } = renderHook(() => useTableEngine<Row>({
      rows: ROWS, cols: COLS, rowId: (r) => r.id, lang: 'ar', globalFilter: 'طرابلس', enableRowSelection: true,
    }));
    expect(result.current.filteredRows.map((r) => r.id)).toEqual(['1', '3']);
    expect(result.current.totals('sum')).toEqual({ amount: 30 });
    expect(result.current.exportCsv()).toContain('أحمد');
    expect(result.current.exportCsv()).not.toContain('سارة');
  });

  it('groups rows by the saved view group_by column with counts (item 47)', () => {
    const tbl = { prefs: { order: ['name', 'city', 'amount'], hidden: [], width: {}, group_by: ['city'] }, menuCols: COLS, cols: COLS.map((c) => ({ id: c.id, px: c.w })) } as never;
    const { result } = renderHook(() => useTableEngine<Row>({
      rows: ROWS, cols: COLS, rowId: (r) => r.id, lang: 'ar', tbl,
    }));
    expect(result.current.groupBy).toEqual({ id: 'city', label: 'City' });
    expect(result.current.groups.map((g) => [g.value, g.count])).toEqual(
      expect.arrayContaining([['طرابلس', 2], ['بنغازي', 1], ['مصراتة', 1]]));
    // rows of one group are contiguous
    const cities = result.current.sortedRows.map((r) => r.original.city);
    expect(cities.indexOf('طرابلس')).toBe(cities.lastIndexOf('طرابلس') - 1);
  });
});

describe('StandardTable on the engine', () => {
  beforeEach(() => localStorage.clear());

  it('sorts by header click (blanks last both ways), then multi-sorts with Shift', () => {
    renderApp(<StandardTable screen="eng-sort" testid="eng" cols={COLS} rows={ROWS} rowId={(r) => r.id} exportName="eng" />);
    fireEvent.click(screen.getByTestId('col-sort-amount'));
    expect(rowIds()).toEqual(['eng-row-2', 'eng-row-4', 'eng-row-1', 'eng-row-3']);
    expect(screen.getByTestId('col-sort-dir-amount')).toHaveTextContent('↑');
    fireEvent.click(screen.getByTestId('col-sort-amount'));
    expect(rowIds()).toEqual(['eng-row-1', 'eng-row-4', 'eng-row-2', 'eng-row-3']);
    fireEvent.click(screen.getByTestId('col-sort-city'), { shiftKey: true });
    expect(screen.getByTestId('col-sort-dir-amount')).toHaveTextContent('↓1');
    expect(screen.getByTestId('col-sort-dir-city')).toHaveTextContent('↑2');
  });

  it('searches Arabic folded, filters per column, selects and totals the filtered rows', () => {
    const onSelected = vi.fn();
    renderApp(<StandardTable screen="eng-filter" testid="eng" cols={COLS} rows={ROWS} rowId={(r) => r.id} exportName="eng"
      selectable selected={new Set<string>()} onSelectedChange={onSelected} totals columnFilters />);
    fireEvent.change(screen.getByTestId('eng-search'), { target: { value: 'احمد' } });
    expect(rowIds()).toEqual(['eng-row-1']);
    fireEvent.change(screen.getByTestId('eng-search'), { target: { value: '' } });
    fireEvent.change(screen.getByTestId('eng-filter-city'), { target: { value: 'طرابلس' } });
    expect(rowIds()).toEqual(['eng-row-1', 'eng-row-3']);
    expect(screen.getByTestId('eng-total-amount')).toHaveTextContent('30');
    fireEvent.click(screen.getByTestId('eng-select-1'));
    expect(onSelected).toHaveBeenCalledWith(new Set(['1']));
  });

  it('draws a group header per group_by run (item 47)', () => {
    localStorage.setItem('sham.table.eng-group.anon', JSON.stringify(
      { order: ['name', 'city', 'amount'], hidden: [], width: {}, group_by: ['city'] }));
    renderApp(<StandardTable screen="eng-group" testid="eng" cols={COLS} rows={ROWS} rowId={(r) => r.id} exportName="eng" totals />);
    expect(screen.getByTestId('eng-group-طرابلس')).toHaveTextContent('City: طرابلس (2)');
    expect(screen.getByTestId('eng-group-بنغازي')).toHaveTextContent('(1)');
    // per-group totals (filtered scope) and the frozen identity cell of the totals row
    expect(within(screen.getByTestId('eng-group-طرابلس')).getByTestId('eng-group-total-amount')).toHaveTextContent('30');
    expect(screen.getByTestId('eng-total-name').className).toContain('sticky');
  });

  it('pages client-side when pageSize is set', () => {
    renderApp(<StandardTable screen="eng-page" testid="eng" cols={COLS} rows={ROWS} rowId={(r) => r.id} exportName="eng" pageSize={2} />);
    expect(rowIds()).toEqual(['eng-row-1', 'eng-row-2']);
    fireEvent.click(screen.getByTestId('eng-page-next'));
    expect(rowIds()).toEqual(['eng-row-3', 'eng-row-4']);
    expect(screen.getByTestId('eng-page-of')).toHaveTextContent('2');
  });
});
