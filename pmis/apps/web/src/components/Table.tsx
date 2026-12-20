import type { TableHTMLAttributes } from 'react';

/** The plain semantic table for small read-only summaries (dashboard panels):
 *  record lists use WideTable or a register grid instead. */
export function Table(props: TableHTMLAttributes<HTMLTableElement>) {
  return <table {...props} />;
}
