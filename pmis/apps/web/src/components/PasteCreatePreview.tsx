import { useTranslation } from 'react-i18next';
import type { PastePlan } from '@/lib/pasteCreateRows';

/**
 * C3-5: the paste preview before anything is written. It shows how many loaded cells the paste updates, how many new rows it
 * creates, and every row it refuses with its reason — the confirm writes, the cancel writes nothing and is not audited as a write.
 * A block over the cell limit cannot be confirmed at all.
 */
export function PasteCreatePreview({ plan, columns, onConfirm, onCancel, busy }: {
  plan: PastePlan;
  /** The column labels, in plan order, for the rows shown. */
  columns: { code: string; label: string }[];
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  const { t } = useTranslation();
  const label = (code: string) => columns.find((c) => c.code === code)?.label ?? code;
  return (
    <section className="card space-y-2 p-3" data-testid="paste-create-preview" aria-label={t('registers.paste_create_preview')}>
      <h2 className="text-sm font-bold">{t('registers.paste_create_preview')}</h2>
      {plan.tooManyCells ? (
        <p role="alert" className="text-sm text-lateInk" data-testid="paste-create-too-many">{t('registers.paste_create_too_many_cells')}</p>
      ) : (
        <p className="text-sm" data-testid="paste-create-counts">
          {t('registers.paste_create_counts', { updates: plan.updateCellCount, creates: plan.newRowCount, rejected: plan.rejected.length })}
        </p>
      )}
      {plan.creates.length > 0 && (
        <ul className="divide-y divide-line text-sm" data-testid="paste-create-rows">
          {plan.creates.slice(0, 5).map((c) => (
            <li key={c.rowIndex} data-testid={`paste-create-row-${c.rowIndex}`}>
              {Object.entries(c.data).map(([code, v]) => `${label(code)}: ${String(v ?? '')}`).join(' · ')}
            </li>
          ))}
          {plan.creates.length > 5 && <li className="text-mute">{t('registers.paste_create_more_rows', { count: plan.creates.length - 5 })}</li>}
        </ul>
      )}
      {plan.rejected.length > 0 && (
        <ul className="space-y-1 text-sm" data-testid="paste-create-rejected">
          {plan.rejected.slice(0, 10).map((r, i) => (
            <li key={`${r.row}-${r.col ?? ''}-${i}`} data-testid={`paste-create-rejected-${r.row}`}>
              {t('registers.paste_create_rejected_row', { row: r.row + 1 })}
              {r.col ? ` · ${label(r.col)}` : ''} — {t(`registers.paste_create_reason_${r.reason}`)}
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <button type="button" className="btn btn-accent" data-testid="paste-create-confirm" disabled={busy || plan.tooManyCells || (plan.updates.length === 0 && plan.creates.length === 0)} onClick={onConfirm}>
          {t('registers.paste_create_confirm')}
        </button>
        <button type="button" className="btn" data-testid="paste-create-cancel" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </section>
  );
}
