import { useState, type DragEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { RegisterDefinition, RegisterField, RegisterRecord } from '@/api/types';
import { useRagThresholds } from '@/api/ragThresholds';
import { ragContext } from '@/lib/rag';
import { BAND_TONE, riskBandOf, type RiskThresholds } from '@/lib/riskBands';

/**
 * N-077: the editable risk matrix of a register that has a probability and an impact (the Risks register). One view of the same records as the list:
 * the 5 x 5 grid with each risk in its cell, and a risk dragged to another cell is re-rated through the normal edit path (If-Match, field rules, the
 * server has the last word). Alt + arrow keys move a focused risk one cell for keyboard users. Risks without a valid rating wait below the grid
 * and can be dropped into a cell to rate them. No new permission: the caller needs `edit` on the record and an unlocked probability and impact.
 */
export const RATING_FIELDS = ['probability', 'impact'] as const;
const STEPS = [1, 2, 3, 4, 5] as const;

/** True when the register has the two rating fields (numbers), so the matrix view is offered. */
export const hasRiskMatrix = (def: RegisterDefinition): boolean => RATING_FIELDS.every((c) => def.fields.some((f) => f.code === c && f.type === 'number'));

const rating = (v: unknown): number | null => (typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5 ? v : null);

export function RegisterRiskMatrix({ def, records, onOpen, onMove, onRefused, partial, admin }: {
  def: RegisterDefinition;
  records: RegisterRecord[];
  onOpen: (id: string) => void;
  onMove?: (r: RegisterRecord, probability: number, impact: number) => void;
  onRefused?: (why: string) => void;
  partial: { shown: number; total: number } | null;
  admin: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [dragId, setDragId] = useState<string | null>(null);
  // ENG-19 (0.15.2860): the band edges come from the risk_matrix context of the shared thresholds store (the catalogue default until an admin saves one).
  const ragQ = useRagThresholds();
  const riskCtx = ragContext(ragQ.data?.items, 'risk_matrix');
  const riskTh: RiskThresholds | undefined = riskCtx ? { green: riskCtx.green, amber: riskCtx.amber } : undefined;
  const field = (code: string): RegisterField | undefined => def.fields.find((f) => f.code === code);
  const title = (r: RegisterRecord): string => {
    const f = def.fields.find((y) => y.in_list && !RATING_FIELDS.includes(y.code as never) && typeof r.data[y.code] === 'string' && r.data[y.code] !== '');
    return f ? String(r.data[f.code]) : '';
  };
  const placed = records.filter((r) => rating(r.data.probability) !== null && rating(r.data.impact) !== null);
  const unrated = records.filter((r) => !placed.includes(r));
  const inCell = (p: number, i: number) => placed.filter((r) => r.data.probability === p && r.data.impact === i);
  const refusal = (r: RegisterRecord, p: number, i: number): string | null => {
    if (r.data.probability === p && r.data.impact === i) return t('regviews.drag_same');
    if (r.locked && !admin) return t('regviews.drag_locked');
    for (const c of RATING_FIELDS) { const f = field(c); if (!f || f.read_only || (f.locked && !admin)) return t('regviews.drag_field_locked'); }
    if (!r.allowed_actions?.includes('edit')) return t('regviews.drag_no_edit');
    return null;
  };
  const move = (r: RegisterRecord, p: number, i: number) => {
    const why = refusal(r, p, i);
    if (why) { if (!(r.data.probability === p && r.data.impact === i)) onRefused?.(why); return; }
    onMove?.(r, p, i);
  };
  const dragging = dragId ? records.find((x) => x.id === dragId) : undefined;
  const onDrop = (p: number, i: number) => (e: DragEvent) => {
    e.preventDefault();
    const r = records.find((x) => x.id === (e.dataTransfer.getData('text/plain') || dragId));
    setDragId(null);
    if (r) move(r, p, i);
  };
  const onKey = (r: RegisterRecord) => (e: KeyboardEvent) => {
    if (!e.altKey || !onMove) return;
    const rtl = typeof document !== 'undefined' && document.documentElement.dir === 'rtl';
    const p0 = rating(r.data.probability), i0 = rating(r.data.impact);
    if (p0 === null || i0 === null) return;
    const dp = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    const di = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    if (!dp && !di) return;
    e.preventDefault();
    const p = Math.min(5, Math.max(1, p0 + dp)), i = Math.min(5, Math.max(1, i0 + di));
    if (p !== p0 || i !== i0) move(r, p, i);
  };
  const chip = (r: RegisterRecord) => {
    const band = riskBandOf(r.data.probability, r.data.impact, riskTh);
    const label = [r.data.risk_id, title(r)].filter((x) => x !== undefined && x !== '').join(' ');
    return (
      <button key={r.id} type="button" onClick={() => onOpen(r.id)} onKeyDown={onKey(r)} data-testid={`risk-chip-${r.id}`} data-band={band ?? ''}
        {...(onMove ? { draggable: true, onDragStart: (e: DragEvent) => { e.dataTransfer.setData('text/plain', r.id); e.dataTransfer.effectAllowed = 'move'; setDragId(r.id); }, onDragEnd: () => setDragId(null) } : {})}
        className="block w-full truncate rounded border border-line bg-card px-1 py-0.5 text-start text-xs hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
        aria-label={t('riskmx.chip', { label })} title={label}>
        {label || r.id.slice(0, 8)}
      </button>
    );
  };
  const hint = (p: number, i: number): string => {
    if (!dragging) return '';
    return refusal(dragging, p, i) ? 'opacity-50' : 'outline outline-2 outline-accent';
  };
  return (
    <section className="space-y-2" data-testid="risk-matrix" aria-label={t('riskmx.label', { name: (i18n.language === 'ar' && def.name_ar) || def.name_en })}>
      <div className="flex flex-wrap items-center gap-2">
        {partial && <span className="chip bg-waitBg text-waitInk" role="note" data-testid="risk-matrix-partial">{t('regviews.partial', { shown: partial.shown, total: partial.total })}</span>}
        <span className="ms-auto text-xs text-mute" data-testid="risk-matrix-note">{onMove ? t('riskmx.drag_note') : t('riskmx.read_only')}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] table-fixed border-separate border-spacing-1 text-sm" data-testid="risk-matrix-grid">
          <thead>
            <tr>
              <th className="w-24 p-1 text-start text-xs text-mute">{t('dash.f13.probability')} / {t('dash.f13.impact')}</th>
              {STEPS.map((i) => <th key={i} className="p-1 text-center text-xs text-mute">{i}</th>)}
            </tr>
          </thead>
          <tbody>
            {[...STEPS].reverse().map((p) => (
              <tr key={p}>
                <th className="p-1 text-start text-xs text-mute">{p}</th>
                {STEPS.map((i) => {
                  const band = riskBandOf(p, i, riskTh) ?? 'low';
                  const list = inCell(p, i);
                  return (
                    <td key={i} data-testid={`risk-cell-${p}-${i}`} data-band={band} data-count={list.length} title={`${p} x ${i} = ${p * i}`}
                      className={`h-20 rounded-sm align-top p-1 ${BAND_TONE[band]} ${hint(p, i)}`}
                      {...(onMove ? { onDragOver: (e: DragEvent) => e.preventDefault(), onDrop: onDrop(p, i) } : {})}>
                      <div className="space-y-0.5">{list.map(chip)}</div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {unrated.length > 0 && (
        <div className="card p-2" data-testid="risk-matrix-unrated">
          <h3 className="mb-1 text-sm font-semibold">{t('riskmx.unrated', { count: unrated.length })}</h3>
          <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{unrated.map(chip)}</div>
        </div>
      )}
    </section>
  );
}
