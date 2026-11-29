import { useRef, type ReactNode } from 'react';
import { rememberView, useViewSwitchSettings } from '@/api/viewSwitch';

export interface ViewSwitchOption<T extends string> { value: T; label: ReactNode; testid: string; title?: string }

/**
 * The one view switch of the app (decision U2): a row of buttons, one pressed, that picks how the same records are shown (calendar month/week/day/agenda,
 * register tabs). Same look and keys everywhere: Tab reaches the row, the left and right arrow keys (mirrored in Arabic) move the choice, Home and End jump to
 * the first and last. With `remember` on in Settings > Screens > View switch the last choice of a screen (`id`) is kept on this device.
 */
export function ViewSwitch<T extends string>({ id, label, value, options, onChange, className = '' }: { id: string; label: string; value: T; options: ViewSwitchOption<T>[]; onChange: (v: T) => void; className?: string }) {
  const { remember } = useViewSwitchSettings();
  const ref = useRef<HTMLDivElement>(null);
  const pick = (v: T) => { if (remember) rememberView(id, v); onChange(v); };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const rtl = getComputedStyle(ref.current ?? document.body).direction === 'rtl';
    const i = options.findIndex((o) => o.value === value);
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    const n = e.key === 'Home' ? 0 : e.key === 'End' ? options.length - 1 : Math.min(options.length - 1, Math.max(0, i + step));
    const next = options[n];
    if (!next || next.value === value) return;
    e.preventDefault();
    pick(next.value);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>(`[data-testid="${next.testid}"]`)?.focus());
  };
  return (
    <div ref={ref} className={`flex flex-wrap gap-1 ${className}`} role="group" aria-label={label} onKeyDown={onKeyDown} data-view-switch={id}>
      {options.map((o) => (
        <button key={o.value} type="button" className={`btn px-2 py-1 ${value === o.value ? 'btn-accent' : ''}`} aria-pressed={value === o.value} title={o.title} data-testid={o.testid} onClick={() => pick(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}
