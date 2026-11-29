import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { Tip } from './Tip';

export type SegItem = { id: string; label: string; hint?: string; icon?: ReactNode; testid: string };

/**
 * LI-8: one segmented control for a short list of modes (List, Board, Calendar, Map) or of choices (Yes, No, All). Items with an icon show the icon and
 * a tooltip with the name; items without an icon show their label. Radio group semantics: one item is on, the arrows, Home and End move the focus
 * and pick. The caller owns the value, the test ids and any overflow (the Layout panel lists the modes that do not fit under More views).
 */
export function IconSegmented({ items, value, onChange, label, testid }: {
  items: SegItem[]; value: string; onChange: (id: string) => void; label: string; testid: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const go = (i: number) => { const n = (i + items.length) % items.length; refs.current[n]?.focus(); onChange(items[n].id); };
  const onKey = (e: KeyboardEvent, i: number) => {
    const rtl = document.documentElement.dir === 'rtl';
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); go(i + (e.key === 'ArrowRight' && rtl ? -1 : 1)); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); go(i + (e.key === 'ArrowLeft' && rtl ? 1 : -1)); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(items.length - 1); }
  };
  const anyOn = items.some((o) => o.id === value);
  return (
    <div role="radiogroup" aria-label={label} data-testid={testid} className="inline-flex items-center overflow-hidden rounded border border-line">
      {items.map((o, i) => {
        const on = o.id === value;
        const btn = (
          <button key={o.id} ref={(el) => { refs.current[i] = el; }} type="button" role="radio" aria-checked={on} tabIndex={on || (!anyOn && i === 0) ? 0 : -1} data-testid={o.testid}
            aria-label={o.label} onKeyDown={(e) => onKey(e, i)} onClick={() => { if (!on) onChange(o.id); }}
            className={`flex items-center gap-1 px-2 py-1 text-xs focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent ${i > 0 ? 'border-s border-line' : ''} ${on ? 'bg-accentSoft text-accentText' : 'hover:bg-hover'}`}>
            {o.icon ?? o.label}
          </button>
        );
        return o.icon ? <Tip key={o.id} text={o.hint ? `${o.label}: ${o.hint}` : o.label}>{btn}</Tip> : btn;
      })}
    </div>
  );
}
