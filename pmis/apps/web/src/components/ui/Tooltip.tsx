import { cloneElement, isValidElement, useId, useState, type ReactElement, type ReactNode } from 'react';

/** Adapted Primer foundation: a tooltip. Shows on hover and on keyboard focus of the
 *  wrapped control, and names it through aria-describedby while it exists. The text is
 *  the caller's (i18n); nothing is announced that the caller did not write. */
export interface TooltipProps { text: ReactNode; children: ReactNode; className?: string }

export function Tooltip({ text, children, className = '' }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const child = isValidElement(children)
    ? cloneElement(children as ReactElement<{ 'aria-describedby'?: string }>, { 'aria-describedby': open ? id : undefined })
    : children;
  return (
    <span className={['ui-tooltip-root', className].filter(Boolean).join(' ')}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}>
      {child}
      {open && <span role="tooltip" id={id} className="ui-tooltip">{text}</span>}
    </span>
  );
}
