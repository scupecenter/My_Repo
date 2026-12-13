import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { downloadFile } from '@/api/client';
import { DQ_ALL_CHECKS, DQ_CHECKS, DQ_FIELDS, useDataQualityAlerts, useDataQualityReport, useDataQualitySettings, useDataQualityTrend, useDataQualityTrendsSettings, usePruneDataQualitySnapshots, useSetDataQualitySettings, useSetDataQualityTrendsSettings, type DataQualityInput, type DataQualityTrendsInput } from '@/api/dataQuality';
import { useRegions } from '@/api/sites';
import { errText, FormDialog } from '@/components/FormDialog';
import { QueryFallback } from '@/components/States';
import { useToast } from '@/components/Toast';
import { UnsavedGuard } from '@/lib/unsavedGuard';

type Draft = Omit<DataQualityInput, 'reason'>;
const cell = (v: unknown): string => (Array.isArray(v) ? v.join(', ') : v === null || v === undefined ? '' : String(v));

/**
 * Settings > Data > Quality (D3): the read-only Data quality report and the setting that switches its checks on. The report writes nothing, shows only
 * the regions of the person, and names what is wrong without showing field values. The setting is audited, with a reason, a step-up and If-Match.
 */
export function DataQualityScreen() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const q = useDataQualitySettings(), set = useSetDataQualitySettings();
  const regs = useRegions().data ?? [];
  const [check, setCheck] = useState('');
  const [region, setRegion] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState(false);
  const rep = useDataQualityReport(check, region, !!q.data?.enabled);
  if (!q.data) return <QueryFallback queries={[q]} testid="dq-loading" />;
  const cur = q.data;
  const base: Draft = { enabled: cur.enabled, checks: cur.checks, required_site_fields: cur.required_site_fields, max_rows: cur.max_rows };
  const v = draft ?? base;
  const dirty = JSON.stringify(v) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<Draft>) => setDraft({ ...v, ...p });
  const toggle = (list: string[], k: string, on: boolean) => (on ? [...list, k] : list.filter((x) => x !== k));
  const save = (reason: string, done: (ok: boolean) => void) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { setDraft(null); done(true); }, onError: () => done(false) });
  return (
    <div className="space-y-4" data-testid="page-data-quality">
      <section className="card space-y-3 p-4">
        <div><h2 className="font-bold">{t('dq.title')}</h2><p className="text-sm text-mute">{t('dq.note')}</p></div>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="dq-enabled" checked={v.enabled} disabled={ro} onChange={(e) => patch({ enabled: e.target.checked })} />
          <span className="font-semibold">{t('dq.enabled')}</span></label>
        <fieldset><legend className="mb-1 text-sm font-semibold">{t('dq.checks')}</legend>
          <div className="flex flex-wrap gap-2">{DQ_CHECKS.map((k) => (
            <label key={k} className="chip cursor-pointer gap-1 border border-line bg-card"><input type="checkbox" data-testid={`dq-on-${k}`} disabled={ro} checked={v.checks.includes(k)} onChange={(e) => patch({ checks: toggle(v.checks, k, e.target.checked) })} />{t(`dq.check_${k}`)}</label>))}</div>
        </fieldset>
        <fieldset><legend className="mb-1 text-sm font-semibold">{t('dq.fields')}</legend>
          <div className="flex flex-wrap gap-2">{DQ_FIELDS.map((k) => (
            <label key={k} className="chip cursor-pointer gap-1 border border-line bg-card"><input type="checkbox" data-testid={`dq-field-${k}`} disabled={ro} checked={v.required_site_fields.includes(k)} onChange={(e) => patch({ required_site_fields: toggle(v.required_site_fields, k, e.target.checked) })} />{t(`dq.field_${k}`)}</label>))}</div>
          <p className="mt-1 text-xs text-mute">{t('dq.fields_note')}</p>
        </fieldset>
        <label className="block w-40 text-xs font-semibold text-mute">{t('dq.max_rows')}<input type="number" min={10} max={500} className="input mt-1 w-full" data-testid="dq-max" value={v.max_rows} disabled={ro} onChange={(e) => patch({ max_rows: Number(e.target.value) })} /></label>
        {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />}
        {ro ? <p className="text-sm text-mute" data-testid="dq-readonly">{t('dq.readonly')}</p>
          : <button className="btn btn-accent" data-testid="dq-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
        {open && (
          <FormDialog open onClose={() => setOpen(false)} testid="dq-dialog" title={t('dq.title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
            onSubmit={(reason) => set.mutate({ version: cur.version, ...v, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); } })}>
            <p className="text-sm text-mute">{t('dq.confirm')}</p>
          </FormDialog>
        )}
      </section>
      <TrendsSettings />
      <section className="card space-y-3 p-4" data-testid="dq-report">
        <div className="flex flex-wrap items-end gap-3">
          <h2 className="me-auto font-bold">{t('dq.report')}</h2>
          <label className="text-xs font-semibold text-mute">{t('dq.pick_check')}
            <select className="input mt-1 block" data-testid="dq-check" value={check} onChange={(e) => setCheck(e.target.value)}>
              <option value="">{t('dq.all_checks')}</option>{DQ_ALL_CHECKS.map((k) => <option key={k} value={k}>{t(`dq.check_${k}`)}</option>)}</select></label>
          <label className="text-xs font-semibold text-mute">{t('dq.pick_region')}
            <select className="input mt-1 block" data-testid="dq-region" value={region} onChange={(e) => setRegion(e.target.value)}>
              <option value="">{t('dq.all_regions')}</option>{regs.map((r) => <option key={r.id} value={String(r.id)}>{i18n.language === 'ar' && r.name_ar ? r.name_ar : r.name_en}</option>)}</select></label>
        </div>
        {!cur.enabled ? <p className="text-sm text-mute" data-testid="dq-off">{t('dq.off')}</p>
          : !rep.data ? <QueryFallback queries={[rep]} testid="dq-report-loading" />
          : rep.data.checks.length === 0 ? <p className="text-sm text-mute">{t('dq.none_on')}</p>
          : rep.data.checks.map((c) => (
            <div key={c.check} data-testid={`dq-result-${c.check}`}>
              <h3 className="text-sm font-semibold">{t(`dq.check_${c.check}`)} <span className="chip bg-accentSoft text-accentText" data-testid={`dq-count-${c.check}`}>{c.count}</span></h3>
              <p className="text-xs text-mute">{t(`dq.check_${c.check}_help`)}</p>
              {c.count === 0 ? <p className="text-sm text-mute">{t('dq.clean')}</p> : (
                <div className="overflow-x-auto"><table className="mt-1 w-full text-sm"><tbody>
                  {c.rows.map((r, i) => (
                    <tr key={i} className="border-t border-line" data-testid={`dq-row-${c.check}`}>
                      {Object.entries(r).filter(([k]) => !k.endsWith('_id') || k === 'region_id').map(([k, val]) => <td key={k} className="p-1"><span className="text-xs text-mute">{k}</span> <span className="mono">{cell(val)}</span></td>)}
                      {typeof r.site_id === 'string' && <td className="p-1"><Link className="text-accentText underline" to={`/sites/${r.site_id}`}>{t('dq.open_site')}</Link></td>}
                      {typeof r.register_key === 'string' && typeof r.record_id === 'string' && <td className="p-1"><Link className="text-accentText underline" to={`/registers/${r.register_key}/records/${r.record_id}`}>{t('dq.open_record')}</Link></td>}
                      {typeof r.kind === 'string' && <td className="p-1"><Link className="text-accentText underline" to={`/admin/settings/data/mapping?kind=${r.kind}&status=pending`}>{t('dq.open_queue')}</Link></td>}
                    </tr>))}
                </tbody></table></div>)}
              {c.truncated && <p className="text-xs text-mute" data-testid={`dq-more-${c.check}`}>{t('dq.truncated', { n: rep.data?.max_rows })}</p>}
            </div>))}
      </section>
      <TrendSection enabled={!!q.data?.enabled} />
    </div>
  );
}

type TrendsDraft = Omit<DataQualityTrendsInput, 'reason'>;

/**
 * Settings > Data > Quality, trends (C5-8, migration 10521): the freshness check, the threshold per check, the periodic summary, the PMO
 * registers and the maintenance mute. Off by default where the spec says. Changed by a System Admin or a delegate of settings edit for all
 * regions, with a reason (audited `data_quality_trends_update`).
 */
function TrendsSettings() {
  const { t } = useTranslation();
  const toast = useToast();
  const q = useDataQualityTrendsSettings(), set = useSetDataQualityTrendsSettings();
  const [draft, setDraft] = useState<TrendsDraft | null>(null);
  const [open, setOpen] = useState(false);
  const [daysText, setDaysText] = useState<string | null>(null);
  const [pmoText, setPmoText] = useState<string | null>(null);
  if (!q.data) return <QueryFallback queries={[q]} testid="dq-trends-loading" />;
  const cur = q.data;
  const base: TrendsDraft = {
    freshness_enabled: cur.freshness_enabled, freshness_default_days: cur.freshness_default_days, freshness_days: cur.freshness_days,
    thresholds: cur.thresholds, threshold_warn_pct: cur.threshold_warn_pct, summary_frequency: cur.summary_frequency,
    threshold_notify: cur.threshold_notify, snapshot_retention_days: cur.snapshot_retention_days,
    pmo_register_keys: cur.pmo_register_keys, maintenance_mute_until: cur.maintenance_mute_until,
  };
  const v = draft ?? base;
  const shownDays = daysText ?? Object.entries(v.freshness_days).map(([k, d]) => `${k}=${d}`).join('\n');
  const shownPmo = pmoText ?? v.pmo_register_keys.join('\n');
  const parseDays = (text: string): Record<string, number> => {
    const o: Record<string, number> = {};
    for (const line of text.split('\n')) {
      const m = /^([a-z][a-z0-9_]{0,79})=([0-9]+)$/.exec(line.trim());
      if (m) o[m[1]!] = Number(m[2]);
    }
    return o;
  };
  const parsePmo = (text: string): string[] => [...new Set(text.split('\n').map((x) => x.trim()).filter((x) => /^[a-z][a-z0-9_]{0,79}$/.test(x)))];
  const merged: TrendsDraft = { ...v, freshness_days: parseDays(shownDays), pmo_register_keys: parsePmo(shownPmo) };
  const dirty = JSON.stringify(merged) !== JSON.stringify(base);
  const ro = !cur.can_edit;
  const patch = (p: Partial<TrendsDraft>) => setDraft({ ...v, ...p });
  const save = (reason: string, done: (ok: boolean) => void) => set.mutate({ version: cur.version, ...merged, reason }, { onSuccess: () => { setDraft(null); setDaysText(null); setPmoText(null); done(true); }, onError: () => done(false) });
  const thresholdOf = (k: string): string => (v.thresholds[k] === undefined ? '' : String(v.thresholds[k]));
  const setThreshold = (k: string, raw: string) => {
    const next = { ...v.thresholds };
    if (raw.trim() === '' || Number.isNaN(Number(raw))) delete next[k];
    else next[k] = Number(raw);
    patch({ thresholds: next });
  };
  const muteShown = v.maintenance_mute_until ? v.maintenance_mute_until.slice(0, 16) : '';
  return (
    <section className="card space-y-3 p-4">
      <div><h2 className="font-bold">{t('dq.trends_title')}</h2><p className="text-sm text-mute">{t('dq.trends_note')}</p></div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="dq-trends-freshness" checked={v.freshness_enabled} disabled={ro} onChange={(e) => patch({ freshness_enabled: e.target.checked })} />
        <span className="font-semibold">{t('dq.trends_freshness')}</span></label>
      <label className="block w-40 text-xs font-semibold text-mute">{t('dq.trends_freshness_days')}<input type="number" min={1} max={365} className="input mt-1 w-full" data-testid="dq-trends-days" value={v.freshness_default_days} disabled={ro} onChange={(e) => patch({ freshness_default_days: Number(e.target.value) })} /></label>
      <label className="block text-xs font-semibold text-mute">{t('dq.trends_freshness_per_register')}<textarea rows={3} className="input mt-1 w-full" data-testid="dq-trends-days-per" value={shownDays} disabled={ro} onChange={(e) => setDaysText(e.target.value)} /></label>
      <label className="block text-xs font-semibold text-mute">{t('dq.trends_pmo_keys')}<textarea rows={3} className="input mt-1 w-full" data-testid="dq-trends-pmo" value={shownPmo} disabled={ro} onChange={(e) => setPmoText(e.target.value)} />
        <span className="mt-1 block text-xs font-normal text-mute">{t('dq.trends_pmo_keys_note')}</span></label>
      <fieldset><legend className="mb-1 text-sm font-semibold">{t('dq.trends_thresholds')}</legend>
        <div className="flex flex-wrap gap-3">{DQ_ALL_CHECKS.map((k) => (
          <label key={k} className="block w-44 text-xs font-semibold text-mute">{t(`dq.check_${k}`)}
            <input type="number" min={1} className="input mt-1 w-full" data-testid={`dq-threshold-${k}`} value={thresholdOf(k)} disabled={ro} onChange={(e) => setThreshold(k, e.target.value)} /></label>))}</div>
      </fieldset>
      <div className="flex flex-wrap gap-3">
        <label className="block w-40 text-xs font-semibold text-mute">{t('dq.trends_warn_pct')}<input type="number" min={1} max={99} className="input mt-1 w-full" data-testid="dq-trends-warn" value={v.threshold_warn_pct} disabled={ro} onChange={(e) => patch({ threshold_warn_pct: Number(e.target.value) })} /></label>
        <label className="block w-40 text-xs font-semibold text-mute">{t('dq.trends_summary')}
          <select className="input mt-1 block w-full" data-testid="dq-trends-summary" value={v.summary_frequency} disabled={ro} onChange={(e) => patch({ summary_frequency: e.target.value as 'daily' | 'weekly' })}>
            <option value="daily">{t('dq.trends_summary_daily')}</option><option value="weekly">{t('dq.trends_summary_weekly')}</option></select></label>
        <label className="block w-40 text-xs font-semibold text-mute">{t('dq.trends_retention')}<input type="number" min={30} max={1825} className="input mt-1 w-full" data-testid="dq-trends-retention" value={v.snapshot_retention_days} disabled={ro} onChange={(e) => patch({ snapshot_retention_days: Number(e.target.value) })} /></label>
      </div>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" data-testid="dq-trends-notify" checked={v.threshold_notify} disabled={ro} onChange={(e) => patch({ threshold_notify: e.target.checked })} />
        <span className="font-semibold">{t('dq.trends_notify')}</span></label>
      <label className="block w-64 text-xs font-semibold text-mute">{t('dq.trends_mute')}<input type="datetime-local" className="input mt-1 w-full" data-testid="dq-trends-mute" value={muteShown} disabled={ro} onChange={(e) => patch({ maintenance_mute_until: e.target.value ? `${e.target.value}:00Z` : null })} />
        <span className="mt-1 block text-xs font-normal text-mute">{t('dq.trends_mute_note')}</span></label>
      {!ro && <UnsavedGuard scope="settings" dirty={dirty} needsReason label={t('ui.guard_settings')} onSave={(reason) => new Promise<boolean>((res) => save(reason, res))} />}
      {ro ? <p className="text-sm text-mute" data-testid="dq-trends-readonly">{t('dq.readonly')}</p>
        : <button className="btn btn-accent" data-testid="dq-trends-save" disabled={!dirty} onClick={() => setOpen(true)}>{t('common.save')}</button>}
      {open && (
        <FormDialog open onClose={() => setOpen(false)} testid="dq-trends-dialog" title={t('dq.trends_title')} busy={set.isPending} error={set.isError ? errText(set.error, t) : null}
          onSubmit={(reason) => set.mutate({ version: cur.version, ...merged, reason }, { onSuccess: () => { toast(t('settings.audited')); setOpen(false); setDraft(null); setDaysText(null); setPmoText(null); } })}>
          <p className="text-sm text-mute">{t('dq.trends_confirm')}</p>
        </FormDialog>
      )}
    </section>
  );
}

/** One check's daily trend (C5-8): an inline sparkline, the day-over-day change and a CSV download. */
function TrendBlock({ check, scope, registerKey, enabled }: { check: string; scope: 'general' | 'pmo'; registerKey: string; enabled: boolean }) {
  const { t } = useTranslation();
  const q = useDataQualityTrend(check, scope, registerKey, enabled);
  if (!enabled) return null;
  const testid = `dq-trend-${scope}-${check}${registerKey ? `-${registerKey}` : ''}`;
  if (!q.data) return <div data-testid={testid}><QueryFallback queries={[q]} testid={`${testid}-loading`} /></div>;
  const pts = q.data.points;
  const last = pts.length ? pts[pts.length - 1]!.count : 0;
  const max = Math.max(1, ...pts.map((p) => p.count));
  const w = 200, h = 40;
  const xy = pts.map((p, i) => `${pts.length === 1 ? w / 2 : (i * w) / (pts.length - 1)},${h - (p.count / max) * (h - 4) - 2}`).join(' ');
  const delta = q.data.delta ?? null;
  const onCsv = () => { void downloadFile('/reports/data-quality/trend.csv', { check, scope, ...(registerKey ? { register_key: registerKey } : {}) }); };
  return (
    <div data-testid={testid}>
      <h4 className="text-sm font-semibold">{t(`dq.check_${check}`)}{registerKey ? ` · ${registerKey}` : ''} <span className="chip bg-accentSoft text-accentText">{last}</span></h4>
      {pts.length === 0 ? <p className="text-sm text-mute">{t('dq.trend_no_data')}</p> : (
        <>
          <svg width={w} height={h} role="img" aria-label={t(`dq.check_${check}`)}><polyline points={xy} fill="none" stroke="currentColor" strokeWidth="2" /></svg>
          <p className="text-xs text-mute">{delta === null ? '' : delta > 0 ? t('dq.trend_delta_up', { n: delta }) : delta < 0 ? t('dq.trend_delta_down', { n: Math.abs(delta) }) : t('dq.trend_delta_flat')}</p>
        </>
      )}
      <button className="btn mt-1" data-testid={`${testid}-csv`} onClick={onCsv}>{t('dq.trend_csv')}</button>
    </div>
  );
}

/** The trend section (C5-8): one sparkline per check, the PMO registers, the threshold alerts and the prune. */
function TrendSection({ enabled }: { enabled: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const tq = useDataQualityTrendsSettings();
  const alerts = useDataQualityAlerts('', enabled);
  const prune = usePruneDataQualitySnapshots();
  const pmoKeys = tq.data?.pmo_register_keys ?? [];
  return (
    <section className="card space-y-3 p-4" data-testid="dq-trend">
      <div><h2 className="font-bold">{t('dq.trend_title')}</h2><p className="text-sm text-mute">{t('dq.trends_scoped_note')}</p></div>
      {DQ_ALL_CHECKS.map((k) => <TrendBlock key={k} check={k} scope="general" registerKey="" enabled={enabled} />)}
      {pmoKeys.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold">{t('dq.trend_scope_pmo')}</h3>
          {pmoKeys.map((rk) => <TrendBlock key={rk} check="register_stale" scope="pmo" registerKey={rk} enabled={enabled} />)}
        </div>
      )}
      <div>
        <h3 className="text-sm font-semibold">{t('dq.alerts_title')}</h3>
        {!enabled ? <p className="text-sm text-mute">{t('dq.off')}</p>
          : !alerts.data ? <QueryFallback queries={[alerts]} testid="dq-alerts-loading" />
          : alerts.data.items.length === 0 ? <p className="text-sm text-mute">{t('dq.alerts_none')}</p>
          : alerts.data.items.map((a) => (
            <p key={a.id} className="text-sm" data-testid={`dq-alert-${a.id}`}>
              <span className="chip bg-accentSoft text-accentText">{t(a.severity === 'critical' ? 'dq.alert_critical' : 'dq.alert_warning')}</span>{' '}
              {t(`dq.check_${a.check_key}`)} · {t('dq.alert_count')} {a.count} · {t('dq.alert_threshold')} {a.threshold}
              {a.muted ? ` · ${t('dq.alert_muted')}` : ''} · {a.notified ? t('dq.alert_notified') : t('dq.alert_not_notified')}
            </p>))}
      </div>
      <button className="btn" data-testid="dq-prune" disabled={prune.isPending} onClick={() => prune.mutate(undefined, { onSuccess: (r) => toast(t('dq.trend_pruned', { deleted: r.deleted, rolled_up: r.rolled_up })) })}>
        {t('dq.trend_prune')}</button>
    </section>
  );
}
