import { useTranslation } from 'react-i18next';
import type { DragPreview, PendingConfirm, RangeNote, RangeSel } from '@/lib/useRangeGrid';

/**
 * C3-2 — the bar under a range selection in the register list view.
 *
 * It says what is selected, what a fill would write (drag preview), what a
 * write did (done + skipped, grouped by reason), and what a big write
 * asks before it runs. Every action here has a keyboard twin
 * (Ctrl+D fill down, Ctrl+Enter fill anchor, Ctrl+X cut, Ctrl+Z undo),
 * so the bar is the touch alternative, not the only way in.
 * role="status" announces the counts to a screen reader; the confirm
 * step is a live region, not a modal, so the selection stays visible.
 */
export interface RangeSelectionBarProps {
  sel: RangeSel;
  cellCount: number;
  drag: DragPreview | null;
  note: RangeNote | null;
  pending: PendingConfirm | null;
  progress: { done: number; total: number } | null;
  busy: boolean;
  canUndo: boolean;
  onFillDown: () => void;
  onFillSeries: () => void;
  onFillAnchor: () => void;
  onCut: () => void;
  onUndo: () => void;
  onCancel: () => void;
  onClear: () => void;
  onConfirmPending: () => void;
  onDismissPending: () => void;
  onDismissNote: () => void;
}

export function RangeSelectionBar(p: RangeSelectionBarProps) {
  const { t } = useTranslation();
  const { sel, cellCount, drag, note, pending, progress, busy, canUndo } = p;
  const rows = Math.abs(sel.b.r - sel.a.r) + 1;
  const cols = Math.abs(sel.b.c - sel.a.c) + 1;
  const skippedByReason = note
    ? Object.entries(note.skipped.reduce<Record<string, number>>((acc, s) => {
        acc[s.reason] = (acc[s.reason] ?? 0) + 1;
        return acc;
      }, {}))
    : [];

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-soft)] px-3 py-2 text-sm" role="status" aria-live="polite">
      <span className="font-medium">
        {t('range.selected', { cells: cellCount, rows, cols })}
      </span>
      {drag && (
        <span className="text-[var(--text-dim)]">
          {drag.dir === 'down'
            ? t('range.fill_preview_down', { values: drag.sample.join('، ') })
            : t('range.fill_preview_right', { values: drag.sample.join('، ') })}
        </span>
      )}
      {progress && (
        <span className="text-[var(--text-dim)]">
          {t('gridEdit.progress', { done: progress.done, total: progress.total })}
        </span>
      )}
      {note && (
        <span className="flex flex-wrap items-center gap-2">
          <span>{t('gridEdit.done', { done: note.done, skipped: note.skipped.length })}</span>
          {skippedByReason.map(([reason, n]) => (
            <span key={reason} className="rounded bg-[var(--bg)] px-1.5 py-0.5 text-xs">
              {t(`gridEdit.skip_${reason}`, { count: n })}
            </span>
          ))}
          <button type="button" className="underline" onClick={p.onDismissNote} aria-label={t('common.dismiss')}>
            ×
          </button>
        </span>
      )}
      {pending && (
        <span className="flex flex-wrap items-center gap-2 rounded border border-amber-500/50 bg-amber-500/10 px-2 py-1">
          <span>{t('gridEdit.confirm_body', { affected: pending.affected, skipped: pending.wouldSkip })}</span>
          <button type="button" className="rounded bg-[var(--bg)] px-2 py-0.5 font-medium" onClick={p.onConfirmPending} disabled={busy}>
            {t('gridEdit.confirm')}
          </button>
          <button type="button" className="underline" onClick={p.onDismissPending}>
            {t('common.cancel')}
          </button>
        </span>
      )}
      <span className="ms-auto flex flex-wrap items-center gap-1.5">
        <button type="button" className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1" onClick={p.onFillDown} disabled={busy || rows < 2}>
          {t('range.fill_down')}
        </button>
        <button type="button" className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1" onClick={p.onFillSeries} disabled={busy || rows < 2}>
          {t('range.fill_series')}
        </button>
        <button type="button" className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1" onClick={p.onFillAnchor} disabled={busy}>
          {t('range.fill_anchor')}
        </button>
        <button type="button" className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1" onClick={p.onCut} disabled={busy}>
          {t('range.cut')}
        </button>
        <button type="button" className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1" onClick={p.onUndo} disabled={busy || !canUndo}>
          {t('gridEdit.undo')}
        </button>
        {busy && (
          <button type="button" className="rounded border border-[var(--border)] bg-[var(--bg)] px-2 py-1" onClick={p.onCancel}>
            {t('gridEdit.cancel')}
          </button>
        )}
        <button type="button" className="underline" onClick={p.onClear}>
          {t('common.clear')}
        </button>
      </span>
    </div>
  );
}
