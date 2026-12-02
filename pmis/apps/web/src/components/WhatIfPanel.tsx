import { FlaskConical, Plus, Save, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRegions, useSites, useStageCodes } from '@/api/sites';
import { useUiFeatures } from '@/api/uiFeatures';
import {
  fetchWhatIfScenario, useHideWhatIfScenario, usePlanFreezes, useSaveWhatIfScenario, useWhatIfRun, useWhatIfScenarios,
  type WhatIfAdjustment, type WhatIfResult,
} from '@/api/x';
import { errText } from './FormDialog';
import { EmptyState, ErrorState, LoadingSkeleton } from './States';

const days = (n: number | null | undefined) => (n === null || n === undefined ? '-' : n > 0 ? `+${n}` : String(n));
type Kind = WhatIfAdjustment['kind'];

/**
 * What-if schedule simulation (N-134): a sandbox copy of the plan. The planner adds adjustments (a supply delay, a shift of a milestone, extra crews), runs the
 * simulation and reads the effect on the end date of each site and of the portfolio. Nothing here writes to the plan; a saved scenario keeps only its adjustments.
 * Hidden while the switch (Settings > Screens > Interface) is off.
 */
export function WhatIfPanel({ region }: { region: string }) {
  const enabled = useUiFeatures().what_if?.enabled === true;
  if (!enabled) return null;
  return <WhatIfBody region={region} />;
}

function WhatIfBody({ region }: { region: string }) {
  const { t, i18n } = useTranslation();
  const freezes = usePlanFreezes();
  const regions = useRegions();
  const stages = useStageCodes();
  const scenarios = useWhatIfScenarios(true);
  const run = useWhatIfRun();
  const save = useSaveWhatIfScenario();
  const hide = useHideWhatIfScenario();
  const [freeze, setFreeze] = useState('');
  const [list, setList] = useState<WhatIfAdjustment[]>([]);
  const [kind, setKind] = useState<Kind>('supply_delay');
  const [amount, setAmount] = useState('14');
  const [scopeRegion, setScopeRegion] = useState('');
  const [siteQ, setSiteQ] = useState('');
  const [siteId, setSiteId] = useState('');
  const [milestone, setMilestone] = useState('');
  const [name, setName] = useState('');
  const [editing, setEditing] = useState<{ id: string; version: number } | null>(null);
  const [result, setResult] = useState<WhatIfResult | null>(null);
  const [formErr, setFormErr] = useState('');
  const sites = useSites({ q: siteQ, region_id: '', scenario: '', overall_status: '', stage_code: '' }, kind === 'shift' && siteQ.trim().length >= 2);
  const siteItems = (sites.data?.pages ?? []).flatMap((p) => p.items).slice(0, 20);
  const regionName = (rid: number | undefined) => { const r = (regions.data ?? []).find((x) => Number(x.id) === rid); return (r && ((i18n.language === 'ar' && r.name_ar) || r.name_en)) || String(rid ?? '-'); };
  const describe = (a: WhatIfAdjustment) => {
    const scope = a.site_id ? t('whatif.scope_site') : a.region_id ? regionName(a.region_id) : t('whatif.scope_all');
    if (a.kind === 'supply_delay') return t('whatif.adj_supply', { days: a.days ?? 0, scope });
    if (a.kind === 'shift') return t('whatif.adj_shift', { days: days(a.days), code: a.milestone_code ?? '' });
    return t('whatif.adj_crew', { pct: a.crews_pct ?? 0, scope });
  };
  const body = () => ({ freeze_id: freeze || null, region_id: region ? Number(region) : null, adjustments: list });

  const add = () => {
    const n = Number(amount);
    if (!Number.isInteger(n)) { setFormErr(t('whatif.err_number')); return; }
    let a: WhatIfAdjustment;
    if (kind === 'supply_delay') {
      if (n < 1 || n > 365) { setFormErr(t('whatif.err_days')); return; }
      a = { kind, days: n, ...(scopeRegion ? { region_id: Number(scopeRegion) } : {}), ...(milestone ? { from_milestone: milestone } : {}) };
    } else if (kind === 'shift') {
      if (n === 0 || n < -365 || n > 365) { setFormErr(t('whatif.err_shift')); return; }
      if (!siteId || !milestone) { setFormErr(t('whatif.err_shift_target')); return; }
      a = { kind, days: n, site_id: siteId, milestone_code: milestone };
    } else {
      if (n < 1 || n > 100) { setFormErr(t('whatif.err_pct')); return; }
      a = { kind, crews_pct: n, ...(scopeRegion ? { region_id: Number(scopeRegion) } : {}) };
    }
    if (list.length >= 20) { setFormErr(t('whatif.err_max')); return; }
    setFormErr(''); setList([...list, a]); setResult(null);
  };
  const simulate = () => run.mutate(body(), { onSuccess: setResult });
  const load = async (id: string) => {
    const s = await fetchWhatIfScenario(id);
    setList(s.adjustment_list); setFreeze(s.freeze_id ?? ''); setName(s.name); setEditing({ id: s.id, version: s.version }); setResult(null);
    run.mutate({ freeze_id: s.freeze_id ?? null, region_id: region ? Number(region) : null, adjustments: s.adjustment_list }, { onSuccess: setResult });
  };
  const reset = () => { setList([]); setResult(null); setName(''); setEditing(null); setFormErr(''); };
  const saveIt = () => save.mutate(
    { ...(editing ? { id: editing.id } : {}), body: { name: name.trim(), freeze_id: freeze || null, region_id: region ? Number(region) : null, adjustments: list, ...(editing ? { version: editing.version } : {}) } },
    { onSuccess: (r) => setEditing({ id: r.id, version: r.version }) },
  );
  const tot = result?.totals;
  const tone = (n: number | null | undefined) => (n === null || n === undefined || n === 0 ? '' : n > 0 ? 'text-lateInk' : 'text-doneInk');

  return (
    <section className="card space-y-4 p-3 sm:p-4" data-testid="what-if" aria-label={t('whatif.title')}>
      <header className="flex items-start gap-2">
        <FlaskConical size={18} className="mt-1 shrink-0" aria-hidden />
        <div>
          <h2 className="font-semibold">{t('whatif.title')}</h2>
          <p className="text-xs text-mute">{t('whatif.subtitle')}</p>
        </div>
      </header>

      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-sm">{t('whatif.start_from')}
          <select className="input mt-1 w-full" data-testid="whatif-freeze" value={freeze} onChange={(e) => { setFreeze(e.target.value); setResult(null); }}>
            <option value="">{t('whatif.baseline_now')}</option>
            {(freezes.data?.items ?? []).map((f) => <option key={f.id} value={f.id}>{f.label} ({f.frozen_at.slice(0, 10)})</option>)}
          </select>
        </label>
        <p className="self-end text-xs text-mute">{region ? t('whatif.in_region', { region: regionName(Number(region)) }) : t('whatif.all_regions')}</p>
      </div>

      <fieldset className="space-y-2 rounded-lg border border-line p-2 sm:p-3">
        <legend className="px-1 text-sm font-semibold">{t('whatif.add')}</legend>
        <div role="radiogroup" aria-label={t('whatif.kind')} className="flex flex-wrap gap-2">
          {(['supply_delay', 'shift', 'extra_crew'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} data-testid={`whatif-kind-${k}`} className={`btn ${kind === k ? 'btn-primary' : 'btn-ghost'}`} onClick={() => { setKind(k); setAmount(k === 'extra_crew' ? '20' : k === 'shift' ? '7' : '14'); setFormErr(''); }}>{t(`whatif.kind_${k}`)}</button>
          ))}
        </div>
        <p className="text-xs text-mute">{t(`whatif.kind_${kind}_hint`)}</p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm">{kind === 'extra_crew' ? t('whatif.pct') : t('whatif.days')}
            <input className="input mt-1 w-full" inputMode="numeric" data-testid="whatif-amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          {kind !== 'shift' && (
            <label className="text-sm">{t('whatif.scope_region')}
              <select className="input mt-1 w-full" data-testid="whatif-scope-region" value={scopeRegion} onChange={(e) => setScopeRegion(e.target.value)}>
                <option value="">{t('whatif.scope_all')}</option>
                {(regions.data ?? []).map((r) => <option key={r.id} value={String(r.id)}>{(i18n.language === 'ar' && r.name_ar) || r.name_en}</option>)}
              </select>
            </label>
          )}
          {kind !== 'extra_crew' && (
            <label className="text-sm">{kind === 'shift' ? t('whatif.milestone') : t('whatif.from_stage')}
              <select className="input mt-1 w-full" data-testid="whatif-milestone" value={milestone} onChange={(e) => setMilestone(e.target.value)}>
                <option value="">{kind === 'shift' ? t('whatif.pick') : t('whatif.from_start')}</option>
                {(stages.data ?? []).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
          )}
          {kind === 'shift' && (
            <label className="text-sm">{t('whatif.site')}
              <input className="input mt-1 w-full" data-testid="whatif-site-q" value={siteQ} placeholder={t('whatif.site_search')} onChange={(e) => { setSiteQ(e.target.value); setSiteId(''); }} />
              {siteItems.length > 0 && siteId === '' && (
                <select className="input mt-1 w-full" data-testid="whatif-site" size={Math.min(5, siteItems.length + 1)} value={siteId} onChange={(e) => { setSiteId(e.target.value); const s = siteItems.find((x) => x.id === e.target.value); if (s) setSiteQ(s.site_code); }}>
                  <option value="">{t('whatif.pick')}</option>
                  {siteItems.map((s) => <option key={s.id} value={s.id}>{s.site_code}</option>)}
                </select>
              )}
            </label>
          )}
        </div>
        {formErr && <p role="alert" className="text-sm text-lateInk" data-testid="whatif-form-error">{formErr}</p>}
        <button type="button" className="btn btn-ghost" data-testid="whatif-add" onClick={add}><Plus size={14} />{t('whatif.add_button')}</button>
      </fieldset>

      {list.length > 0 && (
        <ul className="flex flex-wrap gap-2" data-testid="whatif-list" aria-label={t('whatif.adjustments')}>
          {list.map((a, i) => (
            <li key={`${i}-${a.kind}`} className="flex items-center gap-1 rounded-full border border-line px-3 py-1 text-sm" data-testid={`whatif-adj-${i}`}>
              <span>{i + 1}. {describe(a)}</span>
              <button type="button" className="btn btn-ghost !p-1" aria-label={t('whatif.remove')} onClick={() => { setList(list.filter((_, j) => j !== i)); setResult(null); }}><X size={12} /></button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-primary" data-testid="whatif-run" disabled={run.isPending || list.length === 0} onClick={simulate}><FlaskConical size={14} />{t('whatif.run')}</button>
        {list.length > 0 && <button type="button" className="btn btn-ghost" data-testid="whatif-reset" onClick={reset}>{t('whatif.clear')}</button>}
      </div>
      {run.isError && <p role="alert" className="text-sm text-lateInk" data-testid="whatif-error">{errText(run.error, t)}</p>}
      {run.isPending && <LoadingSkeleton rows={3} testid="whatif-loading" />}

      {result && tot && (
        <div className="space-y-3" data-testid="whatif-result">
          <p className="text-xs text-mute" data-testid="whatif-source">{result.source.kind === 'freeze' ? t('whatif.source_freeze', { label: result.source.label ?? '' }) : t('whatif.source_baseline')}</p>
          {tot.sites === 0 ? <EmptyState title={t('whatif.no_sites')} /> : (
            <>
              <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
                <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('whatif.cur_end')}</dt><dd className="font-semibold" data-testid="whatif-cur-end">{tot.cur_end ?? '-'}</dd></div>
                <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('whatif.sim_end')}</dt><dd className="font-semibold" data-testid="whatif-sim-end">{tot.sim_end ?? '-'}</dd></div>
                <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('whatif.delta')}</dt><dd className={`text-lg font-bold ${tone(tot.delta_days)}`} data-testid="whatif-delta">{days(tot.delta_days)} {t('whatif.days_unit')}</dd></div>
                <div className="rounded-lg border border-line p-2"><dt className="text-xs text-mute">{t('whatif.affected')}</dt><dd className="font-semibold" data-testid="whatif-affected">{tot.affected} / {tot.sites}</dd></div>
              </dl>
              <p className="text-xs text-mute">{t('whatif.vs_base', { days: days(tot.vs_base_days) })} {t('whatif.unit')}</p>
              {result.regions.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm" data-testid="whatif-regions">
                    <thead><tr className="text-mute"><th className="text-start">{t('whatif.region')}</th><th>{t('whatif.affected')}</th><th>{t('whatif.cur_end')}</th><th>{t('whatif.sim_end')}</th><th>{t('whatif.delta')}</th></tr></thead>
                    <tbody>{result.regions.map((x) => (
                      <tr key={x.region_id}><td>{regionName(x.region_id)}</td><td className="text-center">{x.affected}/{x.sites}</td><td className="text-center">{x.cur_end}</td><td className="text-center">{x.sim_end}</td><td className={`text-center ${tone(x.delta_days)}`}>{days(x.delta_days)}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
              {result.sites.length > 0 && (
                <div>
                  <h3 className="text-sm font-semibold">{t('whatif.top_sites')}</h3>
                  <ul className="divide-y divide-line text-sm" data-testid="whatif-sites">{result.sites.map((s) => (
                    <li key={s.site_id} className="flex flex-wrap items-center justify-between gap-x-3 py-1.5">
                      <span className="font-medium">{s.site_code}</span>
                      <span className="text-mute">{s.cur_end} → {s.sim_end}</span>
                      <span className={`font-semibold ${tone(s.delta)}`}>{days(s.delta)}</span>
                    </li>
                  ))}</ul>
                </div>
              )}
            </>
          )}
        </div>
      )}

      <div className="space-y-2 border-t border-line pt-3" data-testid="whatif-scenarios">
        <h3 className="text-sm font-semibold">{t('whatif.saved')}</h3>
        {scenarios.isLoading && <LoadingSkeleton rows={2} testid="whatif-scenarios-loading" />}
        {scenarios.isError && <ErrorState onRetry={() => void scenarios.refetch()} />}
        {scenarios.data && scenarios.data.can_write && (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">{t('whatif.name')}
              <input className="input ms-1" data-testid="whatif-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
            </label>
            <button type="button" className="btn btn-ghost" data-testid="whatif-save" disabled={save.isPending || name.trim().length === 0 || list.length === 0} onClick={saveIt}><Save size={14} />{editing ? t('whatif.save_changes') : t('whatif.save')}</button>
          </div>
        )}
        {save.isError && <p role="alert" className="text-sm text-lateInk" data-testid="whatif-save-error">{errText(save.error, t)}</p>}
        {scenarios.data && scenarios.data.items.length === 0 && <EmptyState title={t('whatif.none_saved')} />}
        <ul className="space-y-1" data-testid="whatif-scenario-list">
          {(scenarios.data?.items ?? []).map((x) => (
            <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line p-2 text-sm" data-testid={`whatif-scenario-${x.id}`}>
              <span><b>{x.name}</b> · {t('whatif.n_adjustments', { count: x.adjustments })}{x.summary ? ` · ${days(x.summary.delta_days)} ${t('whatif.days_unit')}` : ''}</span>
              <span className="flex gap-1">
                <button type="button" className="btn btn-ghost" data-testid={`whatif-open-${x.id}`} onClick={() => void load(x.id)}>{t('whatif.open')}</button>
                {scenarios.data?.can_write && <button type="button" className="btn btn-ghost" aria-label={t('whatif.hide')} data-testid={`whatif-hide-${x.id}`} disabled={hide.isPending} onClick={() => hide.mutate(x.id, { onSuccess: () => { if (editing?.id === x.id) reset(); } })}><Trash2 size={14} /></button>}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
