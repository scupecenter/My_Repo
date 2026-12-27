import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOmBoms, useOmDeleteBom, useOmDeleteSparePart, useOmDispatchBoard, useOmReconciliation, useOmSpareParts } from '@/api/omWarehouse';
import { EmptyState, LoadingSkeleton } from '@/components/States';
import { Select } from '@/components/ui/Select';

/**
 * 999729 (O&M 5/8): PM/CM/EM fault dispatch with response/restore SLA,
 * spare parts inside Warehouse (min/max/reorder), material reconciliation
 * and BOM cover. Read surfaces over the O&M API; dispatch, issue and return
 * write through the work-order and Warehouse doors.
 */
export function OmWarehouse() {
  const { t } = useTranslation();
  const [kind, setKind] = useState('');
  const board = useOmDispatchBoard(kind);
  const spares = useOmSpareParts();
  const recon = useOmReconciliation();
  const boms = useOmBoms();
  const deleteBom = useOmDeleteBom();
  const deleteSpare = useOmDeleteSparePart();
  if (board.isLoading || spares.isLoading) return <LoadingSkeleton rows={4} />;
  const rows = board.data?.items ?? [];
  const parts = spares.data?.items ?? [];
  return (
    <div className="space-y-4 p-4" data-testid="om-operations">
      <h1 className="text-lg font-semibold">{t('wh.om_title')}</h1>
      <section className="card p-4" data-testid="om-dispatch">
        <div className="flex items-center gap-2">
          <h2 className="font-semibold">{t('wh.om_dispatch')}</h2>
          <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label={t('wh.om_kind')}>
            <option value="">{t('wh.om_all_kinds')}</option>
            <option value="PM">PM</option><option value="CM">CM</option><option value="EM">EM</option>
          </Select>
          <span className="text-sm text-mute">{t('wh.om_breached')}: {board.data?.counts.breached ?? 0}</span>
        </div>
        {rows.length === 0 ? <EmptyState title={t('wh.om_none')} /> : (
          <div className="overflow-x-auto"><div role="table" aria-label={t('wh.om_dispatch')} className="w-full text-sm">
            <div role="rowgroup"><div role="row" className="flex gap-2 text-start text-xs text-mute">
              <span role="columnheader" className="flex-1 py-1 text-start">{t('wh.om_wo')}</span><span role="columnheader" className="flex-1 text-start">{t('wh.om_kind')}</span>
              <span role="columnheader" className="flex-1 text-start">{t('wh.om_fault')}</span><span role="columnheader" className="flex-1 text-start">{t('wh.om_team')}</span>
              <span role="columnheader" className="flex-1 text-start">{t('wh.om_state')}</span><span role="columnheader" className="flex-1 text-start">{t('wh.om_restore_due')}</span>
            </div></div>
            <div role="rowgroup">{rows.map((r) => (
              <div role="row" key={r.id} className="flex gap-2 border-t border-line" data-testid={`om-wo-${r.wo_no ?? r.id}`}>
                <span role="cell" className="flex-1 py-1"><span className="mono">{r.wo_no ?? ''}</span> {r.title ?? ''} {r.site_code ? `(${r.site_code})` : ''}</span>
                <span role="cell" className="flex-1">{r.kind ?? ''}</span><span role="cell" className="flex-1">{r.fault_category ?? ''}</span><span role="cell" className="flex-1">{r.dispatch_team_ref ?? '—'}</span>
                <span role="cell" className={`flex-1 ${r.response_breached || r.restore_breached ? 'font-semibold text-lateInk' : ''}`}>{r.state}</span>
                <span role="cell" className="flex-1">{r.restore_due_at ?? '—'}</span>
              </div>))}
            </div></div></div>
        )}
      </section>
      <section className="card p-4" data-testid="om-spares">
        <h2 className="font-semibold">{t('wh.om_spares')} ({t('wh.om_reorder')}: {spares.data?.counts.needs_reorder ?? 0})</h2>
        {parts.length === 0 ? <EmptyState title={t('wh.om_no_spares')} /> : (
          <div className="overflow-x-auto"><div role="table" aria-label={t('wh.om_spares')} className="w-full text-sm">
            <div role="rowgroup"><div role="row" className="flex gap-2 text-start text-xs text-mute">
              <span role="columnheader" className="flex-1 py-1 text-start">{t('wh.flow_item')}</span><span role="columnheader" className="flex-1 text-end">{t('wh.om_available')}</span>
              <span role="columnheader" className="flex-1 text-end">{t('wh.om_min')}</span><span role="columnheader" className="flex-1 text-end">{t('wh.om_max')}</span>
              <span role="columnheader" className="flex-1 text-end">{t('wh.om_suggested')}</span><span role="columnheader" className="flex-1 text-start">{t('wh.om_contract')}</span>
            </div></div>
            <div role="rowgroup">{parts.map((p) => (
              <div role="row" key={p.item_id} className="flex gap-2 border-t border-line" data-testid={`om-spare-${p.item_code}`}>
                <span role="cell" className="flex-1 py-1"><span className="mono">{p.item_code}</span> {p.item_name}</span>
                <span role="cell" className={`flex-1 text-end ${p.below_min ? 'font-semibold text-lateInk' : ''}`}>{p.effective}</span>
                <span role="cell" className="flex-1 text-end">{p.min_qty ?? '—'}</span><span role="cell" className="flex-1 text-end">{p.max_qty ?? '—'}</span>
                <span role="cell" className="flex-1 text-end">{p.needs_reorder ? p.suggested_qty : '—'}</span>
                <span role="cell" className="flex-1">{p.contracts.join(', ')}</span>
              <span role="cell"><button type="button" className="btn" onClick={() => deleteSpare.mutate(p.item_id)}>Delete</button></span>
              </div>))}
            </div></div></div>
        )}
      </section>
      <section className="card p-4" data-testid="om-reconciliation">
        <h2 className="font-semibold">{t('wh.om_reconciliation')}</h2>
        <div className="overflow-x-auto"><div role="table" aria-label={t('wh.om_reconciliation')} className="w-full text-sm">
          <div role="rowgroup"><div role="row" className="flex gap-2 text-start text-xs text-mute">
            <span role="columnheader" className="flex-1 py-1 text-start">{t('wh.flow_item')}</span><span role="columnheader" className="flex-1 text-end">{t('wh.om_contractual')}</span>
            <span role="columnheader" className="flex-1 text-end">{t('wh.flow_received')}</span><span role="columnheader" className="flex-1 text-end">{t('wh.flow_installed')}</span>
            <span role="columnheader" className="flex-1 text-end">{t('wh.om_consumed')}</span><span role="columnheader" className="flex-1 text-end">{t('wh.om_remaining')}</span>
            <span role="columnheader" className="flex-1 text-end">{t('wh.om_surplus')}</span><span role="columnheader" className="flex-1 text-end">{t('wh.om_damaged')}</span>
          </div></div>
          <div role="rowgroup">{(recon.data?.items ?? []).map((r) => (
            <div role="row" key={r.item_id} className="flex gap-2 border-t border-line" title={r.flags.join(', ') || undefined}>
              <span role="cell" className="flex-1 py-1"><span className="mono">{r.item_code}</span> {r.item_name}</span>
              <span role="cell" className="flex-1 text-end">{r.contractual}</span><span role="cell" className="flex-1 text-end">{r.received}</span>
              <span role="cell" className="flex-1 text-end">{r.installed}</span><span role="cell" className="flex-1 text-end">{r.consumed}</span>
              <span role="cell" className={`flex-1 text-end ${r.remaining_on_site < 0 ? 'font-semibold text-lateInk' : ''}`}>{r.remaining_on_site}</span>
              <span role="cell" className="flex-1 text-end">{r.surplus}</span><span role="cell" className="flex-1 text-end">{r.damaged}</span>
            </div>))}
          </div></div></div>
      </section>
      <section className="card p-4" data-testid="om-boms">
        <h2 className="font-semibold">{t('wh.om_boms')}</h2>
        {(boms.data?.items ?? []).length === 0 ? <EmptyState title={t('wh.om_no_boms')} /> :
          (boms.data?.items ?? []).map((b) => (
            <p key={b.id} className="text-sm"><span className="mono">{b.code}</span> {b.name_en} — {b.lines.length} {t('wh.om_bom_lines')}
              {' · '}<span className={b.covered ? '' : 'font-semibold text-lateInk'}>{b.covered ? t('wh.om_covered') : t('wh.om_short')}</span>
              {' '}<button type="button" className="btn" onClick={() => deleteBom.mutate(b.id)}>Delete</button></p>
          ))}
      </section>
    </div>
  );
}
