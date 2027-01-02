import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  useAdvancedSettings, useCompareReport, useRemoveReportPack, useReportPacks, useReportPerformance,
  useRunReportPack, useSaveAdvancedSettings, useSaveReportPack,
  type CalculatedField, type CalcOp, type PackRun, type ReportCompare, type ReportLayout, type ReportRun,
} from '@/api/reports';
import { Tip } from './Tip';
import { Select } from '@/components/ui/Select';

function stripEdgeUnderscores(value: string): string {
  let start = 0;
  let end = value.length;
  while (start < end && value[start] === '_') start += 1;
  while (end > start && value[end - 1] === '_') end -= 1;
  return value.slice(start, end);
}

const OPS: CalcOp[] = ['add', 'sub', 'mul', 'div', 'pct', 'avg', 'min', 'max', 'coalesce'];

/**
 * Report Center advanced (11710). The calculated-field builder is visual only:
 * pick a numeric column, an operator and a column or a constant from lists —
 * no free formula text and no drag-and-drop (ADR 0016). The layout controls
 * order columns with up/down buttons (keyboard alternative) and the same
 * layout is saved in a design and applied to screen, print, CSV export and
 * the schedule payload. Comparison, custom packs, performance analytics and
 * the full advanced settings live here too; every switch is a setting an
 * admin chooses, never code.
 */
export function ReportAdvancedPanel(props: {
  reportKey: string;
  columns: ReportRun['columns'];
  calculated: CalculatedField[];
  onCalculated: (f: CalculatedField[]) => void;
  layout: ReportLayout;
  onLayout: (l: ReportLayout) => void;
  from: string; to: string;
  reportKeys: { key: string; label: string }[];
}) {
  const { t, i18n } = useTranslation();
  const ar = i18n.language === 'ar';
  const settings = useAdvancedSettings();
  const saveSettings = useSaveAdvancedSettings();
  const compare = useCompareReport();
  const packs = useReportPacks();
  const savePack = useSaveReportPack();
  const removePack = useRemoveReportPack();
  const runPack = useRunReportPack();
  const performance = useReportPerformance(30);
  const numeric = props.columns.filter((c) => c.kind === 'number');
  const [label, setLabel] = useState('');
  const [left, setLeft] = useState('');
  const [op, setOp] = useState<CalcOp>('add');
  const [rightKind, setRightKind] = useState<'column' | 'const'>('column');
  const [right, setRight] = useState('');
  const [constant, setConstant] = useState('0');
  const [packName, setPackName] = useState('');
  const [packReports, setPackReports] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [cmp, setCmp] = useState<ReportCompare | null>(null);
  const [packRun, setPackRun] = useState<PackRun | null>(null);
  const cfg = settings.data;
  const layoutCols = props.layout.columns ?? props.columns.map((c) => ({ code: c.code, visible: true }));

  const addField = () => {
    const name = label.trim();
    if (!name || !left || (rightKind === 'column' && !right)) return;
    const code = `calc_${stripEdgeUnderscores(name.toLowerCase().replace(/[^a-z0-9]+/g, '_')).slice(0, 50) || 'field'}`;
    props.onCalculated([...props.calculated, {
      code, label_en: name, label_ar: name, op,
      left: { kind: 'column', code: left },
      right: rightKind === 'column' ? { kind: 'column', code: right } : { kind: 'const', value: Number(constant) || 0 },
      decimals: 2,
    }]);
    setLabel('');
  };
  const moveColumn = (index: number, dir: -1 | 1) => {
    const next = [...layoutCols];
    const j = index + dir;
    if (j < 0 || j >= next.length) return;
    [next[index], next[j]] = [next[j]!, next[index]!];
    props.onLayout({ ...props.layout, columns: next });
  };
  const toggleSetting = (key: 'calculated_enabled' | 'compare_enabled' | 'packs_enabled' | 'layout_consistency_enabled' | 'performance_enabled' | 'cache_enabled' | 'quality_enabled' | 'consistency_block_publish') => {
    if (!cfg || reason.trim().length < 3) return;
    const { version, can_edit: _can, ...rest } = cfg;
    void _can;
    saveSettings.mutate({ version, reason: reason.trim(), settings: { ...rest, [key]: !cfg[key] } });
  };

  return (
    <details className="card p-3 print:hidden" data-testid="rc-advanced">
      <summary className="cursor-pointer font-semibold"><Tip text={t('reportAdvanced.hint')}><span>{t('reportAdvanced.title')}</span></Tip></summary>
      <div className="mt-3 space-y-4 text-sm">
        <section data-testid="rc-calc">
          <h3 className="font-semibold">{t('reportAdvanced.calc_title')}</h3>
          <p className="text-mute">{cfg?.calculated_enabled ? t('reportAdvanced.calc_hint') : t('reportAdvanced.calc_off')}</p>
          <ul className="space-y-1">
            {props.calculated.map((f, i) => (
              <li key={f.code} className="flex items-center gap-2" data-testid={`rc-calc-${f.code}`}>
                <span>{ar ? f.label_ar : f.label_en}</span>
                <button type="button" className="btn" onClick={() => props.onCalculated(props.calculated.filter((_, j) => j !== i))}>{t('reportAdvanced.remove')}</button>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <label>{t('reportAdvanced.calc_name')}<input className="input block" value={label} onChange={(e) => setLabel(e.target.value)} data-testid="rc-calc-name" /></label>
            <label>{t('reportAdvanced.calc_left')}
              <Select className="input block" value={left} onChange={(e) => setLeft(e.target.value)} data-testid="rc-calc-left">
                <option value="">{t('reportAdvanced.pick')}</option>
                {numeric.map((c) => <option key={c.code} value={c.code}>{ar ? c.label_ar : c.label_en}</option>)}
              </Select></label>
            <label>{t('reportAdvanced.calc_op')}
              <Select className="input block" value={op} onChange={(e) => setOp(e.target.value as CalcOp)} data-testid="rc-calc-op">
                {OPS.map((o) => <option key={o} value={o}>{t(`reportAdvanced.op.${o}`)}</option>)}
              </Select></label>
            <label>{t('reportAdvanced.calc_right_kind')}
              <Select className="input block" value={rightKind} onChange={(e) => setRightKind(e.target.value as 'column' | 'const')} data-testid="rc-calc-right-kind">
                <option value="column">{t('reportAdvanced.calc_column')}</option>
                <option value="const">{t('reportAdvanced.calc_const')}</option>
              </Select></label>
            {rightKind === 'column' ? (
              <label>{t('reportAdvanced.calc_right')}
                <Select className="input block" value={right} onChange={(e) => setRight(e.target.value)} data-testid="rc-calc-right">
                  <option value="">{t('reportAdvanced.pick')}</option>
                  {numeric.map((c) => <option key={c.code} value={c.code}>{ar ? c.label_ar : c.label_en}</option>)}
                </Select></label>
            ) : (
              <label>{t('reportAdvanced.calc_const')}<input className="input block" type="number" value={constant} onChange={(e) => setConstant(e.target.value)} data-testid="rc-calc-const" /></label>
            )}
            <button type="button" className="btn" disabled={!cfg?.calculated_enabled || !label.trim() || !left} onClick={addField} data-testid="rc-calc-add">{t('reportAdvanced.calc_add')}</button>
          </div>
        </section>

        <section data-testid="rc-layout">
          <h3 className="font-semibold">{t('reportAdvanced.layout_title')}</h3>
          <p className="text-mute">{t('reportAdvanced.layout_hint')}</p>
          <div className="flex flex-wrap gap-2">
            <label>{t('reportAdvanced.orientation')}
              <Select className="input block" value={props.layout.orientation ?? 'landscape'} data-testid="rc-layout-orientation"
                onChange={(e) => props.onLayout({ ...props.layout, orientation: e.target.value as 'portrait' | 'landscape' })}>
                <option value="landscape">{t('reportAdvanced.landscape')}</option>
                <option value="portrait">{t('reportAdvanced.portrait')}</option>
              </Select></label>
            <label>{t('reportAdvanced.paper')}
              <Select className="input block" value={props.layout.paper ?? 'A4'} data-testid="rc-layout-paper"
                onChange={(e) => props.onLayout({ ...props.layout, paper: e.target.value as 'A4' | 'A3' | 'Letter' })}>
                <option value="A4">A4</option><option value="A3">A3</option><option value="Letter">Letter</option>
              </Select></label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={props.layout.show_totals ?? true} data-testid="rc-layout-totals"
              onChange={(e) => props.onLayout({ ...props.layout, show_totals: e.target.checked })} />{t('reportAdvanced.show_totals')}</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={props.layout.show_as_of ?? true} data-testid="rc-layout-asof"
              onChange={(e) => props.onLayout({ ...props.layout, show_as_of: e.target.checked })} />{t('reportAdvanced.show_as_of')}</label>
          </div>
          <ul className="space-y-1">
            {layoutCols.map((c, i) => {
              const col = props.columns.find((x) => x.code === c.code);
              return (
                <li key={c.code} className="flex items-center gap-2" data-testid={`rc-layout-col-${c.code}`}>
                  <label className="flex items-center gap-1">
                    <input type="checkbox" checked={c.visible} data-testid={`rc-layout-visible-${c.code}`}
                      onChange={(e) => props.onLayout({ ...props.layout, columns: layoutCols.map((x) => (x.code === c.code ? { ...x, visible: e.target.checked } : x)) })} />
                    {col ? (ar ? col.label_ar : col.label_en) : c.code}
                  </label>
                  <button type="button" className="btn" aria-label={t('reportAdvanced.move_up')} onClick={() => moveColumn(i, -1)}>↑</button>
                  <button type="button" className="btn" aria-label={t('reportAdvanced.move_down')} onClick={() => moveColumn(i, 1)}>↓</button>
                </li>
              );
            })}
          </ul>
        </section>

        <section data-testid="rc-compare">
          <h3 className="font-semibold">{t('reportAdvanced.compare_title')}</h3>
          <p className="text-mute">{t('reportAdvanced.compare_hint')}</p>
          <button type="button" className="btn" disabled={!cfg?.compare_enabled || compare.isPending} data-testid="rc-compare-run"
            onClick={() => compare.mutate(
              { key: props.reportKey, left: { ...(props.from ? { from: props.from } : {}), ...(props.to ? { to: props.to } : {}) }, right: {} },
              { onSuccess: setCmp },
            )}>{t('reportAdvanced.compare_run')}</button>
          {cmp && (
            <div data-testid="rc-compare-result">
              <p>{t('reportAdvanced.compare_result', { added: cmp.added.length, removed: cmp.removed.length, changed: cmp.changed.length, unchanged: cmp.unchanged, delta: cmp.totals_delta.count })}</p>
              {cmp.changed.length > 0 && (
                <div role="table" className="w-full text-sm" data-testid="rc-compare-cells">
                  <div role="row" className="text-mute"><span role="columnheader" className="text-start font-semibold">{t('reportAdvanced.compare_changed_cells')}</span></div>
                  {cmp.changed.flatMap((c) => c.changes.map((ch) => (
                    <div role="row" key={`${c.key}-${ch.column}`} className="border-t border-line bg-warnSoft">
                      <span role="cell">{c.key} · {ch.column}: {String(ch.before ?? '—')} → {String(ch.after ?? '—')}</span>
                    </div>
                  )))}
                </div>
              )}
              <button type="button" className="btn" data-testid="rc-compare-export"
                onClick={() => compare.mutate(
                  { key: props.reportKey, left: { ...(props.from ? { from: props.from } : {}), ...(props.to ? { to: props.to } : {}) }, right: {}, format: 'csv' },
                  { onSuccess: (out) => {
                    if (!out.csv) return;
                    const a = document.createElement('a');
                    a.href = URL.createObjectURL(new Blob([out.csv], { type: 'text/csv;charset=utf-8' }));
                    a.download = `${props.reportKey}-diff.csv`; a.click(); URL.revokeObjectURL(a.href);
                  } },
                )}>{t('reportAdvanced.compare_export')}</button>
            </div>
          )}
        </section>

        <section data-testid="rc-packs">
          <h3 className="font-semibold">{t('reportAdvanced.packs_title')}</h3>
          <p className="text-mute">{cfg?.packs_enabled ? t('reportAdvanced.packs_hint') : t('reportAdvanced.packs_off')}</p>
          <ul className="space-y-1">
            {(packs.data?.items ?? []).map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2" data-testid={`rc-pack-${p.id}`}>
                <span className="font-semibold">{ar && p.name_ar ? p.name_ar : p.name}</span>
                <span className="text-mute">{t('reportAdvanced.pack_sections', { count: p.sections.length })}</span>
                <button type="button" className="btn" onClick={() => runPack.mutate(p.id, { onSuccess: setPackRun })} data-testid={`rc-pack-run-${p.id}`}>{t('reportAdvanced.pack_run')}</button>
                {p.mine && <button type="button" className="btn" onClick={() => removePack.mutate(p.id)}>{t('reportAdvanced.remove')}</button>}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <label>{t('reportAdvanced.pack_name')}<input className="input block" value={packName} onChange={(e) => setPackName(e.target.value)} data-testid="rc-pack-name" /></label>
            <label>{t('reportAdvanced.pack_reports')}
              <Select className="input block" multiple value={packReports} data-testid="rc-pack-reports"
                onChange={(e) => setPackReports([...e.target.selectedOptions].map((o) => o.value))}>
                {props.reportKeys.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
              </Select></label>
            <button type="button" className="btn" disabled={!cfg?.packs_enabled || !packName.trim() || !packReports.length || savePack.isPending} data-testid="rc-pack-save"
              onClick={() => savePack.mutate({
                name: packName.trim(),
                sections: packReports.map((key, i) => ({
                  key: `section_${i + 1}`, title_en: props.reportKeys.find((r) => r.key === key)?.label ?? key,
                  title_ar: props.reportKeys.find((r) => r.key === key)?.label ?? key, report_key: key, required: i === 0,
                  params: { layout: props.layout, ...(props.calculated.length ? { calculated_fields: props.calculated } : {}) },
                })),
              }, { onSuccess: () => { setPackName(''); setPackReports([]); } })}>{t('reportAdvanced.pack_save')}</button>
          </div>
          {packRun && (
            <div data-testid="rc-pack-result">
              <p>{packRun.complete ? t('reportAdvanced.pack_complete') : t('reportAdvanced.pack_missing', { sections: packRun.missing_required.join(', ') })}</p>
              <ul>{packRun.sections.map((s) => <li key={s.key}>{ar ? s.title_ar : s.title_en}: {s.present ? (s.run ? t('reportAdvanced.pack_rows', { count: s.run.totals.count }) : '✓') : t('reportAdvanced.pack_not_readable')}</li>)}</ul>
            </div>
          )}
        </section>

        {performance.data && (
          <section data-testid="rc-performance">
            <h3 className="font-semibold">{t('reportAdvanced.performance_title')}</h3>
            {performance.data.items.length === 0 ? <p className="text-mute">{t('reportAdvanced.performance_none')}</p> : (
              <div role="table" className="w-full text-sm"><div role="row" className="flex text-mute">
                <span role="columnheader" className="flex-1 text-start font-semibold">{t('reportAdvanced.perf_report')}</span><span role="columnheader" className="flex-1 text-start font-semibold">{t('reportAdvanced.perf_runs')}</span>
                <span role="columnheader" className="flex-1 text-start font-semibold">{t('reportAdvanced.perf_p95')}</span><span role="columnheader" className="flex-1 text-start font-semibold">{t('reportAdvanced.perf_failures')}</span><span role="columnheader" className="flex-1 text-start font-semibold">{t('reportAdvanced.perf_flags')}</span>
              </div>
                {performance.data.items.map((i) => (
                  <div role="row" key={i.report_key} className="flex border-t border-line" data-testid={`rc-perf-${i.report_key}`}>
                    <span role="cell" className="flex-1">{i.report_key}</span><span role="cell" className="flex-1">{i.runs}</span><span role="cell" className="flex-1">{i.p95_ms} ms</span><span role="cell" className="flex-1">{i.failures}</span><span role="cell" className="flex-1">{i.flags.join(', ')}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {cfg?.can_edit && (
          <section data-testid="rc-advanced-settings">
            <h3 className="font-semibold">{t('reportAdvanced.settings_title')}</h3>
            <label>{t('reportAdvanced.settings_reason')}<input className="input block" value={reason} onChange={(e) => setReason(e.target.value)} data-testid="rc-advanced-reason" /></label>
            <div className="flex flex-wrap gap-2">
              {(['calculated_enabled', 'compare_enabled', 'packs_enabled', 'layout_consistency_enabled', 'performance_enabled', 'cache_enabled', 'quality_enabled', 'consistency_block_publish'] as const).map((key) => (
                <label key={key} className="flex items-center gap-1">
                  <input type="checkbox" checked={cfg[key]} disabled={reason.trim().length < 3 || saveSettings.isPending}
                    data-testid={`rc-setting-${key}`} onChange={() => toggleSetting(key)} />
                  {t(`reportAdvanced.setting.${key}`)}
                </label>
              ))}
            </div>
          </section>
        )}
      </div>
    </details>
  );
}
