import { useTranslation } from 'react-i18next';
import { useState } from 'react';
import { useFinalizeMaterialReconciliation, useMaterialReconciliation, useMaterialsFlow, useSaveSpareSettings, useSpareAllocations, useSpareSettings, useTransferSpareCustody } from '@/api/warehouse';
import { EmptyState, LoadingSkeleton } from '@/components/States';
const fmtAmount = (n: number, lang: string) => new Intl.NumberFormat(lang === 'ar' ? 'ar-LY' : 'en-US', { maximumFractionDigits: 3 }).format(n);

/** FINAL-H4: the materials flow per item (BOQ, ordered, received, issued, returned, installed) with the differences. Derived and read only. */
export function MaterialsFlowTab() {
  const { t, i18n } = useTranslation();
  const q = useMaterialsFlow();
  const spare = useSpareAllocations();
  const reconciliation = useMaterialReconciliation();
  const transfer = useTransferSpareCustody();
  const finalize = useFinalizeMaterialReconciliation();
  const spareSettings = useSpareSettings();
  const saveSpareSettings = useSaveSpareSettings();
  const [spareReason, setSpareReason] = useState('');
  if (q.isLoading) return <LoadingSkeleton rows={3} />;
  const f = q.data;
  if (!f) return <EmptyState title={t('wh.flow_none')} />;
  const n = (v: number | null) => (v == null ? '—' : fmtAmount(v, i18n.language));
  return (
    <div className="card p-4" data-testid="wh-flow">
      <p className="text-xs text-mute">{t('wh.flow_note')}</p>
      <p className="my-1 text-sm" data-testid="wh-flow-count">{t('wh.flow_flagged')}: <span className={f.flagged > 0 ? 'font-semibold text-lateInk' : ''}>{f.flagged}/{f.items}</span></p>
      {!f.installed_included && <p className="text-xs text-mute" data-testid="wh-flow-no-installed">{t('wh.flow_no_installed')}</p>}
      {f.rows.length === 0 && <p className="text-sm text-mute">{t('wh.flow_none')}</p>}
      {f.rows.length > 0 && (
        <div className="overflow-x-auto" role="region" aria-label={t('wh.tab_flow')} tabIndex={0}>
          <table className="w-full text-sm" data-testid="wh-flow-table">
            <caption className="sr-only">{t('wh.title')}</caption>
            <thead><tr className="text-start text-xs text-mute">
              <th className="py-1 text-start">{t('wh.flow_item')}</th><th className="text-end">{t('wh.flow_boq')}</th><th className="text-end">{t('wh.flow_ordered')}</th><th className="text-end">{t('wh.flow_received')}</th>
              <th className="text-end">{t('wh.flow_issued')}</th><th className="text-end">{t('wh.flow_returned')}</th><th className="text-end">{t('wh.flow_on_site')}</th><th className="text-end">{t('wh.flow_installed')}</th><th className="text-end">{t('wh.flow_remaining')}</th><th className="text-end">{t('wh.contract_allocation_qty')}</th><th className="text-end">{t('wh.flow_reorder')}</th>
            </tr></thead>
            <tbody>
              {f.rows.map((r) => {
                const hint = r.flags.map((x) => t(`wh.flow_${x}`)).join(', ');
                const bad = (k: string) => r.flags.includes(k as never) ? 'font-semibold text-lateInk' : '';
                return (
                  <tr key={r.item_id} className="border-t border-line" data-testid={`wh-flow-${r.item_code}`} title={hint || undefined}>
                    <td className="py-1"><span className="mono">{r.item_code}</span> {(i18n.language === 'ar' && r.name_ar) || r.name}{r.is_spare && <span className="ms-1 text-xs font-semibold" data-testid={`wh-flow-spare-${r.item_code}`}>{t('wh.is_spare')}</span>}</td>
                    <td className="text-end">{n(r.boq)}</td><td className="text-end">{n(r.ordered)}</td><td className={`text-end ${bad('received_over_boq') || bad('received_over_ordered') || bad('received_short')}`}>{n(r.received)}</td>
                    <td className={`text-end ${bad('issued_over_received')}`}>{n(r.issued)}</td><td className="text-end">{n(r.returned)}</td>
                    <td className="text-end">{n(r.on_hand_site)}</td><td className={`text-end ${bad('installed_over_issued') || bad('not_installed')}`}>{n(r.installed)}</td>
                    <td className={`text-end ${r.reconciliation_status === 'over_installed' || r.reconciliation_status === 'remaining_on_site' ? 'font-semibold text-lateInk' : ''}`} data-testid={`wh-flow-remaining-${r.item_code}`}>{r.is_spare ? n(r.remaining) : '—'}</td>
                    <td className="text-end">{r.is_spare ? n(r.contract_allocation_qty) : '—'}{r.contract_ref ? <span className="block text-xs text-mute">{r.contract_ref}</span> : null}</td>
                    <td className={`text-end ${r.below_reorder ? 'font-semibold text-lateInk' : ''}`}>{n(r.reorder_level)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <section className="mt-6 border-t border-line pt-4" data-testid="wh-spare-parts">
        <h3 className="text-sm font-semibold">{t('wh.spare_title')}</h3>
        {!spare.data?.enabled && <p className="text-xs text-mute">{t('wh.spare_off')}</p>}
        {spareSettings.data && (
          <div className="my-2 flex flex-wrap items-end gap-2">
            <label className="text-xs">{t('wh.spare_reason')}
              <input className="input ms-2" value={spareReason} data-testid="wh-spare-reason"
                onChange={(e) => setSpareReason(e.target.value)} />
            </label>
            <button type="button" className="btn btn-sm" data-testid="wh-spare-toggle"
              disabled={spareReason.trim().length < 3 || saveSpareSettings.isPending}
              onClick={() => saveSpareSettings.mutate({ ...spareSettings.data,
                enabled: !spareSettings.data.enabled, reason: spareReason.trim() })}>
              {spareSettings.data.enabled ? t('wh.spare_disable') : t('wh.spare_enable')}
            </button>
          </div>
        )}
        {spare.data?.enabled && spare.data.items.length === 0 && <p className="text-sm text-mute">{t('wh.spare_none')}</p>}
        {spare.data?.enabled && spare.data.items.length > 0 && (
          <div className="overflow-x-auto" role="region" aria-label={t('wh.spare_title')} tabIndex={0}>
            <table className="w-full text-sm" data-testid="wh-spare-table">
              <thead><tr className="text-start text-xs text-mute">
                <th className="py-1 text-start">{t('wh.flow_item')}</th>
                <th className="text-start">{t('wh.spare_unit')}</th>
                <th className="text-start">{t('wh.spare_discipline')}</th>
                <th className="text-end">{t('wh.spare_allocated')}</th>
                <th className="text-end">{t('wh.spare_remaining')}</th>
                <th className="text-end">{t('wh.spare_consumed')}</th>
                <th className="text-end">{t('wh.spare_action')}</th>
              </tr></thead>
              <tbody>
                {spare.data.items.map((a) => (
                  <tr key={a.id} className="border-t border-line" data-testid={`wh-spare-${a.item_code}`}>
                    <td className="py-1"><span className="mono">{a.item_code}</span> {a.item_name}{a.low_stock ? ` · ${t('wh.spare_low')}` : ''}</td>
                    <td>{a.owning_unit}</td><td>{a.discipline}</td>
                    <td className="text-end">{n(a.allocated_qty)}</td>
                    <td className="text-end">{n(a.remaining_qty)}</td>
                    <td className="text-end">{n(a.consumed_qty)}</td>
                    <td className="text-end">
                      <button type="button" className="btn btn-sm" disabled={transfer.isPending || a.available_qty <= 0}
                        onClick={() => transfer.mutate(a)}>
                        {a.owning_unit === 'DELIVERY' ? t('wh.spare_to_om') : t('wh.spare_to_delivery')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="mt-6 border-t border-line pt-4" data-testid="wh-material-reconciliation">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold">{t('wh.recon_title')}</h3>
          <button type="button" className="btn btn-sm" disabled={finalize.isPending || !reconciliation.data?.enabled}
            onClick={() => finalize.mutate()}>{t('wh.recon_finalize')}</button>
        </div>
        <p className="text-xs text-mute">{t('wh.recon_note')}</p>
        {reconciliation.data?.enabled && (
          <p className="my-1 text-sm" data-testid="wh-recon-variance">
            {t('wh.recon_variance')}: {n(reconciliation.data.totals.variance_qty ?? 0)}
          </p>
        )}
        {reconciliation.data?.enabled && reconciliation.data.rows.length > 0 && (
          <div className="overflow-x-auto" role="region" aria-label={t('wh.recon_title')} tabIndex={0}>
            <table className="w-full text-sm" data-testid="wh-recon-table">
              <thead><tr className="text-start text-xs text-mute">
                <th className="py-1 text-start">{t('wh.flow_item')}</th>
                <th className="text-end">{t('wh.flow_boq')}</th>
                <th className="text-end">{t('wh.flow_received')}</th>
                <th className="text-end">{t('wh.flow_issued')}</th>
                <th className="text-end">{t('wh.flow_returned')}</th>
                <th className="text-end">{t('wh.flow_installed')}</th>
                <th className="text-end">{t('wh.spare_remaining')}</th>
                <th className="text-end">{t('wh.recon_variance')}</th>
              </tr></thead>
              <tbody>
                {reconciliation.data.rows.map((r) => (
                  <tr key={r.item_id} className="border-t border-line">
                    <td className="py-1"><span className="mono">{r.item_code}</span> {(i18n.language === 'ar' && r.name_ar) || r.name}</td>
                    <td className="text-end">{n(r.boq_qty)}</td><td className="text-end">{n(r.received_qty)}</td>
                    <td className="text-end">{n(r.issued_qty)}</td><td className="text-end">{n(r.returned_qty)}</td>
                    <td className="text-end">{n(r.installed_qty)}</td><td className="text-end">{n(r.spare_remaining_qty)}</td>
                    <td className={`text-end ${r.variance_qty !== 0 ? 'font-semibold text-lateInk' : ''}`}>{n(r.variance_qty)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {f.truncated && <p className="text-xs text-mute">{t('fhub.ctl_truncated')}</p>}
    </div>
  );
}
