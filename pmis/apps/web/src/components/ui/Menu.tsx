import * as Popover from '@radix-ui/react-popover';
import { useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { Tip } from '../Tip';

/** DS-4 stage 3: the one dropdown menu. A trigger (any button, passed as `trigger`) opens a panel of items with `role="menu"`; arrow keys, Home and End move between
 *  the enabled items, Escape closes and returns focus to the trigger, and choosing an item closes the menu first and then runs it. It is the Popover + menu panel the
 *  hand-written menus already used, so a converted screen looks the same.
 *  An item with `to` is a router link (a menu of pages). With `grid` the panel is an icon grid with a search box (the "More" menu when the person chose the grid look). */
export interface MenuItem {
  id: string;
  /** Entry text. Absent on a `text` line. */
  label?: ReactNode;
  icon?: ReactNode;
  testid?: string;
  disabled?: boolean;
  danger?: boolean;
  /** A native title tooltip (a disabled item carries the reason it is disabled). */
  title?: string;
  /** Extra classes of this item only. */
  className?: string;
  /** Makes the item a router link to this path; `onSelect` (if any) still runs after the menu closes. */
  to?: string;
  onSelect?: () => void;
  /** Not an entry: a line of text in the panel (why an entry is off, a note). It carries `id` and `testid`, is skipped by the arrow keys and cannot be chosen. */
  text?: ReactNode;
  /** Classes of the text line (default: a muted small line). */
  textClass?: string;
  /** `aria-describedby` of the entry (the id of a text line that says why it is disabled). */
  describedBy?: string;
}

export interface MenuGrid {
  /** Placeholder and accessible name of the search box. */
  searchLabel: string;
  /** Text shown when the search matches no item. */
  none: string;
  searchTestid?: string;
  noneTestid?: string;
}

export function Menu({ trigger, items, align = 'end', sideOffset = 6, width = 'min-w-56', testid, className = '', panelClass, itemClass, panelLabel, grid, tip, dataMode }: {
  trigger: ReactElement; items: MenuItem[]; align?: 'start' | 'end' | 'center'; sideOffset?: number; width?: string; testid?: string; className?: string;
  /** Replaces the whole panel class string, for a screen whose menu keeps its own panel metrics (z-index, width). */
  panelClass?: string;
  /** Replaces the whole item class string (danger still appends `text-late`). */
  itemClass?: string;
  /** aria-label of the panel, when the screen names its menu. */
  panelLabel?: string;
  /** Icon grid with a search box instead of the list. Item labels must be text to be searched. */
  grid?: MenuGrid;
  /** A tooltip on the trigger. */
  tip?: string;
  /** Written to `data-mode` of the panel. */
  dataMode?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const panel = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const els = [...(panel.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    if (!els.length) return;
    const i = els.indexOf(document.activeElement as HTMLElement);
    const to = e.key === 'ArrowDown' ? (i + 1) % els.length : e.key === 'ArrowUp' ? (i <= 0 ? els.length - 1 : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? els.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    els[to]!.focus();
  };
  const pick = (i: MenuItem) => { setOpen(false); setQ(''); i.onSelect?.(); };
  const needle = q.trim().toLowerCase();
  const text = (i: MenuItem) => (typeof i.label === 'string' ? i.label : '');
  const shown = grid ? items.filter((i) => text(i).toLowerCase().includes(needle)) : items;
  const listCls = (i: MenuItem) => (itemClass ? `${itemClass} ${i.danger ? 'text-late' : ''}` : `flex w-full items-center gap-2 rounded px-2 py-1.5 text-start text-sm hover:bg-hover focus:bg-hover disabled:opacity-50 ${i.danger ? 'text-late' : ''}`).trim();
  const cls = (i: MenuItem) => (grid ? 'flex flex-col items-center gap-1 rounded px-1 py-2 text-center text-xs hover:bg-hover disabled:opacity-50' : `${i.className ? `${i.className} ` : ''}${listCls(i)}`);
  const row = (i: MenuItem) => {
    if (i.text !== undefined) return <p key={i.id} id={i.id} data-testid={i.testid} className={i.textClass ?? 'p-2 text-sm text-mute'}>{i.text}</p>;
    const body = grid
      ? <><span className="grid h-8 w-8 place-items-center rounded bg-accentSoft text-accentText" aria-hidden>{i.icon ?? text(i).slice(0, 1)}</span><span className="line-clamp-2 break-words">{i.label}</span></>
      : <>{i.icon}{i.label}</>;
    const title = i.title ?? (grid ? text(i) : undefined);
    return i.to
      ? <NavLink key={i.id} to={i.to} role="menuitem" data-testid={i.testid} title={title} className={cls(i)} onClick={() => pick(i)}>{body}</NavLink>
      : <button key={i.id} type="button" role="menuitem" disabled={i.disabled} aria-describedby={i.describedBy} data-testid={i.testid} title={title} className={cls(i)} onClick={() => pick(i)}>{body}</button>;
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tip text={tip}><Popover.Trigger asChild>{trigger}</Popover.Trigger></Tip>
      <Popover.Portal>
        <Popover.Content ref={panel} align={align} sideOffset={sideOffset} role="menu" aria-label={panelLabel} onKeyDown={move} data-mode={dataMode}
          className={panelClass ?? `card z-50 ${width} p-1 shadow-lg ${className}`.trim()} data-testid={testid}>
          {grid && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={grid.searchLabel} aria-label={grid.searchLabel} className="input mb-1 w-full" data-testid={grid.searchTestid} />}
          {grid ? <div className="grid grid-cols-3 gap-1">{shown.map(row)}</div> : shown.map(row)}
          {grid && !shown.length && <p className="p-2 text-center text-sm text-mute" data-testid={grid.noneTestid}>{grid.none}</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
