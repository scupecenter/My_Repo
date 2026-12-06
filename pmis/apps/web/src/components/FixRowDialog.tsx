import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFixBatchRow } from '@/api/registers';
import type { ImportRow } from '@/api/types';
import { errText, FormDialog } from '@/components/FormDialog';
import { useToast } from '@/components/Toast';

/**
 * DI-11: correct the cells of a refused row of an upload that was not sent (migration 1060). One input per cell that shows an error; the server checks the row again with the
 * same function as the file and answers what is left. Nothing is sent or decided here.
 */
export function FixRowDialog({ batchId, row, onClose }: { batchId: string; row: ImportRow; onClose: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const fix = useFixBatchRow(batchId);
  const cells = [...new Map((row.errors ?? []).filter((e) => e.field).map((e) => [e.field as string, e.column ?? (e.field as string)])).entries()];
  const [vals, setVals] = useState<Record<string, string>>({});
  const patch = Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim() !== ''));
  return (
    <FormDialog open onClose={onClose} testid="fix-row-dialog" title={t('batchReview.fix_title', { n: row.row_no })} busy={fix.isPending} disabled={!Object.keys(patch).length}
      error={fix.isError ? errText(fix.error, t) : null}
      onSubmit={(reason) => fix.mutate({ rowId: row.id, body: { patch: { data: patch }, reason } }, {
        onSuccess: (r) => { toast(r.action === 'error' ? t('batchReview.fix_still', { count: r.errors.length }) : t('batchReview.fix_ok')); if (r.action !== 'error') onClose(); },
      })}>
      <p className="text-sm text-mute">{t('batchReview.fix_note')}</p>
      {cells.length === 0 && <p className="text-sm text-mute" data-testid="fix-none">{t('batchReview.fix_none')}</p>}
      {cells.map(([field, column]) => (
        <label key={field} className="block text-sm font-semibold">{column}
          <input className="input mt-1 w-full font-normal" data-testid={`fix-cell-${field}`} value={vals[field] ?? ''} onChange={(e) => setVals({ ...vals, [field]: e.target.value })} />
        </label>
      ))}
    </FormDialog>
  );
}
