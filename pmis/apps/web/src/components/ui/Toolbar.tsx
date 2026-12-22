import { Children, isValidElement, type HTMLAttributes, type ReactNode } from 'react';

/** DS-4 stage 1: the one toolbar row (DS-1 uses this). A flex row with logical spacing, so it mirrors in RTL. `role="toolbar"` needs a label.
 *  A toolbar holds at most one primary button: a second one is reported in development. `end` content sits at the far end of the row. */
export function Toolbar({ label, end, className = '', children, ...rest }: Omit<HTMLAttributes<HTMLDivElement>, 'children'> & { label: string; end?: ReactNode; children?: ReactNode }) {
  if (import.meta.env.DEV) {
    const primaries = Children.toArray(children).filter((c) => isValidElement(c) && (c.props as { priority?: string }).priority === 'primary').length;
    if (primaries > 1) console.warn(`Toolbar "${label}" holds ${primaries} primary buttons; keep one.`);
  }
  return (
    <div role="toolbar" aria-label={label} className={['toolbar-one-size flex flex-wrap items-center gap-2', className].filter(Boolean).join(' ')} {...rest}>
      {children}
      {end && <div className="ms-auto flex items-center gap-2">{end}</div>}
    </div>
  );
}
