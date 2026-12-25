import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOmBoms, useOmDispatchBoard, useOmReconciliation, useOmSpareParts } from '@/api/omOperations';
import { EmptyState, LoadingSkeleton } from '@/components/States';
import { Select } from '@/components/ui/Select';

/**
 * 999615 (O&M 5/8): PM/CM/EM fault dispatch with response/restore SLA,
 * spare parts inside Warehouse (min/max/reorder), material reconciliation
 * and BOM cover. Read surfaces over the O&M API; dispatch, issue and return
 * write through the work-order and Warehouse doors.
 */
export function OmOperations() {
  const { t } = useTranslation();
  const [kind, setKind] = useState('');
  const board = useOmDispatchBoard(kind);
  const spares = useOmSpareParts();
  const recon = useOmReconciliation();
  const boms = useOmBoms();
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
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-start text-xs text-mute">
              <th className="py-1 text-start">{t('wh.om_wo')}</th><th className="text-start">{t('wh.om_kind')}</th>
              <th className="text-start">{t('wh.om_fault')}</th><th className="text-start">{t('wh.om_team')}</th>
              <th className="text-start">{t('wh.om_state')}</th><th className="text-start">{t('wh.om_restore_due')}</th>
            </tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="border-t border-line" data-testid={`om-wo-${r.wo_no ?? r.id}`}>
                <td className="py-1"><span className="mono">{r.wo_no ?? ''}</span> {r.title ?? ''} {r.site_code ? `(${r.site_code})` : ''}</td>
                <td>{r.kind ?? ''}</td><td>{r.fault_category ?? ''}</td><td>{r.dispatch_team_ref ?? '—'}</td>
                <td className={r.response_breached || r.restore_breached ? 'font-semibold text-lateInk' : ''}>{r.state}</td>
                <td>{r.restore_due_at ?? '—'}</td>
              </tr>))}
            </tbody></table></div>
        )}
      </section>
      <section className="card p-4" data-testid="om-spares">
        <h2 className="font-semibold">{t('wh.om_spares')} ({t('wh.om_reorder')}: {spares.data?.counts.needs_reorder ?? 0})</h2>
        {parts.length === 0 ? <EmptyState title={t('wh.om_no_spares')} /> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-start text-xs text-mute">
              <th className="py-1 text-start">{t('wh.flow_item')}</th><th className="text-end">{t('wh.om_available')}</th>
              <th className="text-end">{t('wh.om_min')}</th><th className="text-end">{t('wh.om_max')}</th>
              <th className="text-end">{t('wh.om_suggested')}</th><th className="text-start">{t('wh.om_contract')}</th>
            </tr></thead>
            <tbody>{parts.map((p) => (
              <tr key={p.item_id} className="border-t border-line" data-testid={`om-spare-${p.item_code}`}>
                <td className="py-1"><span className="mono">{p.item_code}</span> {p.item_name}</td>
                <td className={`text-end ${p.below_min ? 'font-semibold text-lateInk' : ''}`}>{p.effective}</td>
                <td className="text-end">{p.min_qty ?? '—'}</td><td className="text-end">{p.max_qty ?? '—'}</td>
                <td className="text-end">{p.needs_reorder ? p.suggested_qty : '—'}</td>
                <td>{p.contracts.join(', ')}</td>
              </tr>))}
            </tbody></table></div>
        )}
      </section>
      <section className="card p-4" data-testid="om-reconciliation">
        <h2 className="font-semibold">{t('wh.om_reconciliation')}</h2>
        <div className="overflow-x-auto"><table className="w-full text-sm">
          <thead><tr className="text-start text-xs text-mute">
            <th className="py-1 text-start">{t('wh.flow_item')}</th><th className="text-end">{t('wh.om_contractual')}</th>
            <th className="text-end">{t('wh.flow_received')}</th><th className="text-end">{t('wh.flow_installed')}</th>
            <th className="text-end">{t('wh.om_consumed')}</th><th className="text-end">{t('wh.om_remaining')}</th>
            <th className="text-end">{t('wh.om_surplus')}</th><th className="text-end">{t('wh.om_damaged')}</th>
          </tr></thead>
          <tbody>{(recon.data?.items ?? []).map((r) => (
            <tr key={r.item_id} className="border-t border-line" title={r.flags.join(', ') || undefined}>
              <td className="py-1"><span className="mono">{r.item_code}</span> {r.item_name}</td>
              <td className="text-end">{r.contractual}</td><td className="text-end">{r.received}</td>
              <td className="text-end">{r.installed}</td><td className="text-end">{r.consumed}</td>
              <td className={`text-end ${r.remaining_on_site < 0 ? 'font-semibold text-lateInk' : ''}`}>{r.remaining_on_site}</td>
              <td className="text-end">{r.surplus}</td><td className="text-end">{r.damaged}</td>
            </tr>))}
          </tbody></table></div>
      </section>
      <section className="card p-4" data-testid="om-boms">
        <h2 className="font-semibold">{t('wh.om_boms')}</h2>
        {(boms.data?.items ?? []).length === 0 ? <EmptyState title={t('wh.om_no_boms')} /> :
          (boms.data?.items ?? []).map((b) => (
            <p key={b.id} className="text-sm"><span className="mono">{b.code}</span> {b.name_en} — {b.lines.length} {t('wh.om_bom_lines')}
              {' · '}<span className={b.covered ? '' : 'font-semibold text-lateInk'}>{b.covered ? t('wh.om_covered') : t('wh.om_short')}</span></p>
          ))}
      </section>
    </div>
  );
}
