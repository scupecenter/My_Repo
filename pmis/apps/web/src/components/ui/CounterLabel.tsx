import type { HTMLAttributes } from 'react';

/** Adapted Primer foundation: a count pill (Primer CounterLabel) for tabs, menus and lists.
 *  Neutral by default so it never reads as a status; `scheme: 'primary'` tints it with the
 *  design accent. Status words keep using StatusChip and the status tokens. */
export interface CounterLabelProps extends HTMLAttributes<HTMLSpanElement> { scheme?: 'neutral' | 'primary' }
export function CounterLabel({ scheme = 'neutral', className = '', ...rest }: CounterLabelProps) {
  return <span data-scheme={scheme} className={['ui-counter-label', className].filter(Boolean).join(' ')} {...rest} />;
}
