import { X } from 'lucide-react';
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Tip } from './Tip';

export type ListDetailItem = { id: string; title: string; sub?: string; badge?: ReactNode };

const WIDTH: Record<'narrow' | 'medium' | 'wide', string> = { narrow: 'lg:grid-cols-[minmax(0,1fr)_22rem]', medium: 'lg:grid-cols-[minmax(0,1fr)_30rem]', wide: 'lg:grid-cols-[minmax(0,1fr)_40rem]' };

/**
 * V-3: one reusable list and detail split. The list is a listbox on the start side, the chosen row opens in a pane on the end side
 * (below the list on a phone). J and K (or the arrow keys) move the choice, Escape closes the pane. Layout only: the rows and the pane content
 * come from the screen, so what a person sees here is exactly what the screen already lets them see. The side peek of other screens must reuse this component.
 */
export function ListDetail({ items, selected, onSelect, detail, width = 'medium', openFirst = false, testid, footer, listLabel, paneLabel }: {
  items: ListDetailItem[]; selected: string; onSelect: (id: string) => void; detail: (id: string) => ReactNode;
  width?: 'narrow' | 'medium' | 'wide'; openFirst?: boolean; testid: string; footer?: ReactNode;
  /** names of the two sides for screen readers; the Sites defaults stay for the first adopter */
  listLabel?: string; paneLabel?: string;
}) {
  const { t } = useTranslation();
  const list = useRef<HTMLUListElement>(null);
  const idx = items.findIndex((x) => x.id === selected);
  useEffect(() => { if (openFirst && !selected && items.length) onSelect(items[0].id); }, [openFirst, selected, items, onSelect]);
  const move = useCallback((d: number) => {
    if (!items.length) return;
    const n = idx < 0 ? (d > 0 ? 0 : items.length - 1) : Math.min(items.length - 1, Math.max(0, idx + d));
    onSelect(items[n].id);
    list.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(items[n].id)}"]`)?.scrollIntoView?.({ block: 'nearest' });
  }, [items, idx, onSelect]);
  const key = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Escape' && selected) { e.preventDefault(); onSelect(''); }
  };
  return (
    <div className={`grid gap-3 ${selected ? WIDTH[width] : ''}`} data-testid={testid} data-pane={selected ? 'open' : 'closed'}>
      <div className="card overflow-hidden">
        <ul ref={list} role="listbox" aria-label={listLabel ?? t('listDetail.list')} tabIndex={0} onKeyDown={key} data-testid={`${testid}-list`} className="max-h-[70vh] overflow-auto outline-none focus-visible:ring-2 focus-visible:ring-accent">
          {items.map((it) => (
            <li key={it.id} role="option" aria-selected={it.id === selected} data-id={it.id} data-testid={`${testid}-row-${it.id}`} onClick={() => onSelect(it.id)}
              className={`flex cursor-pointer items-center gap-2 border-b border-line px-3 py-2 ${it.id === selected ? 'bg-accentSoft' : 'hover:bg-black/5'}`}>
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold">{it.title}</span>{it.sub && <span className="block truncate text-xs text-mute">{it.sub}</span>}</span>
              {it.badge}
            </li>
          ))}
        </ul>
        {footer}
      </div>
      {selected && (
        <aside className="card space-y-2 p-3" role="complementary" aria-label={paneLabel ?? t('listDetail.pane')} data-testid={`${testid}-pane`}>
          <div className="flex justify-end">
            <Tip text={t('listDetail.close')}><button type="button" className="btn px-2 py-1" aria-label={t('listDetail.close')} data-testid={`${testid}-close`} onClick={() => onSelect('')}><X size={14} aria-hidden /></button></Tip>
          </div>
          {detail(selected)}
        </aside>
      )}
    </div>
  );
}
