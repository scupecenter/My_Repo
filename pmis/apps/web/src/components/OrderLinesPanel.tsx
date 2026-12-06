import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, Trash2 } from 'lucide-react';
import { useOrderLineStatus, usePoReceiptCheckSwitch, useSaveOrderLines, type OrderLine } from '@/api/poReceipt';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { Tip } from '@/components/Tip';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

const MAX_LINES = 40;

/**
 * WH-2 (migration 1484, contract 0.15.1484): the order lines of a Procurement order, with the derived received status.
 * Mounted on the Procurement record only while the receipt check switch is on. The lines are written only while the order is in entry
 * (an approved order is history and is never rewritten); the received quantities are derived and read-only.
 */
export function OrderLinesPanel({ entityId }: { entityId: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const sw = usePoReceiptCheckSwitch();
  const q = useOrderLineStatus(entityId, Boolean(sw.data?.enabled));
  const save = useSaveOrderLines(entityId);
  const [draft, setDraft] = useState<OrderLine[] | null>(null);
  const [open, setOpen] = useState(false);
  if (!sw.data?.enabled) return null;
  if (!q.data) return <QueryFallback queries={[q]} testid="order-lines-loading" />;
  const st = q.data;
  const editable = st.state === 'entry';
  const rows = draft ?? st.lines.map((l) => ({ item_code: l.item_code, qty: l.ordered, ...(l.unit ? { unit: l.unit } : {}), ...(l.name ? { name: l.name } : {}), }));
  const dirty = draft !== null;
  const setRow = (i: number, patch: Partial<OrderLine>) => setDraft(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const badRow = rows.findIndex((r) => !r.item_code.trim() || !(r.qty > 0));
  return (
    <section className="card space-y-2 p-4" data-testid="order-lines-panel">
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-base font-bold">{t('poLines.title')}</h2>
        <span className="chip" data-testid="order-lines-status">{t(`poLines.status_${st.status}`)}</span>
      </div>
      {st.lines.length === 0 && !draft && <p className="text-sm text-mute" data-testid="order-lines-empty">{t('poLines.empty')}</p>}
      {rows.length > 0 && (
        <table className="w-full text-sm" data-testid="order-lines-table">
          <thead><tr className="text-start text-xs text-mute">
            <th className="p-1 text-start">{t('poLines.item')}</th>
            {editable && <th className="p-1 text-start">{t('poLines.name')}</th>}
            {editable && <th className="p-1 text-start">{t('poLines.unit')}</th>}
            <th className="p-1 text-end">{t('poLines.ordered')}</th>
            {!dirty && <th className="p-1 text-end">{t('poLines.received')}</th>}
            {!dirty && <th className="p-1 text-end">{t('poLines.pending')}</th>}
            {!dirty && <th className="p-1 text-end">{t('poLines.open')}</th>}
            {editable && <th className="p-1" />}
          </tr></thead>
          <tbody>
            {rows.map((r, i) => {
              const stl = st.lines[i];
              return (
                <tr key={i} className="border-t border-line" data-testid={`order-line-${i}`}>
                  <td className="p-1">{editable
                    ? <input className="input w-full" aria-label={t('poLines.item')} data-testid={`order-line-code-${i}`} maxLength={60} value={r.item_code} onChange={(e) => setRow(i, { item_code: e.target.value })} />
                    : <span className="mono">{r.item_code}</span>}</td>
                  {editable && <td className="p-1"><input className="input w-full" aria-label={t('poLines.name')} data-testid={`order-line-name-${i}`} maxLength={200} value={r.name ?? ''} onChange={(e) => setRow(i, { name: e.target.value })} /></td>}
                  {editable && <td className="p-1"><input className="input w-20" aria-label={t('poLines.unit')} data-testid={`order-line-unit-${i}`} maxLength={40} value={r.unit ?? ''} onChange={(e) => setRow(i, { unit: e.target.value })} /></td>}
                  <td className="p-1 text-end">{editable
                    ? <input className="input w-24 text-end" aria-label={t('poLines.ordered')} data-testid={`order-line-qty-${i}`} type="number" min={0} step="any" value={r.qty} onChange={(e) => setRow(i, { qty: Number(e.target.value) })} />
                    : <span className="tnum" data-testid={`order-line-ordered-${i}`}>{r.qty}</span>}</td>
                  {!dirty && <td className="p-1 text-end tnum" data-testid={`order-line-received-${i}`}>{stl?.received ?? 0}</td>}
                  {!dirty && <td className="p-1 text-end tnum" data-testid={`order-line-pending-${i}`}>{stl?.pending ?? 0}</td>}
                  {!dirty && <td className="p-1 text-end tnum" data-testid={`order-line-open-${i}`}>{stl?.open ?? 0}</td>}
                  {editable && (
                    <td className="p-1 text-end">
                      <Tip text={t('poLines.remove_line')}>
                        <button type="button" className="btn px-2" data-testid={`order-line-remove-${i}`} aria-label={t('poLines.remove_line')} onClick={() => setDraft(rows.filter((_, j) => j !== i))}><Trash2 size={14} aria-hidden /></button>
                      </Tip>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {editable && (
        <div className="flex items-center gap-2">
          <Tip text={t('poLines.add_line')}>
            <button type="button" className="btn px-2" data-testid="order-lines-add" aria-label={t('poLines.add_line')} disabled={rows.length >= MAX_LINES}
              onClick={() => setDraft([...rows, { item_code: '', qty: 1 }])}><Plus size={14} aria-hidden /></button>
          </Tip>
          {dirty && <button type="button" className="btn" data-testid="order-lines-cancel" onClick={() => setDraft(null)}>{t('common.cancel')}</button>}
          <button type="button" className="btn btn-accent" data-testid="order-lines-save" disabled={!dirty || badRow >= 0 || rows.length > MAX_LINES} onClick={() => setOpen(true)}>{t('common.save')}</button>
        </div>
      )}
      <UnsavedGuard scope="inline" dirty={dirty && badRow < 0 && rows.length <= MAX_LINES} needsReason label={t('poLines.title')}
        onSave={(reason) => new Promise<boolean>((res) => save.mutate({ version: st.version, reason, lines: rows.map((r) => ({ ...r, item_code: r.item_code.trim() })) }, { onSuccess: () => { setDraft(null); res(true); }, onError: () => res(false) }))} />
      {open && dirty && (
        <FormDialog open onClose={() => setOpen(false)} testid="order-lines-dialog" title={t('poLines.title')} busy={save.isPending} error={save.isError ? errText(save.error, t) : null}
          onSubmit={(reason) => save.mutate({ version: st.version, reason, lines: rows.map((r) => ({ ...r, item_code: r.item_code.trim() })) }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
          <p className="text-sm text-mute">{t('poLines.confirm_note')}</p>
        </FormDialog>
      )}
    </section>
  );
}
