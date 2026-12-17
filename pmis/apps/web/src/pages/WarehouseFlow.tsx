import { useTranslation } from 'react-i18next';
import { useMaterialsFlow } from '@/api/warehouse';
import { EmptyState, LoadingSkeleton } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
const fmtAmount = (n: number, lang: string) => new Intl.NumberFormat(lang === 'ar' ? 'ar-LY' : 'en-US', { maximumFractionDigits: 3 }).format(n);

/** FINAL-H4: the materials flow per item (BOQ, ordered, received, issued, returned, installed) with the differences. Derived and read only. */
export function MaterialsFlowTab() {
  const { t, i18n } = useTranslation();
  const q = useMaterialsFlow();
  if (q.isLoading) return <LoadingSkeleton rows={3} />;
  const f = q.data;
  if (!f) return <EmptyState title={t('wh.flow_none')} />;
  const n = (v: number | null) => (v == null ? '—' : fmtAmount(v, i18n.language));
  type FlowRow = (typeof f.rows)[number];
  const num = (v: number | null) => (v == null ? '' : fmtAmount(v, i18n.language));
  const cols: StdCol<FlowRow>[] = [
    { id: 'item', label: t('wh.flow_item'), w: 240, cell: (r) => <><span className="mono">{r.item_code}</span> {(i18n.language === 'ar' && r.name_ar) || r.name}</>, text: (r) => `${r.item_code} ${(i18n.language === 'ar' && r.name_ar) || r.name}` },
    { id: 'boq', label: t('wh.flow_boq'), w: 90, end: true, cell: (r) => n(r.boq), text: (r) => num(r.boq) },
    { id: 'ordered', label: t('wh.flow_ordered'), w: 90, end: true, cell: (r) => n(r.ordered), text: (r) => num(r.ordered) },
    { id: 'received', label: t('wh.flow_received'), w: 90, end: true, cell: (r) => <span className={r.flags.includes('received_over_boq' as never) || r.flags.includes('received_over_ordered' as never) || r.flags.includes('received_short' as never) ? 'font-semibold text-lateInk' : ''}>{n(r.received)}</span>, text: (r) => num(r.received) },
    { id: 'issued', label: t('wh.flow_issued'), w: 90, end: true, cell: (r) => <span className={r.flags.includes('issued_over_received' as never) ? 'font-semibold text-lateInk' : ''}>{n(r.issued)}</span>, text: (r) => num(r.issued) },
    { id: 'returned', label: t('wh.flow_returned'), w: 90, end: true, cell: (r) => n(r.returned), text: (r) => num(r.returned) },
    { id: 'on_site', label: t('wh.flow_on_site'), w: 90, end: true, cell: (r) => n(r.on_hand_site), text: (r) => num(r.on_hand_site) },
    { id: 'installed', label: t('wh.flow_installed'), w: 90, end: true, cell: (r) => <span className={r.flags.includes('installed_over_issued' as never) || r.flags.includes('not_installed' as never) ? 'font-semibold text-lateInk' : ''}>{n(r.installed)}</span>, text: (r) => num(r.installed) },
  ];
  return (
    <div className="card p-4" data-testid="wh-flow">
      <p className="text-xs text-mute">{t('wh.flow_note')}</p>
      <p className="my-1 text-sm" data-testid="wh-flow-count">{t('wh.flow_flagged')}: <span className={f.flagged > 0 ? 'font-semibold text-lateInk' : ''}>{f.flagged}/{f.items}</span></p>
      {!f.installed_included && <p className="text-xs text-mute" data-testid="wh-flow-no-installed">{t('wh.flow_no_installed')}</p>}
      {f.rows.length === 0 && <p className="text-sm text-mute">{t('wh.flow_none')}</p>}
      {f.rows.length > 0 && (
        <StandardTable screen="warehouse-flow" testid="wh-flow-table" noun="items" cols={cols} rows={f.rows}
          rowId={(r) => String(r.item_id)} rowTestId={(r) => `wh-flow-${r.item_code}`}
          rowAttrs={(r) => ({ title: r.flags.map((x) => t(`wh.flow_${x}`)).join(', ') || undefined })} export={false} />
      )}
      {f.truncated && <p className="text-xs text-mute">{t('fhub.ctl_truncated')}</p>}
    </div>
  );
}
