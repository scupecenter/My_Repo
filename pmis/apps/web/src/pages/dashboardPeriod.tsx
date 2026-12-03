import { useTranslation } from 'react-i18next';
import { COMPARE_MODES, parseCompare, type CompareMode } from '@/lib/periodCompare';
import { Combobox } from '@/components/Combobox';

/** The "Compare with" choice of the Dashboard filter bar. It lives in the URL (`cmp`) like the other filters, so a shared link keeps it. */
export function PeriodCompareSelect({ value, onChange }: { value: string; onChange: (v: CompareMode | '') => void }) {
  const { t } = useTranslation();
  return (
    <label className="text-sm font-semibold" title={t('dash.compare.hint')}>
      {t('dash.compare.label')}
      <Combobox testid="dash-compare" label={t('dash.compare.none')} placeholder={t('dash.compare.none')} emptyText={t('picker.none')} value={parseCompare(value)}

          options={[{ id: '', label: t('dash.compare.none') }, ...COMPARE_MODES.map((m) => ({ id: m, label: `${t(`dash.compare.${m}`)}` }))]} onChange={(id) => onChange(parseCompare(id))} />
    </label>
  );
}

/** A small change chip: "+2.5 vs last week". Higher is better only when `goodUp` is set; otherwise it stays neutral. */
export function ChangeChip({ delta, mode, unit = '', goodUp, testid }: { delta: number | null; mode: CompareMode | ''; unit?: string; goodUp?: boolean; testid?: string }) {
  const { t } = useTranslation();
  if (!mode || delta === null) return null;
  const tone = delta === 0 || goodUp === undefined ? 'text-mute' : (delta > 0) === goodUp ? 'text-doneInk' : 'text-lateInk';
  const sign = delta > 0 ? '+' : '';
  return <span className={`tnum text-xs ${tone}`} data-testid={testid} title={t('dash.compare.chip_hint', { mode: t(`dash.compare.${mode}`) })}>{sign}{delta}{unit} {t(`dash.compare.vs_${mode}`)}</span>;
}
