import {
  createTable,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  type ColumnDef,
  type ColumnFiltersState,
  type PaginationState,
  type Row,
  type RowSelectionState,
  type SortingState,
  type Table,
  type TableOptions,
} from '@tanstack/react-table';
import {
  Virtualizer,
  elementScroll,
  observeElementOffset,
  observeElementRect,
  type VirtualizerOptions,
} from '@tanstack/react-virtual';
import { useCallback, useLayoutEffect, useMemo, useReducer, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { computeTotal, type TotalFn } from '@/lib/columnTotals';
import type { Density } from '@/lib/tablePrefs';
import type { TableApi } from './TableKit';
import { toCsv } from './TableStandard';

/**
 * The one table engine (TanStack Table + TanStack Virtual) behind the central
 * register list and the shared StandardTable.
 *
 * Ownership stays where it already was, so nothing leaks between the two
 * perspectives and no permission changes:
 * - the server decides which rows and which fields a caller may see; the
 *   engine only ever receives those rows/columns (a forbidden or hidden
 *   field never becomes a column, exactly as TableKit prefs already enforce);
 * - column order, visibility, width, pinning and density stay in the
 *   per-user, per-screen TableKit prefs (`tbl`); the engine mirrors them
 *   into TanStack state instead of keeping a second store;
 * - search and the filter tree of a register stay server-side; the engine's
 *   global/column filters serve tables whose rows are already fully loaded.
 * Sorting a register therefore sorts the loaded rows only, and the screen
 * says so while a sort is active.
 */

export type EngineValue = string | number | boolean | null | undefined;

export interface EngineCol<T> {
  id: string;
  /** header text, also the CSV head */
  label: string;
  /** raw value for sorting, filtering and totals; defaults to `text` */
  value?: (row: T) => EngineValue;
  /** plain text of the cell: searched and exported */
  text: (row: T) => string;
  /** a button column: never sorted, filtered, totalled or exported */
  action?: boolean;
  sortable?: boolean;
  filterable?: boolean;
  /** numeric column: the totals row may aggregate it */
  numeric?: boolean;
}

/** Arabic-aware search folding: diacritics and tatweel drop, hamza/ya/ta-marbuta variants fold, Latin lower-cases. Search only; displayed text is never rewritten. */
export function normalizeSearchText(v: string): string {
  return v
    .normalize('NFKD')
    .replace(/[\u064b-\u065f\u0670\u0640]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .toLowerCase()
    .trim();
}

const isBlank = (v: EngineValue): boolean => v === null || v === undefined || v === '';

/** One comparison for every column: numbers numerically, dates/booleans by value, text with the locale collator (Arabic included, numeric runs in order). Blanks compare equal here; TanStack's sortUndefined keeps them last in both directions. */
export function compareEngineValues(a: EngineValue, b: EngineValue, lang: string): number {
  if (isBlank(a) || isBlank(b)) return 0;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  if (typeof a === 'boolean' && typeof b === 'boolean') return Number(a) - Number(b);
  return new Intl.Collator(lang, { numeric: true, sensitivity: 'base' }).compare(String(a), String(b));
}

const selectionToSet = (s: RowSelectionState): Set<string> =>
  new Set(Object.entries(s).filter(([, on]) => on).map(([id]) => id));

const setToSelection = (ids: ReadonlySet<string>): RowSelectionState =>
  Object.fromEntries([...ids].map((id) => [id, true]));

interface TableEngineOptions<T> {
  rows: T[];
  cols: EngineCol<T>[];
  rowId: (row: T) => string;
  lang: string;
  /** TableKit prefs of the screen: order, hidden, width, pinning, density */
  tbl?: TableApi;
  /** global search text over the loaded rows (client tables only) */
  globalFilter?: string;
  columnFilters?: ColumnFiltersState;
  onColumnFiltersChange?: (f: ColumnFiltersState) => void;
  /** controlled selection (the register's picked set); omit for internal state */
  selected?: ReadonlySet<string>;
  onSelectedChange?: (ids: Set<string>) => void;
  enableRowSelection?: boolean | ((row: T) => boolean);
  /** rows per page; omit (or 0) for no client pagination (server paging / virtual scroll instead) */
  pageSize?: number;
  initialSorting?: SortingState;
}

export function useTableEngine<T>(opts: TableEngineOptions<T>) {
  const { rows, cols, rowId, lang, tbl, pageSize } = opts;
  const [sorting, setSorting] = useState<SortingState>(opts.initialSorting ?? []);
  const [ownFilters, setOwnFilters] = useState<ColumnFiltersState>([]);
  const [ownSelection, setOwnSelection] = useState<RowSelectionState>({});
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: pageSize ?? 50 });
  const columnFilters = opts.columnFilters ?? ownFilters;
  const rowSelection = opts.selected ? setToSelection(opts.selected) : ownSelection;

  const columns = useMemo<ColumnDef<T>[]>(
    () =>
      cols.map((c) => ({
        id: c.id,
        // blanks are undefined so sortUndefined keeps them last in both directions and the comparator never sees them
        accessorFn: (row: T) => {
          const v = c.value?.(row) ?? c.text(row);
          return v === null || v === '' ? undefined : v;
        },
        header: c.label,
        enableSorting: !c.action && c.sortable !== false,
        enableColumnFilter: !c.action && c.filterable !== false,
        enableGlobalFilter: !c.action,
        sortUndefined: 'last' as const,
        sortDescFirst: false,
        sortingFn: (a: Row<T>, b: Row<T>) =>
          compareEngineValues(a.getValue(c.id) as EngineValue, b.getValue(c.id) as EngineValue, lang),
        filterFn: (row: Row<T>, _id: string, filterValue: unknown) =>
          normalizeSearchText(c.text(row.original)).includes(normalizeSearchText(String(filterValue ?? ''))),
      })),
    [cols, lang],
  );

  // TableKit prefs are the single store for columns: mirror, never duplicate.
  // The mirror objects are keyed by their content signature, so a re-render
  // of the host screen does not hand TanStack new state slices (and does not
  // recompute the row models) when nothing about the columns changed.
  const orderSig = tbl?.menuCols.map((c) => c.id).join(',') ?? '';
  const hiddenSig = tbl?.prefs.hidden.join(',') ?? '';
  const pinnedSig = tbl?.cols.filter((c) => c.pinned).map((c) => c.id).join(',') ?? '';
  const sizingSig = tbl?.cols.map((c) => `${c.id}:${c.px}`).join(',') ?? '';
  const hasTbl = !!tbl;
  const columnOrder = useMemo(() => (hasTbl ? orderSig.split(',').filter(Boolean) : undefined), [hasTbl, orderSig]);
  const columnVisibility = useMemo(() => {
    if (!hasTbl) return undefined;
    const hidden = new Set(hiddenSig.split(',').filter(Boolean));
    const pinned = new Set(pinnedSig.split(',').filter(Boolean));
    return Object.fromEntries(orderSig.split(',').filter(Boolean).map((id) => [id, pinned.has(id) || !hidden.has(id)]));
  }, [hasTbl, orderSig, hiddenSig, pinnedSig]);
  const columnSizing = useMemo(
    () =>
      hasTbl
        ? Object.fromEntries(
            sizingSig
              .split(',')
              .filter(Boolean)
              .map((kv) => {
                const i = kv.lastIndexOf(':');
                return [kv.slice(0, i), Number(kv.slice(i + 1))];
              }),
          )
        : undefined,
    [hasTbl, sizingSig],
  );
  const columnPinning = useMemo(
    () => (hasTbl ? { left: pinnedSig.split(',').filter(Boolean) } : undefined),
    [hasTbl, pinnedSig],
  );

  // The table instance is created once and re-optioned each render (the same
  // boundary useReactTable provides): all state above is controlled React
  // state, so every change re-renders and the row models are read fresh.
  const tableOptions: TableOptions<T> = {
    data: rows,
    columns,
    getRowId: (row) => rowId(row),
    state: {
      sorting,
      columnFilters,
      globalFilter: opts.globalFilter ?? '',
      rowSelection,
      ...(pageSize ? { pagination } : {}),
      ...(tbl ? { columnOrder, columnVisibility, columnSizing, columnPinning } : {}),
    },
    onSortingChange: setSorting,
    onColumnFiltersChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnFilters) : updater;
      if (opts.onColumnFiltersChange) opts.onColumnFiltersChange(next);
      else setOwnFilters(next);
    },
    onRowSelectionChange: (updater) => {
      const next = typeof updater === 'function' ? updater(rowSelection) : updater;
      if (opts.onSelectedChange) opts.onSelectedChange(selectionToSet(next));
      else setOwnSelection(next);
    },
    onPaginationChange: setPagination,
    enableRowSelection:
      typeof opts.enableRowSelection === 'function'
        ? (row: Row<T>) => (opts.enableRowSelection as (r: T) => boolean)(row.original)
        : opts.enableRowSelection ?? false,
    enableMultiSort: true,
    isMultiSortEvent: (e: unknown) => !!(e as { shiftKey?: boolean } | null)?.shiftKey,
    globalFilterFn: (row: Row<T>, _id: string, filterValue: unknown) => {
      const needle = normalizeSearchText(String(filterValue ?? ''));
      return !needle || cols.some((c) => !c.action && normalizeSearchText(c.text(row.original)).includes(needle));
    },
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getSortedRowModel: getSortedRowModel(),
    ...(pageSize ? { getPaginationRowModel: getPaginationRowModel() } : {}),
  };
  const [table] = useState<Table<T>>(() =>
    createTable<T>({ state: {}, onStateChange: () => undefined, renderFallbackValue: null, ...tableOptions }),
  );
  table.setOptions((prev) => ({ ...prev, ...tableOptions, state: { ...prev.state, ...tableOptions.state } }));

  /** Rows after filtering + sorting, before pagination: the export and totals scope. */
  const filteredRows = table.getFilteredRowModel().rows;
  const rawSortedRows = table.getSortedRowModel().rows;
  // Item 47: the saved view's group_by actually groups the rows. The group
  // column (from the TableKit prefs the view applied) orders the rows first
  // (blanks last, stable inside a group so the person's sort still decides
  // there), and `groups` names each run with its count for the header rows
  // the screens draw. A group column that is not a column of this table
  // groups nothing.
  const groupColId = tbl?.prefs.group_by?.[0];
  const groupCol = groupColId ? cols.find((c) => c.id === groupColId && !c.action) : undefined;
  const groupValue = (r: Row<T>): string => {
    if (!groupCol) return '';
    const v = groupCol.value?.(r.original) ?? groupCol.text(r.original);
    return v === null || v === undefined ? '' : String(v);
  };
  const sortedRows = groupCol
    ? [...rawSortedRows].sort((a, b) => {
        const va = groupValue(a), vb = groupValue(b);
        if (!va || !vb) return va === vb ? 0 : va ? -1 : 1;
        return compareEngineValues(va, vb, lang);
      })
    : rawSortedRows;
  // Per-group totals of the numeric columns (same computeTotal door as the
  // grand totals row), over the filtered rows of that group only.
  const numericCols = cols.filter((c) => c.numeric && !c.action);
  const groups: { value: string; count: number; start: number; totals: Record<string, number | null> }[] = [];
  if (groupCol) {
    const runs: { value: string; rows: Row<T>[]; start: number }[] = [];
    sortedRows.forEach((r, i) => {
      const v = groupValue(r);
      const last = runs[runs.length - 1];
      if (last && last.value === v) last.rows.push(r);
      else runs.push({ value: v, rows: [r], start: i });
    });
    for (const run of runs) {
      groups.push({
        value: run.value, count: run.rows.length, start: run.start,
        totals: Object.fromEntries(numericCols.map((c) => [c.id, computeTotal(
          run.rows.map((r) => {
            const v = c.value?.(r.original);
            return typeof v === 'number' ? v : v === null || v === undefined || v === '' ? null : Number(v);
          }), 'sum')])),
      });
    }
  }
  const pageRows = pageSize
    ? sortedRows.slice(pagination.pageIndex * pagination.pageSize, (pagination.pageIndex + 1) * pagination.pageSize)
    : sortedRows;

  const toggleSort = useCallback(
    (id: string, multi: boolean) => {
      const col = table.getColumn(id);
      if (!col?.getCanSort()) return;
      col.toggleSorting(undefined, multi);
    },
    [table],
  );

  /** Totals of the numeric columns over the filtered (not just paged) rows. */
  const totals = useCallback(
    (fn: TotalFn = 'sum'): Record<string, number | null> =>
      Object.fromEntries(
        cols
          .filter((c) => c.numeric && !c.action)
          .map((c) => [
            c.id,
            computeTotal(
              filteredRows.map((r) => {
                const v = c.value?.(r.original);
                return typeof v === 'number' ? v : v === null || v === undefined || v === '' ? null : Number(v);
              }),
              fn,
            ),
          ]),
      ),
    [cols, filteredRows],
  );

  /** Head + rows of the visible, non-action columns over the filtered + sorted rows: the export scope. The screen downloads it through its existing gated export button. */
  const exportData = (onlySelected = false): { head: string[]; rows: string[][] } => {
    const visible = new Set(table.getVisibleLeafColumns().map((c) => c.id));
    const out = cols.filter((c) => visible.has(c.id) && !c.action);
    const source = onlySelected ? sortedRows.filter((r) => r.getIsSelected()) : sortedRows;
    return { head: out.map((c) => c.label), rows: source.map((r) => out.map((c) => c.text(r.original))) };
  };
  const exportCsv = (onlySelected = false): string => {
    const d = exportData(onlySelected);
    return toCsv(d.head, d.rows);
  };

  return {
    table,
    sorting,
    setSorting,
    toggleSort,
    columnFilters,
    setColumnFilters: (f: ColumnFiltersState) =>
      opts.onColumnFiltersChange ? opts.onColumnFiltersChange(f) : setOwnFilters(f),
    selected: selectionToSet(rowSelection),
    pagination,
    setPagination,
    pageCount: pageSize ? table.getPageCount() : 1,
    filteredRows,
    sortedRows,
    pageRows,
    /** item 47 grouping: the column and each run of rows under it */
    groupBy: groupCol ? { id: groupCol.id, label: groupCol.label } : null,
    groups,
    groupValueOf: (r: T) => {
      if (!groupCol) return '';
      const v = groupCol.value?.(r) ?? groupCol.text(r);
      return v === null || v === undefined ? '' : String(v);
    },
    totals,
    exportData,
    exportCsv,
    density: tbl?.density,
  };
}

/** Estimated row height per density, matching TableKit rowPad (py-1/py-2/py-3 on text-sm). */
export const densityRowHeight = (d: Density | undefined): number => (d === 'compact' ? 32 : d === 'normal' ? 40 : 48);

/**
 * Virtual scrolling for long tables: only the rows near the viewport render.
 * Below `from` rows every row renders (small tables and tests see the whole
 * list, exactly as before). Vertical only, so RTL layout is untouched; the
 * caller draws top/bottom spacers of `padTop`/`padBottom` pixels.
 */
export function useEngineVirtualizer(opts: {
  count: number;
  scrollRef: RefObject<HTMLElement | null>;
  density?: Density;
  from?: number;
  enabled?: boolean;
}) {
  const from = opts.from ?? 150;
  const on = (opts.enabled ?? true) && opts.count > from;
  const rowH = densityRowHeight(opts.density);
  // The virtualizer instance is created once and re-optioned each render
  // (the same boundary useVirtualizer provides); its onChange re-renders so
  // the window below is always read fresh.
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const [lastWindow, setLastWindow] = useState('');
  const virtualizerOptions: VirtualizerOptions<HTMLElement, Element> = {
    count: opts.count,
    getScrollElement: () => opts.scrollRef.current,
    estimateSize: () => rowH,
    // a first window before the scroller is measured (and in jsdom, where it never is)
    initialRect: { width: 0, height: 720 },
    overscan: 8,
    enabled: on,
    observeElementRect,
    observeElementOffset,
    scrollToFn: elementScroll,
    onChange: (instance, sync) => {
      // re-render only when the window (or the scroll offset behind the
      // unmeasured fallback below) actually moved, never on every notify
      const key = `${instance.range?.startIndex ?? -1}:${instance.range?.endIndex ?? -1}:${instance.scrollOffset ?? 0}:${instance.isScrolling}`;
      if (key === lastWindow) return;
      setLastWindow(key);
      if (sync) flushSync(rerender);
      else rerender();
    },
  };
  const [virtualizer] = useState(() => new Virtualizer<HTMLElement, Element>(virtualizerOptions));
  virtualizer.setOptions(virtualizerOptions);
  useLayoutEffect(() => virtualizer._didMount(), [virtualizer]);
  // A disabled virtualizer (small table) has no scroll element to observe:
  // skip its update entirely instead of running it on every host render.
  useLayoutEffect(() => {
    if (on || virtualizer.scrollElement) virtualizer._willUpdate();
  });
  const items = on ? virtualizer.getVirtualItems() : [];
  // When the scroller has no measured size (jsdom, or before first layout)
  // the virtualizer reports no window; fall back to the same arithmetic the
  // old hand-rolled windowing used, from the element's own scroll offset.
  const el = opts.scrollRef.current;
  const fallbackStart = on && !items.length ? Math.max(0, Math.floor((el?.scrollTop ?? 0) / rowH) - 8) : 0;
  const fallbackEnd =
    on && !items.length
      ? Math.min(opts.count, Math.ceil(((el?.scrollTop ?? 0) + (el?.clientHeight || 720)) / rowH) + 8)
      : opts.count;
  const start = on && items.length ? items[0].index : fallbackStart;
  const end = on && items.length ? items[items.length - 1].index + 1 : fallbackEnd;
  return {
    on,
    rowH,
    start,
    end,
    padTop: on ? start * rowH : 0,
    padBottom: on ? Math.max(0, opts.count - end) * rowH : 0,
    virtualizer,
  };
}
