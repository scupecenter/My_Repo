import * as Dialog from '@radix-ui/react-dialog';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { HeaderMapping, PasteField, PastePlan } from '@/lib/pasteHeaders';

/**
 * C3-3: the paste preview. Before anything is written it shows the column mapping (source header to register
 * column), how each match was made, how many cells will be written and how many skipped with each reason —
 * frozen (locked) records named as skipped, never silently passed over. The mapping is editable here: an
 * unmatched column can be pointed at a column or left skipped, and the choice can be saved for this register.
 * Confirming is the only write; cancelling writes nothing and is not audited as a write. The dialog is
 * responsive (nearly the full width on a phone, the mapping table scrolls inside it) and follows the page
 * direction. The server validates the confirmed cells again — this plan is a preview, not a promise.
 */
export function PastePreviewDialog({ open, mapping, fields, plan, fieldLabel, onMappingChange, onConfirm, onCancel, busy }: {
  open: boolean;
  mapping: HeaderMapping[];
  fields: PasteField[];
  plan: PastePlan;
  fieldLabel: (code: string) => string;
  onMappingChange: (sourceIndex: number, target: string | null) => void;
  onConfirm: (saveMapping: boolean) => void;
  onCancel: () => void;
  busy?: boolean;
}) {
  const { t } = useTranslation();
  const [saveMapping, setSaveMapping] = useState(true);
  const writable = fields.filter((f) => !f.read_only && !f.locked);
  return (
    <Dialog.Root open={open} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="motion-overlay fixed inset-0 z-[70] bg-scrim/60" />
        <Dialog.Content
          data-testid="paste-preview"
          className="motion-panel card fixed inset-x-0 top-[4vh] z-[70] mx-auto max-h-[92vh] w-[min(760px,96vw)] space-y-3 overflow-y-auto p-4 sm:p-5"
        >
          <Dialog.Title className="text-lg font-bold">{t('paste.preview_title')}</Dialog.Title>
          <Dialog.Description className="text-sm text-mute">{t('paste.preview_note')}</Dialog.Description>
          {plan.tooLarge ? (
            <p role="alert" className="text-sm text-lateInk" data-testid="paste-preview-too-large">{t('paste.too_large', { count: plan.cellCount })}</p>
          ) : (
            <p className="text-sm" data-testid="paste-preview-counts">
              {t('paste.preview_counts', { write: plan.cells.length, skip: plan.skipped.length, total: plan.cellCount })}
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm" data-testid="paste-preview-mapping">
              <thead>
                <tr className="border-b border-line text-start">
                  <th scope="col" className="px-2 py-1 text-start font-semibold">{t('paste.source_column')}</th>
                  <th scope="col" className="px-2 py-1 text-start font-semibold">{t('paste.target_column')}</th>
                  <th scope="col" className="px-2 py-1 text-start font-semibold">{t('paste.how_matched')}</th>
                </tr>
              </thead>
              <tbody>
                {mapping.map((m) => (
                  <tr key={m.sourceIndex} className="border-b border-line" data-testid={`paste-map-row-${m.sourceIndex}`}>
                    <td className="px-2 py-1">{m.source || t('paste.empty_header')}</td>
                    <td className="px-2 py-1">
                      <select
                        className="input w-auto max-w-full py-1"
                        data-testid={`paste-map-select-${m.sourceIndex}`}
                        aria-label={t('paste.target_for', { source: m.source })}
                        value={m.target ?? ''}
                        onChange={(e) => onMappingChange(m.sourceIndex, e.target.value || null)}
                      >
                        <option value="">{t('paste.skip_column')}</option>
                        {writable.map((f) => <option key={f.code} value={f.code}>{fieldLabel(f.code)}</option>)}
                      </select>
                      {!m.target && m.reason && (
                        <span className="ms-2 text-xs text-mute" data-testid={`paste-map-reason-${m.sourceIndex}`}>
                          {t(`paste.reason_${m.reason}`, { defaultValue: m.reason })}
                          {m.refusedTarget ? ` (${fieldLabel(m.refusedTarget)})` : ''}
                        </span>
                      )}
                    </td>
                    <td className="px-2 py-1 text-mute">{t(`paste.how_${m.how}`, { defaultValue: m.how })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {plan.skipped.length > 0 && (
            <ul className="space-y-1 text-sm" data-testid="paste-preview-skipped">
              {Object.entries(plan.byReason).map(([reason, count]) => (
                <li key={reason} data-testid={`paste-skip-${reason}`}>
                  {t(`paste.reason_${reason}`, { defaultValue: reason })}: {count}
                </li>
              ))}
            </ul>
          )}
          {plan.cells.length > 0 && (
            <ul className="divide-y divide-line text-sm" data-testid="paste-preview-sample">
              {plan.cells.slice(0, 5).map((c, i) => (
                <li key={`${c.recordId}-${c.code}-${i}`}>{fieldLabel(c.code)}: {String(c.value)}</li>
              ))}
            </ul>
          )}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" data-testid="paste-preview-save-mapping" checked={saveMapping} onChange={(e) => setSaveMapping(e.target.checked)} />
            {t('paste.save_mapping')}
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn" data-testid="paste-preview-cancel" disabled={busy} onClick={onCancel}>{t('common.cancel')}</button>
            <button
              type="button"
              className="btn btn-accent"
              data-testid="paste-preview-confirm"
              disabled={busy || plan.tooLarge || plan.cells.length === 0}
              onClick={() => onConfirm(saveMapping)}
            >
              {t('paste.confirm', { count: plan.cells.length })}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
