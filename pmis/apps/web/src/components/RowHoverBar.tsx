import { Copy, Pencil, Repeat, UserPlus } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRowQuickSettings } from '@/api/rowQuick';
import { DUPLICATE_EVENT } from '@/lib/registerDuplicate';
import { ctxControls, newControl, rowFrom, type CtxAction } from '@/lib/rowNav';
import { isTyping } from '@/lib/shortcuts';
import { Tip } from './Tip';

const ICON = { edit: Pencil, assign: UserPlus, status: Repeat, duplicate: Copy } as const;
const NAMES = ['edit', 'assign', 'status', 'duplicate'] as const;

/**
 * LI-7: quick actions on a hovered list row, and key C for a new row. Settings > Screens > Interface > Row quick actions, "Show quick actions when the pointer rests on a row"
 * (off by default). It adds no action of its own: it shows the controls the row already has (the ones the right-click menu uses: edit, assign, change status and
 * the duplicate of a register row), so what a person may do is unchanged and a row without a control shows no button. Delete stays in the menu, which asks to confirm.
 * Pointers that cannot hover (touch) do not get it.
 */
export function RowQuick() {
  const { t } = useTranslation();
  const { hover_actions: on, add_key: addKey } = useRowQuickSettings();
  const [at, setAt] = useState<{ row: HTMLElement; x: number; y: number } | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!addKey) return;
    // C starts a new row: the inline add row of the screen when it has one (its first field), otherwise the screen's own New button, as N does
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'c' || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || isTyping(e.target) || document.querySelector('[role="dialog"]')) return;
      const inline = document.querySelector<HTMLElement>('[data-row-add] input:not(:disabled),[data-row-add] select:not(:disabled),[data-testid$="-add-row"] input:not(:disabled)');
      const c = inline ?? newControl();
      if (!c) return;
      e.preventDefault();
      if (inline) { inline.scrollIntoView?.({ block: 'nearest' }); inline.focus(); } else c.click();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [addKey]);
  useEffect(() => {
    if (!on || typeof window === 'undefined' || !window.matchMedia?.('(hover: hover)').matches) return;
    let timer = 0;
    const show = (row: HTMLElement) => {
      const r = row.getBoundingClientRect();
      const rtl = document.documentElement.dir === 'rtl';
      setAt({ row, x: Math.round(rtl ? r.left + 8 : r.right - 8), y: Math.round(r.top + r.height / 2) });
    };
    const over = (e: MouseEvent) => {
      window.clearTimeout(timer);
      if (bar.current?.contains(e.target as Node)) return;
      const row = rowFrom(e.target);
      if (!row || document.querySelector('[role="dialog"],[role="menu"]')) { timer = window.setTimeout(() => setAt(null), 120); return; }
      if (Object.keys(ctxControls(row)).length === 0 && !row.dataset.rowDuplicate) { setAt(null); return; }
      show(row);
    };
    const hide = () => setAt(null);
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAt(null); };
    window.addEventListener('mouseover', over);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('keydown', esc);
    return () => { window.clearTimeout(timer); window.removeEventListener('mouseover', over); window.removeEventListener('scroll', hide, true); window.removeEventListener('keydown', esc); };
  }, [on]);
  if (!on || !at || !at.row.isConnected) return null;
  const acts = ctxControls(at.row);
  const dup = at.row.dataset.rowDuplicate;
  const items = NAMES.filter((n) => (n === 'duplicate' ? !!dup || !!acts.duplicate : !!acts[n as CtxAction]));
  if (items.length === 0) return null;
  const rtl = document.documentElement.dir === 'rtl';
  const run = (n: (typeof NAMES)[number]) => {
    setAt(null);
    if (n === 'duplicate' && dup) { window.dispatchEvent(new CustomEvent(DUPLICATE_EVENT, { detail: { id: dup } })); return; }
    acts[n as CtxAction]?.click();
  };
  return (
    <div ref={bar} role="toolbar" aria-label={t('rowQuick.label')} data-testid="row-hover-bar" onMouseLeave={() => setAt(null)}
      style={{ position: 'fixed', top: at.y, left: at.x, transform: `translate(${rtl ? '0' : '-100%'}, -50%)` }} className="card motion-pop z-overlay-lo flex gap-0.5 p-0.5 shadow-md">
      {items.map((n) => {
        const Icon = ICON[n];
        const label = t(`rowActions.act_${n}`, { defaultValue: t('rowActions.duplicate') });
        return (
          <Tip key={n} text={label}>
            <button type="button" className="btn px-1.5 py-1" data-testid={`row-hover-${n}`} aria-label={label} onClick={() => run(n)}><Icon size={14} aria-hidden /></button>
          </Tip>
        );
      })}
    </div>
  );
}
