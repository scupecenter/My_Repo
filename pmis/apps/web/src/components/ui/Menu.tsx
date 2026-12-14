import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button, type ButtonPriority, type ButtonSize } from './Button';

/** Adapted Primer foundation: a simple dropdown menu. The trigger is the one Button;
 *  the panel uses the existing floating-panel tokens (.pop) and logical alignment, so it
 *  opens from the inline start (or end) and mirrors in RTL. Escape and an outside press
 *  close it; arrows move between items. Choosing an item only calls the caller's handler. */
export interface MenuItem { id: string; label: ReactNode; hint?: ReactNode; disabled?: boolean; danger?: boolean; onSelect: () => void }
export interface MenuProps {
  label: ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
  priority?: ButtonPriority;
  size?: ButtonSize;
  className?: string;
  testid?: string;
}
export function Menu({ label, items, align = 'start', priority = 'secondary', size = 'md', className = '', testid }: MenuProps) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const uid = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open ]);
  const focusItem = (i: number) => itemRefs.current[i]?.focus();
  const step = (from: number, delta: number) => {
    for (let n = 1; n <= items.length; n++) {
      const i = (from + delta * n + items.length * n) % items.length;
      if (!items[i].disabled) return focusItem(i);
    }
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    if (e.key === 'Escape') { e.preventDefault(); setOpen(false); trigger.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); step(i, 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); step(i, -1); }
    else if (e.key === 'Home') { e.preventDefault(); step(-1, 1); }
    else if (e.key === 'End') { e.preventDefault(); step(items.length, -1); }
  };
  return (
    <span ref={root} className={['ui-menu-root', className].filter(Boolean).join(' ')}>
      <Button ref={trigger} priority={priority} size={size} data-testid={testid} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? uid : undefined}
        onClick={() => setOpen((o) => !o)} onKeyDown={(e) => { if (e.key === 'ArrowDown' && !open) { e.preventDefault(); setOpen(true); requestAnimationFrame(() => step(-1, 1)); } }}>
        <span>{label}</span><ChevronDown aria-hidden="true" size={14} />
      </Button>
      {open && (
        <span role="menu" id={uid} data-align={align} className="ui-menu pop">
          {items.map((item, i) => (
            <button key={item.id} ref={(el) => { itemRefs.current[i] = el; }} type="button" role="menuitem" disabled={item.disabled}
              data-testid={`menu-item-${item.id}`} className={item.danger ? 'ui-menu-item ui-menu-item-danger' : 'ui-menu-item'}
              onKeyDown={(e) => onKey(e, i)}
              onClick={() => { setOpen(false); item.onSelect(); }}>
              <span className="ui-menu-item-label">{item.label}</span>
              {item.hint !== undefined && <span className="ui-menu-item-hint">{item.hint}</span>}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
