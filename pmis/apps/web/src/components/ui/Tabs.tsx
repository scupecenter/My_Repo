import { useRef, type KeyboardEvent, type ReactNode } from 'react';

/** DS-4 stage 4: the one tab strip. `role="tablist"` with one `role="tab"` button per tab; the chosen tab is the only one in the tab order (roving tabindex), the arrow keys
 *  move between the enabled tabs (in a right-to-left page the arrows follow the reading direction), Home and End jump to the first and last, and the move also chooses the tab.
 *  `underline` is the look of a page's sections (a line under the chosen tab), `pill` the look of a filter or a state switch (the chosen tab is filled).
 *  A tab may be `disabled` (kept in the strip, not chosen, with a `title` to say why). Ids and `aria-controls` are set when `idPrefix` is given, so a panel can name its tab. */
export interface TabItem<K extends string = string> {
  key: K;
  label: ReactNode;
  disabled?: boolean;
  /** A native tooltip (a disabled tab carries the reason it is disabled). */
  title?: string;
  testid?: string;
}

export function Tabs<K extends string>({ tabs, value, onChange, label, testid, variant = 'underline', idPrefix, className = '', wrap = true }: {
  tabs: TabItem<K>[]; value: K; onChange: (key: K) => void;
  /** The accessible name of the strip. */
  label?: string; testid?: string; variant?: 'underline' | 'pill'; idPrefix?: string; className?: string; wrap?: boolean;
}) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const enabled = tabs.filter((x) => !x.disabled);
  const move = (e: KeyboardEvent<HTMLButtonElement>, key: K) => {
    const rtl = getComputedStyle(e.currentTarget).direction === 'rtl';
    const i = enabled.findIndex((x) => x.key === key);
    let to: TabItem<K> | undefined;
    if (e.key === 'ArrowRight') to = enabled[(i + (rtl ? -1 : 1) + enabled.length) % enabled.length];
    else if (e.key === 'ArrowLeft') to = enabled[(i + (rtl ? 1 : -1) + enabled.length) % enabled.length];
    else if (e.key === 'Home') to = enabled[0];
    else if (e.key === 'End') to = enabled[enabled.length - 1];
    if (!to) return;
    e.preventDefault();
    onChange(to.key);
    refs.current[to.key]?.focus();
  };
  const strip = variant === 'underline' ? 'flex gap-1 border-b border-line' : 'flex gap-1';
  return (
    <div role="tablist" aria-label={label} data-testid={testid} className={`${strip} ${wrap ? 'flex-wrap' : ''} ${className}`.trim()}>
      {tabs.map((x) => {
        const on = x.key === value;
        const cls = variant === 'underline'
          ? `px-3 py-2 text-sm font-semibold ${on ? 'border-b-2 border-accent text-ink' : 'text-mute hover:text-ink'}`
          : `btn ${on ? 'btn-accent' : ''}`;
        return (
          <button key={x.key} ref={(el) => { refs.current[x.key] = el; }} type="button" role="tab" id={idPrefix ? `${idPrefix}-tab-${x.key}` : undefined}
            aria-selected={on} aria-controls={idPrefix ? `${idPrefix}-panel-${x.key}` : undefined} aria-disabled={x.disabled || undefined} tabIndex={on ? 0 : -1}
            title={x.title} data-testid={x.testid} data-disabled={x.disabled ? 'true' : undefined}
            className={`${cls} ${x.disabled ? 'cursor-not-allowed opacity-50' : ''}`.trim()}
            onClick={() => { if (!x.disabled) onChange(x.key); }} onKeyDown={(e) => move(e, x.key)}>{x.label}</button>
        );
      })}
    </div>
  );
}
