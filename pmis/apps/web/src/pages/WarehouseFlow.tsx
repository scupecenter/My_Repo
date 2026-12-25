import { useTranslation } from 'react-i18next';
import { useMaterialsFlow } from '@/api/warehouse';
import { EmptyState, LoadingSkeleton } from '@/components/States';
const fmtAmount = (n: number, lang: string) => new Intl.NumberFormat(lang === 'ar' ? 'ar-LY' : 'en-US', { maximumFractionDigits: 3 }).format(n);

/** FINAL-H4: the materials flow per item (BOQ, ordered, received, issued, returned, installed) with the differences. Derived and read only. */
export function MaterialsFlowTab() {
  const { t, i18n } = useTranslation();
  const q = useMaterialsFlow();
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
      {f.truncated && <p className="text-xs text-mute">{t('fhub.ctl_truncated')}</p>}
    </div>
  );
}
