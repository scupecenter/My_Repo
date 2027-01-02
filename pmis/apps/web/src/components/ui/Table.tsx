import type { HTMLAttributes, TableHTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import type { CSSProperties } from 'react';
import { CARBON_CONTROL_HEIGHTS, CARBON_ROW_HEIGHTS, DEFAULT_UI_DENSITY, resolveUiDensity, uiDensityFromTableDensity, type UiDensity } from './density';

/** Adapted Carbon foundation: a plain semantic table with a sticky header, zebra rows and
 *  density spacing (comfortable by default, compact optional). It wraps a real <table>, so
 *  sorting, selection, permissions, the collective filter and every column behaviour stay
 *  with the caller and with TableKit/TableStandard; this is only the shared presentation. */
interface TableProps extends TableHTMLAttributes<HTMLTableElement> { density?: UiDensity | 'normal'; zebra?: boolean; /** human name of the table, announced as its caption (visually hidden: the screen heading already shows it) */ caption?: string }
export function Table({ density: densityProp = DEFAULT_UI_DENSITY, zebra = true, caption, className = '', children, ...rest }: TableProps) {
  const density = densityProp === 'normal' ? uiDensityFromTableDensity(densityProp) : resolveUiDensity(densityProp);
  return (
    <div className="ui-table-wrap" data-density={density} data-carbon-table={density} style={{ '--ui-row-h': `${CARBON_ROW_HEIGHTS[density]}px`, '--ui-control-h': `${CARBON_CONTROL_HEIGHTS[density]}px` } as CSSProperties}>
      <table className={['ui-table', zebra ? 'ui-table-zebra' : '', className].filter(Boolean).join(' ')} {...rest}>
        {caption && <caption className="sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  );
}
export function THead({ className = '', ...rest }: HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={['ui-table-head', className].filter(Boolean).join(' ')} {...rest} />;
}
export function TBody(props: HTMLAttributes<HTMLTableSectionElement>) { return <tbody {...props} />; }
export function Tr({ className = '', ...rest }: HTMLAttributes<HTMLTableRowElement>) {
  return <tr className={['ui-table-row', className].filter(Boolean).join(' ')} {...rest} />;
}
export function Th({ className = '', scope = 'col', ...rest }: ThHTMLAttributes<HTMLTableCellElement>) {
  return <th scope={scope} className={['ui-table-th', className].filter(Boolean).join(' ')} {...rest} />;
}
export function Td({ className = '', ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={['ui-table-td', className].filter(Boolean).join(' ')} {...rest} />;
}
