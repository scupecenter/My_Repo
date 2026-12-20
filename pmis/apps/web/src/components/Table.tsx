import type { ReactNode, TableHTMLAttributes } from 'react';

/** The plain semantic table for small read-only summaries (dashboard panels):
 *  record lists use WideTable or a register grid instead. The accessible name
 *  comes from the caption prop or a <caption> first child, as everywhere. */
export function Table({ caption, children, ...props }: TableHTMLAttributes<HTMLTableElement> & { caption?: ReactNode }) {
  return (
    <table {...props}>
      {caption && <caption className="sr-only">{caption}</caption>}
      {children}
    </table>
  );
}
