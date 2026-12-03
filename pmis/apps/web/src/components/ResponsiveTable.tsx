import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';

/**
 * A plain table that scrolls sideways inside its card and, on a narrow screen (below 768px), shows each row as a card with the column name above each value.
 * The column names are read from the header cells after every render, so a screen keeps writing an ordinary table. A table without a header row only scrolls.
 * Not for the shared register tables (StandardTable, TableStandard): those keep their own layout.
 */
export function ResponsiveTable({ children, className = '', ...rest }: ComponentPropsWithoutRef<'table'>) {
  const ref = useRef<HTMLTableElement>(null);
  useLayoutEffect(() => {
    const tb = ref.current;
    if (!tb) return;
    const heads = Array.from(tb.tHead?.rows[0]?.cells ?? []).map((c) => (c.textContent ?? '').trim());
    if (!heads.length) { tb.classList.remove('tbl-cards'); return; }
    tb.classList.add('tbl-cards');
    Array.from(tb.tBodies).forEach((body) => Array.from(body.rows).forEach((row) => {
      let col = 0;
      Array.from(row.cells).forEach((cell) => {
        if (cell.colSpan > 1) { cell.removeAttribute('data-label'); col += cell.colSpan; return; }
        const h = heads[col];
        if (h) cell.setAttribute('data-label', h); else cell.removeAttribute('data-label');
        col += 1;
      });
    }));
  });
  return <div className="overflow-x-auto"><table ref={ref} className={className} {...rest}>{children}</table></div>;
}
