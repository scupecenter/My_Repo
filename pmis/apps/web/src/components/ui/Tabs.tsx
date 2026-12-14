import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Badge } from './Badge';

/** Adapted Primer foundation: simple, clear tabs. Controlled or uncontrolled; the caller
 *  keeps owning what each tab shows. Arrow keys follow the reading direction (RTL aware),
 *  Home/End jump to the ends, and only the selected tab is in the tab order. */
export interface TabItem { id: string; label: ReactNode; badge?: ReactNode; disabled?: boolean }
export interface TabsProps {
  label: string;
  items: TabItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  className?: string;
}
export function Tabs({ label, items, value, defaultValue, onChange, className = '' }: TabsProps) {
  const uid = useId();
  const [own, setOwn] = useState(defaultValue ?? items.find((i) => !i.disabled)?.id);
  const current = value ?? own;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const pick = (id: string, focus = false) => {
    if (value === undefined) setOwn(id);
    onChange?.(id);
    if (focus) refs.current[items.findIndex((i) => i.id === id)]?.focus();
  };
  const step = (from: number, delta: number) => {
    for (let n = 1; n <= items.length; n++) {
      const i = (from + delta * n + items.length * n) % items.length;
      if (!items[i].disabled) return pick(items[i].id, true);
    }
  };
  const onKey = (e: KeyboardEvent, i: number) => {
    const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
    if (e.key === 'ArrowRight') { e.preventDefault(); step(i, rtl ? -1 : 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); step(i, rtl ? 1 : -1); }
    else if (e.key === 'Home') { e.preventDefault(); const f = items.find((x) => !x.disabled); if (f) pick(f.id, true); }
    else if (e.key === 'End') { e.preventDefault(); const l = [...items].reverse().find((x) => !x.disabled); if (l) pick(l.id, true); }
  };
  return (
    <div role="tablist" aria-label={label} className={['ui-tabs', className].filter(Boolean).join(' ')}>
      {items.map((item, i) => (
        <button key={item.id} ref={(el) => { refs.current[i] = el; }} type="button" role="tab" id={`${uid}-${item.id}`}
          aria-selected={current === item.id} tabIndex={current === item.id ? 0 : -1} disabled={item.disabled}
          data-testid={`tab-${item.id}`} className="ui-tab" onClick={() => pick(item.id)} onKeyDown={(e) => onKey(e, i)}>
          <span>{item.label}</span>
          {item.badge !== undefined && <Badge>{item.badge}</Badge>}
        </button>
      ))}
    </div>
  );
}
