import { useTranslation } from 'react-i18next';
import { useMaterialsFlow } from '@/api/warehouse';
import { StandardTable, type StdCol } from '@/components/StandardTable';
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
  type Row = (typeof f.rows)[number];
  const bad = (r: Row, ...ks: string[]) => (ks.some((k) => r.flags.includes(k as never)) ? 'font-semibold text-lateInk' : '');
  const num = (id: string, label: string, get: (r: Row) => number | null, ks: string[] = []): StdCol<Row> => ({ id, label, w: 100, text: (r) => n(get(r)), cell: (r) => <span className={`block text-end ${bad(r, ...ks)}`}>{n(get(r))}</span> });
  const name = (r: Row) => `${r.item_code} ${(i18n.language === 'ar' && r.name_ar) || r.name}`;
  const cols: StdCol<Row>[] = [
    { id: 'item', label: t('wh.flow_item'), w: 240, pinned: true, multi: true, text: name, cell: (r) => <span><span className="mono">{r.item_code}</span> {(i18n.language === 'ar' && r.name_ar) || r.name}</span> },
    num('boq', t('wh.flow_boq'), (r) => r.boq),
    num('ordered', t('wh.flow_ordered'), (r) => r.ordered),
    num('received', t('wh.flow_received'), (r) => r.received, ['received_over_boq', 'received_over_ordered', 'received_short']),
    num('issued', t('wh.flow_issued'), (r) => r.issued, ['issued_over_received']),
    num('returned', t('wh.flow_returned'), (r) => r.returned),
    num('on_site', t('wh.flow_on_site'), (r) => r.on_hand_site),
    num('installed', t('wh.flow_installed'), (r) => r.installed, ['installed_over_issued', 'not_installed']),
  ];
  return (
    <div className="card p-4" data-testid="wh-flow">
      <p className="text-xs text-mute">{t('wh.flow_note')}</p>
      <p className="my-1 text-sm" data-testid="wh-flow-count">{t('wh.flow_flagged')}: <span className={f.flagged > 0 ? 'font-semibold text-lateInk' : ''}>{f.flagged}/{f.items}</span></p>
      {!f.installed_included && <p className="text-xs text-mute" data-testid="wh-flow-no-installed">{t('wh.flow_no_installed')}</p>}
      {f.rows.length === 0 && <p className="text-sm text-mute">{t('wh.flow_none')}</p>}
      {f.rows.length > 0 && (
        <StandardTable<Row> screen="wh-flow" export={false} testid="wh-flow-table" ariaLabel={t('wh.tab_flow')} cols={cols} rows={f.rows} rowId={(r) => String(r.item_id)} rowTestId={(r) => `wh-flow-${r.item_code}`}
          rowAttrs={(r) => ({ title: r.flags.map((x) => t(`wh.flow_${x}`)).join(', ') || undefined })} noun="items" exportName="materials-flow" />
      )}
      {f.truncated && <p className="text-xs text-mute">{t('fhub.ctl_truncated')}</p>}
    </div>
  );
}
