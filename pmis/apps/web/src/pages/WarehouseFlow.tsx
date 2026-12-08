import { useTranslation } from 'react-i18next';
import { useMaterialsFlow } from '@/api/warehouse';
import { EmptyState, LoadingSkeleton } from '@/components/States';
import { StandardTable, type StdCol } from '@/components/StandardTable';
const fmtAmount = (n: number, lang: string) => new Intl.NumberFormat(lang === 'ar' ? 'ar-LY' : 'en-US', { maximumFractionDigits: 3 }).format(n);

type FlowRow = ReturnType<typeof useMaterialsFlow>['data'] extends infer D ? D extends { rows: (infer R)[] } ? R : never : never;

/** FINAL-H4: the materials flow per item (BOQ, ordered, received, issued, returned, installed) with the differences. Derived and read only. */
export function MaterialsFlowTab() {
  const { t, i18n } = useTranslation();
  const q = useMaterialsFlow();
  if (q.isLoading) return <LoadingSkeleton rows={3} />;
  const f = q.data;
  if (!f) return <EmptyState title={t('wh.flow_none')} />;
  const n = (v: number | null) => (v == null ? '—' : fmtAmount(v, i18n.language));
  const num = (id: string, get: (r: FlowRow) => number | null, flagKeys: string[] = []): StdCol<FlowRow> => ({
    id, label: t(`wh.flow_${id}`), w: 110,
    cell: (r) => { const bad = flagKeys.some((k) => r.flags.includes(k as never)) ? 'font-semibold text-lateInk' : ''; return <span className={`block text-end ${bad}`}>{n(get(r))}</span>; },
    text: (r) => n(get(r)),
  });
  const cols: StdCol<FlowRow>[] = [
    { id: 'item', label: t('wh.flow_item'), w: 220, cell: (r) => <><span className="mono">{r.item_code}</span> {(i18n.language === 'ar' && r.name_ar) || r.name}</>, text: (r) => `${r.item_code} ${(i18n.language === 'ar' && r.name_ar) || r.name}` },
    num('boq', (r) => r.boq),
    num('ordered', (r) => r.ordered),
    num('received', (r) => r.received, ['received_over_boq', 'received_over_ordered', 'received_short']),
    num('issued', (r) => r.issued, ['issued_over_received']),
    num('returned', (r) => r.returned),
    num('on_site', (r) => r.on_hand_site),
    num('installed', (r) => r.installed, ['installed_over_issued', 'not_installed']),
  ];
  return (
    <div className="card p-4" data-testid="wh-flow">
      <p className="text-xs text-mute">{t('wh.flow_note')}</p>
      <p className="my-1 text-sm" data-testid="wh-flow-count">{t('wh.flow_flagged')}: <span className={f.flagged > 0 ? 'font-semibold text-lateInk' : ''}>{f.flagged}/{f.items}</span></p>
      {!f.installed_included && <p className="text-xs text-mute" data-testid="wh-flow-no-installed">{t('wh.flow_no_installed')}</p>}
      <StandardTable<FlowRow> screen="warehouse-flow" testid="wh-flow-table" cols={cols} rows={f.rows} rowId={(r) => r.item_id} rowTestId={(r) => `wh-flow-${r.item_code}`}
        rowAttrs={(r) => { const hint = r.flags.map((x) => t(`wh.flow_${x}`)).join(', '); return { title: hint || undefined }; }}
        empty={t('wh.flow_none')} exportName="warehouse-materials-flow" noun="items" />
      {f.truncated && <p className="text-xs text-mute">{t('fhub.ctl_truncated')}</p>}
    </div>
  );
}
