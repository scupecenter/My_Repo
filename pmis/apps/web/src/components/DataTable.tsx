import { Fragment, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';

export type DataCol<T> = {
  id: string;
  head: ReactNode;
  cell: (r: T) => ReactNode;
  /** classes of this column's header cell (added to `thClass`) */
  th?: string;
  /** classes of this column's cells (added to `tdClass`) */
  td?: string | ((r: T) => string);
  /** attributes of this column's header cell */
  thAttrs?: Record<string, string | undefined>;
  /** inline style of this column's header cell (a column's minimum width) */
  thStyle?: CSSProperties;
  /** attributes of this column's cells */
  tdAttrs?: (r: T) => Record<string, string | undefined> | HTMLAttributes<HTMLTableCellElement>;
  /** inline style of this column's cells */
  tdStyle?: (r: T) => CSSProperties | undefined;
  /** the cells of this column are row headers (th scope=row) */
  rowHeader?: boolean;
};

/**
 * The one plain table (E14): a header row and one row per item, for the small read-only or button-only tables of the settings and log screens.
 * It renders the same markup a hand-written table had (the class props carry each screen's look), so a screen that moves to it looks and behaves as before.
 * Search, export and column prefs are the job of StandardTable and the wide tables; this has none, on purpose.
 */
export function DataTable<T>({ cols, rows, rowKey, testid, bodyTestId, className = 'w-full text-sm', headClass, headRowClass, thClass = 'p-2 text-start', tdClass = 'p-2', rowClass, rowTestId, rowAttrs, emptyRow, tail, ariaLabel, detail, onRowClick, noHead, before, rowActivate, caption, tableAttrs, rowProps, foot }: {
  cols: DataCol<T>[];
  rows: T[];
  rowKey: (r: T) => string;
  testid?: string;
  bodyTestId?: string;
  className?: string;
  headClass?: string;
  headRowClass?: string;
  thClass?: string;
  tdClass?: string;
  rowClass?: string | ((r: T) => string);
  rowTestId?: (r: T) => string;
  rowAttrs?: (r: T) => Record<string, string | undefined>;
  /** rows the screen shows after the items (a totals or no-owner row), when it has them */
  tail?: ReactNode;
  /** the row the screen shows when there are no items (kept exactly as the screen had it) */
  emptyRow?: ReactNode;
  /** the accessible name of the table, when the screen gave it one */
  ariaLabel?: string;
  /** a full-width row under an item (an opened detail), when the screen has one; nothing when it returns null */
  detail?: (r: T) => ReactNode;
  /** a click on an item's row (the screen's own row-select) */
  onRowClick?: (r: T) => void;
  /** a table the screen wrote without a header row */
  noHead?: boolean;
  /** a full-width row above an item (a group heading), when the screen has one; nothing when it returns null */
  before?: (r: T, i: number) => ReactNode;
  /** the rows can be focused and Enter on one does what a click does (needs onRowClick) */
  rowActivate?: boolean;
  /** a screen-reader-only caption, when the screen had one */
  caption?: string;
  /** a footer (a totals row) under the body, when the screen has one */
  foot?: ReactNode;
  /** event handlers of an item's row (a drag target), when the screen has them */
  rowProps?: (r: T) => HTMLAttributes<HTMLTableRowElement>;
  /** extra attributes on the table element (a data attribute the screen's tests or styles read) */
  tableAttrs?: Record<string, string | undefined>;
}) {
  const j = (...p: (string | undefined)[]) => p.filter(Boolean).join(' ') || undefined;
  return (
    <table className={className} data-testid={testid} aria-label={ariaLabel} {...tableAttrs}>
      {caption && <caption className="sr-only">{caption}</caption>}
      {!noHead && <thead className={headClass}>
        <tr className={headRowClass}>{cols.map((c) => <th key={c.id} scope="col" className={j(thClass, c.th)} style={c.thStyle} {...c.thAttrs}>{c.head}</th>)}</tr>
      </thead>}
      <tbody data-testid={bodyTestId}>
        {rows.map((r, i) => (
          <Fragment key={rowKey(r)}>
            {before?.(r, i)}
            <tr className={typeof rowClass === 'function' ? rowClass(r) : rowClass} data-testid={rowTestId?.(r)} {...rowAttrs?.(r)} onClick={onRowClick ? () => onRowClick(r) : undefined} tabIndex={rowActivate ? 0 : undefined} onKeyDown={rowActivate && onRowClick ? (e) => { if (e.key === 'Enter') onRowClick(r); } : undefined} {...rowProps?.(r)}>
              {cols.map((c) => (c.rowHeader ? <th key={c.id} scope="row" className={j(tdClass, typeof c.td === 'function' ? c.td(r) : c.td)} style={c.tdStyle?.(r)} {...c.tdAttrs?.(r)}>{c.cell(r)}</th> : <td key={c.id} className={j(tdClass, typeof c.td === 'function' ? c.td(r) : c.td)} style={c.tdStyle?.(r)} {...c.tdAttrs?.(r)}>{c.cell(r)}</td>))}
            </tr>
            {detail?.(r)}
          </Fragment>
        ))}
        {tail}
        {rows.length === 0 && emptyRow}
      </tbody>
      {foot}
    </table>
  );
}
