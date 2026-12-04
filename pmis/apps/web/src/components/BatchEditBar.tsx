import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BATCH_CONFIRM_ABOVE, countChanges, type BatchDraft } from '@/lib/batchDraft';
import { StandardTable } from '@/components/StandardTable';

export type BatchResult = { id: string; label: string; status: 'saved' | 'conflict' | 'failed'; message?: string };

/**
 * The pending-changes bar of the batch edit: how many edits wait, Review (every edit, old and new value, the conflicts and refusals of the last save),
 * Save all and Discard all. Above BATCH_CONFIRM_ABOVE edits Save all asks once more. A save is partial: the records that saved leave the draft, the others stay.
 */
export function BatchEditBar({ draft, results, busy, fieldLabel, valueText, onSave, onDiscard, onExit }: {
  draft: BatchDraft; results: BatchResult[]; busy: boolean; fieldLabel: (code: string) => string; valueText: (code: string, v: unknown) => string;
  onSave: () => void; onDiscard: () => void; onExit: () => void;
}) {
  const { t } = useTranslation();
  const [review, setReview] = useState(false);
  const [ask, setAsk] = useState(false);
  const n = countChanges(draft);
  const recs = Object.keys(draft.changes).length;
  const bad = results.filter((r) => r.status !== 'saved');
  return (
    <section className="card space-y-2 p-3" data-testid="batch-bar" aria-label={t('batchedit.title')}>
      <div className="flex flex-wrap items-center gap-2">
        <b data-testid="batch-count">{t('batchedit.pending', { count: n, records: recs })}</b>
        <span className="me-auto text-xs text-mute">{t('batchedit.note')}</span>
        <button type="button" className="btn" data-testid="batch-review" disabled={!n && !bad.length} onClick={() => setReview((x) => !x)}>{t('batchedit.review')}</button>
        <button type="button" className="btn btn-accent" data-testid="batch-save" disabled={!n || busy} onClick={() => (n > BATCH_CONFIRM_ABOVE ? setAsk(true) : onSave())}>{t('batchedit.save_all')}</button>
        <button type="button" className="btn" data-testid="batch-discard" disabled={!n || busy} onClick={onDiscard}>{t('batchedit.discard_all')}</button>
        <button type="button" className="btn" data-testid="batch-exit" disabled={busy} onClick={onExit}>{t('batchedit.exit')}</button>
      </div>
      {ask && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded bg-waitBg p-2 text-sm text-waitInk" data-testid="batch-confirm">
          {t('batchedit.confirm_many', { count: n })}
          <button type="button" className="btn btn-accent" data-testid="batch-confirm-yes" onClick={() => { setAsk(false); onSave(); }}>{t('batchedit.save_all')}</button>
          <button type="button" className="btn" onClick={() => setAsk(false)}>{t('common.cancel')}</button>
        </div>
      )}
      {bad.length > 0 && (
        <ul className="list-disc ps-5 text-sm text-lateInk" data-testid="batch-problems">
          {bad.map((r) => <li key={r.id}><b>{r.label}</b>: {r.status === 'conflict' ? t('batchedit.conflict') : r.message}</li>)}
        </ul>
      )}
      {review && (
        <StandardTable screen="batch-review" export={false} testid="batch-review-list" cols={[
          { id: 'record', label: t('batchedit.record'), w: 160, pinned: true, text: (r) => r.label, cell: (r) => r.label },
          { id: 'field', label: t('batchedit.field'), w: 160, text: (r) => fieldLabel(r.code), cell: (r) => fieldLabel(r.code) },
          { id: 'was', label: t('batchedit.was'), w: 160, text: (r) => valueText(r.code, r.c.from), cell: (r) => <span className="text-mute">{valueText(r.code, r.c.from) || '-'}</span> },
          { id: 'now', label: t('batchedit.now'), w: 160, text: (r) => valueText(r.code, r.c.to), cell: (r) => <span className="font-semibold">{valueText(r.code, r.c.to) || '-'}</span> },
        ]} rows={Object.entries(draft.changes).flatMap(([id, r]) => Object.entries(r.set).map(([code, c]) => ({ id, code, c, label: r.label })))}
          rowId={(r) => `${r.id}-${r.code}`} rowTestId={(r) => `batch-row-${r.id}-${r.code}`} exportName="batch-review" noun="items" />
      )}
    </section>
  );
}
