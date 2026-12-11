import { ArrowDown, ArrowUp } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export interface PanelColumn { code: string; label: string }

interface Props {
  columns: PanelColumn[];
  order: string[];
  widths: Record<string, number>;
  printSeparate: boolean;
  printOrder: string[];
  printWidths: Record<string, number>;
  onMove: (i: number, d: -1 | 1) => void;
  onWidth: (code: string, width: number) => void;
  onPrintSeparate: (v: boolean) => void;
  onPrintMove: (i: number, d: -1 | 1) => void;
  onPrintWidth: (code: string, width: number) => void;
  onSave: () => void;
  onReset: () => void;
  saving: boolean;
  error?: string | null;
}

/** One ordered column list with up/down buttons and a width per column. No drag-and-drop: every order change has a keyboard alternative (m-33, m-36). */
function OrderList({ testid, order, widths, labels, onMove, onWidth }: {
  testid: string; order: string[]; widths: Record<string, number>; labels: Map<string, string>;
  onMove: (i: number, d: -1 | 1) => void; onWidth: (code: string, width: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <ol className="max-h-64 space-y-0.5 overflow-auto rounded border border-line p-2 text-sm" data-testid={testid}>
      {order.map((code, i) => (
        <li key={code} className="flex items-center gap-1">
          <span className="min-w-0 flex-1 truncate">{labels.get(code) ?? code}</span>
          <input className="input w-20" type="number" min={40} max={600} value={widths[code] ?? 120} aria-label={t('reports.layout_width', { column: labels.get(code) ?? code })}
            onChange={(e) => onWidth(code, Number(e.target.value))} data-testid={`${testid}-width-${code}`} />
          <button type="button" className="btn px-1" aria-label={t('reports.up')} disabled={i === 0} onClick={() => onMove(i, -1)} data-testid={`${testid}-up-${code}`}><ArrowUp size={12} aria-hidden /></button>
          <button type="button" className="btn px-1" aria-label={t('reports.down')} disabled={i === order.length - 1} onClick={() => onMove(i, 1)} data-testid={`${testid}-down-${code}`}><ArrowDown size={12} aria-hidden /></button>
        </li>
      ))}
    </ol>
  );
}

/**
 * The report layout panel (R1-4, m-33..m-36): column order and width per column, with a separate print/A4 layout,
 * saved per user. Order changes are up/down buttons (the same pattern the builder already uses), so every ordering
 * has a keyboard alternative and there is no drag-and-drop.
 */
export function ReportLayoutPanel(p: Props) {
  const { t } = useTranslation();
  const labels = new Map(p.columns.map((c) => [c.code, c.label]));
  return (
    <div className="space-y-3 rounded border border-line p-3 text-sm" data-testid="reports-layout">
      <h2 className="text-sm font-bold">{t('reports.layout_title')}</h2>
      <p className="text-mute">{t('reports.layout_note')}</p>
      <div>
        <h3 className="mb-1 font-semibold">{t('reports.layout_screen')}</h3>
        <OrderList testid="reports-layout-screen" order={p.order} widths={p.widths} labels={labels} onMove={p.onMove} onWidth={p.onWidth} />
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={p.printSeparate} onChange={(e) => p.onPrintSeparate(e.target.checked)} data-testid="reports-layout-print-separate" />
        {t('reports.layout_print_separate')}
      </label>
      {p.printSeparate && (
        <div>
          <h3 className="mb-1 font-semibold">{t('reports.layout_print')}</h3>
          <OrderList testid="reports-layout-print" order={p.printOrder} widths={p.printWidths} labels={labels} onMove={p.onPrintMove} onWidth={p.onPrintWidth} />
        </div>
      )}
      {p.error && <p className="text-bad" role="alert" data-testid="reports-layout-error">{p.error}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn btn-primary" disabled={p.saving} onClick={p.onSave} data-testid="reports-layout-save">{t('reports.layout_save')}</button>
        <button type="button" className="btn" disabled={p.saving} onClick={p.onReset} data-testid="reports-layout-reset">{t('reports.layout_reset')}</button>
      </div>
    </div>
  );
}
