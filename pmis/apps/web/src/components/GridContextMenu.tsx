import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

export interface GridMenuItem {
  id: string;
  label: string;
  hint?: string;
  disabled?: boolean;
  onSelect: () => void;
}

/**
 * C3-3: the register grid's context menu — copy, copy with headers, fill down and cut over the selected
 * range(s), nothing else. Paste is deliberately absent: a browser will not let a menu read the clipboard,
 * so Ctrl+V stays the paste path and the menu says so. Opens by right-click, the Menu key, Shift+F10 or a
 * long press (the grid owns those gestures); arrows move, Enter chooses, Escape closes and returns focus.
 * The menu follows the page direction, so it is RTL-correct without a second layout.
 */
export function GridContextMenu({ open, x, y, items, onClose }: {
  open: boolean;
  x: number;
  y: number;
  items: GridMenuItem[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const first = box.current?.querySelector<HTMLButtonElement>('[role="menuitem"]:not([disabled])');
    first?.focus();
    const away = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) onClose(); };
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open, onClose]);
  if (!open) return null;
  const move = (dir: 1 | -1) => {
    const all = [...(box.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const i = all.indexOf(document.activeElement as HTMLButtonElement);
    all[(i + dir + all.length) % all.length]?.focus();
  };
  return (
    <div
      ref={box}
      role="menu"
      aria-label={t('gridmenu.title')}
      data-testid="grid-context-menu"
      className="card fixed z-[80] min-w-52 space-y-0.5 p-1 shadow-lg"
      style={{ insetInlineStart: Math.max(8, Math.min(x, window.innerWidth - 224)), top: Math.max(8, Math.min(y, window.innerHeight - 240)) }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
        else if (e.key === 'Tab') onClose();
      }}
    >
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          disabled={item.disabled}
          data-testid={`grid-menu-${item.id}`}
          className="flex w-full items-center justify-between gap-4 rounded px-2 py-1.5 text-start text-sm hover:bg-hover focus-visible:bg-hover disabled:opacity-40"
          onClick={() => { item.onSelect(); onClose(); }}
        >
          <span>{item.label}</span>
          {item.hint && <span className="text-xs text-mute">{item.hint}</span>}
        </button>
      ))}
      <p className="border-t border-line px-2 py-1.5 text-xs text-mute" data-testid="grid-menu-paste-note">{t('gridmenu.paste_note')}</p>
    </div>
  );
}
