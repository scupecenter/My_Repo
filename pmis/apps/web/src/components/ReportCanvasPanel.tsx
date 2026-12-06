import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ReportRunInput } from '@/api/reports';
import { Tip } from './Tip';

export type CanvasItem = NonNullable<ReportRunInput['canvas']>[number];
type Width = NonNullable<CanvasItem['width']>;
const WIDTHS: Width[] = ['narrow', 'normal', 'wide'];

/** Report Center R3 canvas: choose and order the columns of the report by dragging them (arrow and size buttons do the same by keyboard). */
export function ReportCanvasPanel({ canvas, onChange, columns }: { canvas: CanvasItem[]; onChange: (c: CanvasItem[]) => void; columns: { code: string; label: string }[] }) {
  const { t } = useTranslation();
  const [drag, setDrag] = useState<string | null>(null);
  const label = (code: string) => columns.find((c) => c.code === code)?.label ?? code;
  // No canvas yet means every column is shown, in the report's own order.
  const placed: CanvasItem[] = canvas.length ? canvas.filter((i) => columns.some((c) => c.code === i.code)) : columns.map((c) => ({ code: c.code, width: 'normal' as const }));
  const pool = columns.filter((c) => !placed.some((i) => i.code === c.code));
  const set = (list: CanvasItem[]) => onChange(list.length === columns.length && list.every((i, n) => i.code === columns[n]!.code && (i.width ?? 'normal') === 'normal') ? [] : list);
  const move = (code: string, to: number) => {
    const from = placed.findIndex((i) => i.code === code);
    const item = from >= 0 ? placed[from]! : { code, width: 'normal' as const };
    const rest = placed.filter((i) => i.code !== code);
    rest.splice(Math.max(0, Math.min(to, rest.length)), 0, item);
    set(rest);
  };
  const cycle = (i: CanvasItem) => set(placed.map((p) => (p.code === i.code ? { ...p, width: WIDTHS[(WIDTHS.indexOf(p.width ?? 'normal') + 1) % 3]! } : p)));
  const drop = (to: number) => (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); if (drag) move(drag, to); setDrag(null); };
  const over = (e: React.DragEvent) => e.preventDefault();
  return (
    <details className="card p-3 print:hidden" data-testid="rc-canvas">
      <summary className="cursor-pointer text-sm font-bold"><Tip text={t('reportCenter.canvas_hint')}><span>{t('reportCenter.canvas_title')}</span></Tip></summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        <div>
          <h3 className="text-xs font-bold text-mute">{t('reportCenter.canvas_pool')}</h3>
          <ul className="mt-1 flex min-h-10 flex-wrap gap-1" data-testid="rc-canvas-pool" onDragOver={over} onDrop={(e) => { e.preventDefault(); if (drag) set(placed.filter((i) => i.code !== drag)); setDrag(null); }}>
            {pool.map((c) => (
              <li key={c.code} draggable data-testid={`rc-pool-${c.code}`} onDragStart={() => setDrag(c.code)} className="flex cursor-grab items-center gap-1 rounded border border-line px-2 py-1 text-sm">
                {c.label}
                <button type="button" className="btn px-1" aria-label={t('reportCenter.canvas_add')} data-testid={`rc-pool-add-${c.code}`} onClick={() => move(c.code, placed.length)}><Plus size={12} /></button>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <h3 className="text-xs font-bold text-mute">{t('reportCenter.canvas_page')}</h3>
          <ol className="mt-1 min-h-10 space-y-1 rounded border border-dashed border-line p-1" data-testid="rc-canvas-page" onDragOver={over} onDrop={drop(placed.length)}>
            {placed.length === 0 && <li className="p-1 text-sm text-mute">{t('reportCenter.canvas_empty')}</li>}
            {placed.map((i, n) => (
              <li key={i.code} draggable data-testid={`rc-placed-${i.code}`} onDragStart={() => setDrag(i.code)} onDragOver={over} onDrop={drop(n)} className="flex cursor-grab items-center gap-1 rounded border border-line px-2 py-1 text-sm">
                <span className="flex-1">{label(i.code)}</span>
                <button type="button" className="btn px-1 text-xs" data-testid={`rc-width-${i.code}`} onClick={() => cycle(i)}>{t('reportCenter.canvas_width', { w: t(`reportCenter.w_${i.width ?? 'normal'}`) })}</button>
                <button type="button" className="btn px-1" aria-label={t('reportCenter.canvas_up')} disabled={n === 0} data-testid={`rc-up-${i.code}`} onClick={() => move(i.code, n - 1)}><ArrowUp size={12} /></button>
                <button type="button" className="btn px-1" aria-label={t('reportCenter.canvas_down')} disabled={n === placed.length - 1} data-testid={`rc-down-${i.code}`} onClick={() => move(i.code, n + 1)}><ArrowDown size={12} /></button>
                <button type="button" className="btn px-1" aria-label={t('reportCenter.canvas_hide')} data-testid={`rc-hide-${i.code}`} onClick={() => set(placed.filter((p) => p.code !== i.code))}><X size={12} /></button>
              </li>
            ))}
          </ol>
          {canvas.length > 0 && <button type="button" className="btn mt-1" data-testid="rc-canvas-reset" onClick={() => onChange([])}>{t('reportCenter.canvas_reset')}</button>}
        </div>
      </div>
    </details>
  );
}
