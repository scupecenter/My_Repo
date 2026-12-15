import type { ReactNode } from 'react';
import { Button, type ButtonPriority, type ButtonSize } from './Button';
import { useFloatingPanel } from './useFloatingPanel';

/** Adapted Primer foundation: a popover panel anchored to its trigger. Escape and an
 *  outside press close it and return focus to the trigger; alignment is logical
 *  (inline start/end), so it mirrors in RTL. The panel content is the caller's. */
export interface PopoverProps {
  label: ReactNode;
  title: string;
  children: ReactNode;
  align?: 'start' | 'end';
  priority?: ButtonPriority;
  size?: ButtonSize;
  className?: string;
  testid?: string;
}

export function Popover({ label, title, children, align = 'start', priority = 'secondary', size = 'md', className = '', testid }: PopoverProps) {
  const { open, setOpen, root, trigger, uid } = useFloatingPanel();
  return (
    <span ref={root} className={['ui-menu-root', className].filter(Boolean).join(' ')}>
      <Button ref={trigger} priority={priority} size={size} data-testid={testid} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? uid : undefined}
        onClick={() => setOpen((o) => !o)}>
        {label}
      </Button>
      {open && (
        <span role="dialog" aria-label={title} id={uid} data-align={align} className="ui-popover pop"
          onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setOpen(false); trigger.current?.focus(); } }}>
          {children}
        </span>
      )}
    </span>
  );
}
