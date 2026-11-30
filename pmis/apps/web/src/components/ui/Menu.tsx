import * as Popover from '@radix-ui/react-popover';
import { useRef, useState, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';

/** DS-4 stage 3: the one dropdown menu. A trigger (any button, passed as `trigger`) opens a panel of items with `role="menu"`; arrow keys, Home and End move between
 *  the enabled items, Escape closes and returns focus to the trigger, and choosing an item closes the menu first and then runs it. It is the Popover + menu panel the
 *  hand-written menus already used, so a converted screen looks the same. */
export interface MenuItem {
  id: string;
  label: ReactNode;
  icon?: ReactNode;
  testid?: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export function Menu({ trigger, items, align = 'end', testid, className = '' }: { trigger: ReactElement; items: MenuItem[]; align?: 'start' | 'end' | 'center'; testid?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    const els = [...(panel.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])];
    if (!els.length) return;
    const i = els.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.key === 'ArrowDown' ? (i + 1) % els.length : e.key === 'ArrowUp' ? (i <= 0 ? els.length - 1 : i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? els.length - 1 : -1;
    if (to < 0) return;
    e.preventDefault();
    els[to]!.focus();
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>{trigger}</Popover.Trigger>
      <Popover.Portal>
        <Popover.Content ref={panel} align={align} sideOffset={6} role="menu" onKeyDown={move} className={`card z-50 min-w-56 p-1 shadow-lg ${className}`.trim()} data-testid={testid}>
          {items.map((i) => (
            <button key={i.id} type="button" role="menuitem" disabled={i.disabled} data-testid={i.testid}
              className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-start text-sm hover:bg-hover focus:bg-hover disabled:opacity-50 ${i.danger ? 'text-late' : ''}`.trim()}
              onClick={() => { setOpen(false); i.onSelect(); }}>{i.icon}{i.label}</button>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
