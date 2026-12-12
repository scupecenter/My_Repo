import { useTranslation } from "react-i18next";
import type { SkipGroup } from "@/lib/registerRange";

/**
 * G3-3 — the selection footer of the register list view (presentational: the
 * page owns the selection, the write and the undo; this bar only shows them).
 * role="status" announces the selection to a screen reader (م-9); the scope
 * line says the range covers the loaded page only (م-10); the skipped list
 * names the reason of every skipped cell (م-3).
 */
export interface RangeNote {
  done: number;
  skipped: number;
  groups: SkipGroup[];
}

export function RegisterRangeBar({
  cells,
  canFill,
  note,
  progress,
  canUndo,
  busy,
  onCopy,
  onFill,
  onUndo,
  onCancel,
  onClear,
}: {
  /** Cells in the range (rows x columns of the visible rectangle). */
  cells: number;
  /** False when the range is a single row: fill-down needs rows below. */
  canFill: boolean;
  /** The last paste/fill result, or null before the first write. */
  note: RangeNote | null;
  /** The running write's progress, or null when idle. */
  progress: { done: number; total: number } | null;
  /** A bulk undo is available (one step, session only). */
  canUndo: boolean;
  /** A write is running (buttons that would start another one are off). */
  busy: boolean;
  onCopy: () => void;
  onFill: () => void;
  onUndo: () => void;
  onCancel: () => void;
  onClear: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="card mt-2 flex flex-wrap items-center gap-2 px-3 py-2 text-sm"
      data-testid="register-range-bar"
      role="status"
      aria-live="polite"
    >
      <span data-testid="register-range-count">
        {t("gridEdit.selected", { count: cells })} · {t("gridEdit.scope_loaded")}
      </span>
      <button type="button" className="btn px-2 py-1 text-xs" data-testid="register-range-copy" onClick={onCopy}>
        {t("gridEdit.copy")}
      </button>
      <button
        type="button"
        className="btn px-2 py-1 text-xs"
        data-testid="register-range-fill"
        disabled={busy || !canFill}
        title={canFill ? undefined : t("gridEdit.fill_needs_rows")}
        onClick={onFill}
      >
        {t("gridEdit.fill_down")}
      </button>
      {canUndo && (
        <button type="button" className="btn px-2 py-1 text-xs" data-testid="register-range-undo" onClick={onUndo}>
          {t("gridEdit.undo")}
        </button>
      )}
      <button type="button" className="btn px-2 py-1 text-xs" data-testid="register-range-clear" onClick={onClear}>
        {t("gridEdit.clear_selection")}
      </button>
      {progress && (
        <span data-testid="register-range-progress" className="flex items-center gap-2">
          {t("gridEdit.progress", { done: progress.done, total: progress.total })}
          <button type="button" className="btn px-2 py-1 text-xs" data-testid="register-range-cancel" onClick={onCancel}>
            {t("gridEdit.cancel")}
          </button>
        </span>
      )}
      {note && (
        <span data-testid="register-range-note">
          {t("gridEdit.done", { done: note.done, skipped: note.skipped })}
        </span>
      )}
      {note && note.groups.length > 0 && (
        <details data-testid="register-range-skipped" className="w-full text-xs">
          <summary>{t("gridEdit.skipped_title", { count: note.skipped })}</summary>
          <ul className="mt-1 space-y-0.5">
            {note.groups.map((g) => (
              <li key={g.reason} data-testid={`register-range-skip-${g.reason}`}>
                {t(`gridEdit.skip_${g.reason}`, { text: g.samples[0]?.detail ?? "" })} × {g.count}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
