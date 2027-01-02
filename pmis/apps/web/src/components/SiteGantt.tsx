import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { components } from '@/api/schema';
import { buildGantt, CPM_DEFAULTS, type CpmSettings, pos, stageFloats, WHATIF_DEFAULTS, type WhatIfMove, type WhatIfSettings } from '@/lib/gantt';
import { buildGantt, CPM_DEFAULTS, type CpmSettings, pos, stageFloats, whatIf } from '@/lib/gantt';
import { useProposeMilestoneDate } from '@/api/sites';
import { buildGantt, CPM_DEFAULTS, type CpmSettings, linkModel, pos, rowDay, stageFloats, whatIf } from '@/lib/gantt';
import { useProposeMilestoneDate, useProposeStageLink, useSiteStageLinks } from '@/api/sites';
import { downloadGantt, ganttSvg, ZOOMS, zoomWidth, type GanttZoom } from '@/lib/ganttExport';
import { loadPref, savePref } from '@/lib/localPref';
import { SiteNetwork } from './SiteNetwork';
import { Select } from '@/components/ui/Select';
import {
  useApplyWhatIfScenario, useDecideWhatIfScenario, useSaveWhatIfScenario, useSimulateWhatIfScenario,
  useSaveWhatIfCompletion, useWhatIfCompare, useWhatIfCompareAb, useWhatIfCompletion, useWhatIfScenarios,
} from '@/api/whatIf';

type SiteDetail = components['schemas']['SiteDetail'];

/** Read-only timeline of the stages: baseline (hollow), planned (outline) and actual (filled) dates, the dependency between each stage and the one it waits for, and a line for today. No editing: a date changes only through the existing change and approval flow. */
export function SiteGantt({ site, today, cpm, whatif }: { site: SiteDetail; today?: string; cpm?: Partial<CpmSettings>; whatif?: Partial<WhatIfSettings> }) {
const BARS_KEY = 'pmis.site.gantt.bars';

/** Read-only timeline of the stages: baseline (hollow), planned (outline) and actual (filled) dates, the dependency between each stage and the one it waits for, and a line for today. A date moves only through a Change Control proposal that is approved. */
export function SiteGantt({ site, today, cpm }: { site: SiteDetail; today?: string; cpm?: Partial<CpmSettings> }) {
  const { t, i18n } = useTranslation();
  // per-viewer choice, remembered: bars with the duration of each stage (default) or the dates only
  const [bars, setBars] = useState<boolean>(() => loadPref<boolean>(BARS_KEY, true));
  const [view, setView] = useState<'timeline' | 'network'>('timeline'); // C-092: the layout choice of the card
  const cpmCfg = { ...CPM_DEFAULTS, ...cpm };
  const m = buildGantt(site.pipeline, today ?? new Date().toISOString().slice(0, 10));
  const wiCfg = { ...WHATIF_DEFAULTS, ...whatif };
  const [wiMoves, setWiMoves] = useState<WhatIfMove[]>([{ code: '', delta: 0 }]);
  const [scenarioA, setScenarioA] = useState<string | null>(null);
  const [scenarioB, setScenarioB] = useState<string | null>(null);
  const siteId = (site as { id?: string }).id;
  const completion = useWhatIfCompletion();
  const saveCompletion = useSaveWhatIfCompletion();
  const scenarios = useWhatIfScenarios(siteId);
  const saveScenario = useSaveWhatIfScenario(siteId);
  const decideScenario = useDecideWhatIfScenario(siteId);
  const simulateScenario = useSimulateWhatIfScenario(siteId);
  const applyScenario = useApplyWhatIfScenario(siteId);
  const [scenarioName, setScenarioName] = useState('');
  const [scenarioReason, setScenarioReason] = useState('');
  // Governance linkage for approval (G3): approval needs an approved
  // change_control request, and a strategic scenario (30+ day shift) also
  // an approved steering decision; both ids are entered here and sent with
  // the decide call, so approval is never blocked for a missing input.
  const [changeRequestId, setChangeRequestId] = useState('');
  const [steeringDecisionId, setSteeringDecisionId] = useState('');
  const uuidOk = (v: string) => v.trim() === ''
    || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.trim());
  const governanceOk = uuidOk(changeRequestId) && uuidOk(steeringDecisionId);
  const [compareId, setCompareId] = useState<string | null>(null);
  const compare = useWhatIfCompare(compareId);
  const abCompare = useWhatIfCompareAb(scenarioA, scenarioB);
  const [wiCode, setWiCode] = useState('');
  const [wiDays, setWiDays] = useState(0);
  const [zoom, setZoom] = useState<GanttZoom>('fit');
  const [mvCode, setMvCode] = useState('');
  const [mvDate, setMvDate] = useState('');
  const [mvReason, setMvReason] = useState('');
  const [sent, setSent] = useState('');
  const propose = useProposeMilestoneDate(site.id);
  // N-057 (3rd part): link stages. Pick the earlier stage, then a later one; an existing link is proposed for removal. Nothing changes until the Change Control record is approved.
  const linksQ = useSiteStageLinks(site.id);
  const linkPropose = useProposeStageLink(site.id);
  const [linkMode, setLinkMode] = useState(false);
  const [lkFrom, setLkFrom] = useState('');
  const [lkTo, setLkTo] = useState('');
  const [lkReason, setLkReason] = useState('');
  const [lkSent, setLkSent] = useState('');
  if (!m) return null;
  // No parallel calculation in the client (137): the ghost dates and every
  // delta come from the server compare card of a saved scenario.
  const ghost: Record<string, number> = {};
  for (const r of compare.data?.rows ?? []) {
    if (r.moved && r.scenario_finish) ghost[r.stage_code] = Date.parse(r.scenario_finish) / 86_400_000;
  }
  const ghostDays = Object.values(ghost);
  const sm = ghostDays.length
    ? { ...m, min: Math.min(m.min, ...ghostDays), max: Math.max(m.max, ...ghostDays) } : m;
  const formMoves = wiMoves.filter((x) => x.code && x.delta !== 0);
  const links = linkModel(m.rows, linksQ.data);
  const hasLink = (a: string, b: string) => links.some((l) => l.from === a && l.to === b);
  const orderOf = (code: string) => m.rows.findIndex((r) => r.code === code);
  const pickStage = (code: string) => {
    setLkSent('');
    if (!lkFrom || (lkFrom && lkTo)) { setLkFrom(code); setLkTo(''); return; }
    if (code === lkFrom) { setLkFrom(''); return; }
    if (orderOf(code) < orderOf(lkFrom)) { setLkFrom(code); setLkTo(''); return; }
    setLkTo(code);
  };
  const lkAction: 'add' | 'remove' = lkFrom && lkTo && hasLink(lkFrom, lkTo) ? 'remove' : 'add';
  const sendLink = () => linkPropose.mutate({ from_code: lkFrom, to_code: lkTo, action: lkAction, reason: lkReason.trim() }, { onSuccess: (r) => { setLkSent(r.change_id); setLkReason(''); setLkFrom(''); setLkTo(''); } });
  const wi = wiCode && wiDays !== 0 ? whatIf(m, wiCode, wiDays) : null;
  // the scale widens to hold the moved dates, so the real dates and the ghosts share one ruler
  const sm = wi ? { ...m, min: Math.min(m.min, ...Object.values(wi.moved)), max: Math.max(m.max, ...Object.values(wi.moved)) } : m;
  const movable = m.rows.filter((r) => r.actual === null && (r.actual ?? r.planned ?? r.baseline) !== null);
  const nm = (n: { name_en: string; name_ar?: string | null }) => (i18n.language === 'ar' && n.name_ar) || n.name_en;
  const dot = (d: number | null, cls: string, label: string, milestone = false) => d === null ? null : (
    <span key={label} title={label} data-shape={milestone ? 'diamond' : 'dot'} className={`absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 ${milestone ? 'rotate-45' : 'rounded-full'} ${cls}`} style={{ left: `${pos(sm, d)}%` }} />
  );
  // N-057 (2nd part): every open stage with a planned date can be proposed, not only stages with a milestone task
  const proposable = m.rows.filter((r) => r.actual === null && r.planned !== null);
  const dayIso = (d: number) => new Date(d * 86_400_000).toISOString().slice(0, 10);
  const drag = (e: React.PointerEvent<HTMLSpanElement>, code: string) => {
    const track = (e.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const f = Math.max(0, Math.min(1, (ev.clientX - track.left) / Math.max(track.width, 1)));
      setMvCode(code); setSent(''); setMvDate(dayIso(Math.round(sm.min + f * Math.max(sm.max - sm.min, 1))));
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const send = () => propose.mutate({ stage_code: mvCode, new_date: mvDate, reason: mvReason.trim() }, { onSuccess: (r) => { setSent(r.change_id); setMvReason(''); } });
  const conflicts = m.deps.filter((d) => d.conflict).length;
  const depOf = (code: string) => m.deps.find((d) => d.to === code);
  const crit = m.critical;
  const fl = stageFloats(m, cpmCfg, linksQ.data);
  const nearCount = fl ? Object.values(fl).filter((f) => f.state === 'near').length : 0;
  const lateCount = fl ? Object.values(fl).filter((f) => f.totalFloat < 0).length : 0;
  const isCrit = (code: string) => crit.codes.includes(code);
  const width = zoomWidth(sm, zoom);
  const iso = (d: number) => new Date(d * 86_400_000).toISOString().slice(0, 10);
  const driverRow = crit.driver ? m.rows.find((r) => r.code === crit.driver) : null;
  return (
    <details className="card my-3 p-3" data-testid="site-gantt">
      <summary className="cursor-pointer text-sm font-semibold">
        {t('gantt.title')}
        {conflicts > 0 && <span className="ms-2 rounded bg-late/10 px-1.5 py-0.5 text-xs font-normal text-late" data-testid="gantt-conflicts">{t('gantt.conflicts', { count: conflicts })}</span>}
      </summary>
      <div className="my-2 flex gap-2" role="group" aria-label={t('gantt.view')}>
        {(['timeline', 'network'] as const).map((v) => (
          <button key={v} type="button" className="btn" aria-pressed={view === v} data-testid={`gantt-view-${v}`} onClick={() => setView(v)}>{t(`gantt.view_${v}`)}</button>
        ))}
      </div>
      {view === 'network' && <SiteNetwork model={m} />}
      <p className="mb-2 mt-1 text-xs text-mute">{view === 'network' ? t('gantt.network_legend') : t('gantt.legend')}</p>
      {view === 'timeline' && (<>
      <label className="mb-2 inline-flex items-center gap-1.5 text-xs">
        <input type="checkbox" className="accent-[var(--accent)]" checked={bars} onChange={(e) => { setBars(e.target.checked); savePref(BARS_KEY, e.target.checked); }} data-testid="gantt-bars-toggle" />
        {t('gantt.bars')}
      </label>
      {crit.finish !== null && crit.codes.length > 0 && (
        <p className="mb-2 rounded border border-line bg-card2 px-2 py-1 text-xs" data-testid="gantt-critical-summary" title={t('gantt.critical_tip')}>
          <span className="font-semibold">{t('gantt.critical')}</span>{' '}
          {t('gantt.critical_finish', { date: iso(crit.finish), count: crit.codes.length })}
          {crit.varianceDays !== null && <> {t(crit.varianceDays > 0 ? 'gantt.critical_late' : 'gantt.critical_ontime', { days: Math.abs(crit.varianceDays) })}</>}
          {driverRow && <> {t('gantt.critical_driver', { name: nm(driverRow.node), days: crit.added[driverRow.code] })}</>}
        </p>
      )}

      {fl && cpmCfg.show_float && (
        <p className="mb-2 rounded border border-line bg-card2 px-2 py-1 text-xs" data-testid="gantt-cpm-summary" title={t('gantt.cpm_tip')}>
          <span className="font-semibold">{t('gantt.cpm')}</span>{' '}
          {t('gantt.cpm_summary', { critical: Object.values(fl).filter((f) => f.state === 'critical').length, near: nearCount, days: cpmCfg.near_days })}
          {lateCount > 0 && <span className="ms-1 text-late" data-testid="gantt-cpm-negative">{t('gantt.cpm_negative', { count: lateCount })}</span>}
        </p>
      )}

      {wiCfg.enabled && (
      <div className="mb-2 flex flex-wrap items-end gap-2 rounded border border-dashed border-line p-2 text-xs" data-testid="gantt-whatif" title={t('gantt.whatif_tip')}>
        <span className="font-semibold">{t('gantt.whatif')}</span>
        {wiMoves.map((mv, idx) => (
          <span key={idx} className="flex items-end gap-2">
            <label>{t('gantt.whatif_stage')}
              <Select className="input ms-1" data-testid={`gantt-whatif-stage-${idx}`} value={mv.code} onChange={(e) => setWiMoves(wiMoves.map((x, i) => i === idx ? { ...x, code: e.target.value } : x))}>
                <option value="" />
                {movable.map((r) => <option key={r.code} value={r.code}>{nm(r.node)}</option>)}
              </Select>
            </label>
            <label>{t('gantt.whatif_days')}
              <input type="number" className="input ms-1 w-20" data-testid={`gantt-whatif-days-${idx}`} min={-wiCfg.max_delta_days} max={wiCfg.max_delta_days} value={mv.delta} onChange={(e) => setWiMoves(wiMoves.map((x, i) => i === idx ? { ...x, delta: Math.max(-wiCfg.max_delta_days, Math.min(wiCfg.max_delta_days, Math.trunc(Number(e.target.value) || 0))) } : x))} />
            </label>
            {wiMoves.length > 1 && (
              <button type="button" className="btn btn-ghost" data-testid={`gantt-whatif-remove-${idx}`} onClick={() => setWiMoves(wiMoves.filter((_, i) => i !== idx))}>{t('gantt.whatif_remove_move')}</button>
            )}
          </span>
        ))}
        <button type="button" className="btn btn-ghost" data-testid="gantt-whatif-add" disabled={wiMoves.length >= wiCfg.max_moves} onClick={() => setWiMoves([...wiMoves, { code: '', delta: 0 }])}>{t('gantt.whatif_add_move')}</button>
        <button type="button" className="btn btn-ghost" data-testid="gantt-whatif-reset" onClick={() => { setWiMoves([{ code: '', delta: 0 }]); setScenarioA(null); setScenarioB(null); }}>{t('gantt.whatif_reset')}</button>
        <button type="button" className="btn btn-ghost" data-testid="gantt-whatif-save-a" disabled={!compareId} onClick={() => setScenarioA(compareId)}>{t('gantt.whatif_save_a')}</button>
        <button type="button" className="btn btn-ghost" data-testid="gantt-whatif-save-b" disabled={!compareId} onClick={() => setScenarioB(compareId)}>{t('gantt.whatif_save_b')}</button>
        {compare.data && (
          <span className="basis-full" data-testid="gantt-whatif-result" role="status">
            {t('gantt.whatif_result', { count: compare.data.insights?.summary.moved_stages
                ?? compare.data.rows.filter((r) => r.moved).length,
              shift: String(compare.data.scenario.finish_shift_days ?? 0),
              date: compare.data.scenario.scenario_finish ?? '' })}
            {compare.data.insights && compare.data.insights.summary.variance_days !== null && (
              <> {t(compare.data.insights.summary.variance_days > 0
                ? 'gantt.critical_late' : 'gantt.critical_ontime',
                { days: Math.abs(compare.data.insights.summary.variance_days) })}</>
            )}
            {compare.data.insights && compare.data.insights.summary.conflict_count > 0 && (
              <span className="ms-1 text-late" data-testid="gantt-whatif-conflicts">
                {t('gantt.whatif_conflicts', { count: compare.data.insights.summary.conflict_count })}
              </span>
            )}
            {wiCfg.show_float_impact
              && compare.data.insights?.adapters['pmo-wbs']?.cpm_float?.available && (
              <span className="ms-1" data-testid="gantt-whatif-float">
                {t('gantt.whatif_float_impact', {
                  critical: compare.data.insights.adapters['pmo-wbs'].cpm_float?.critical_stages?.length ?? 0,
                  near: compare.data.insights.adapters['pmo-wbs'].cpm_float?.near_stages?.length ?? 0 })}
              </span>
            )}
            <span className="ms-1 text-mute">{t('gantt.whatif_note')}</span>
          </span>
        )}
        {abCompare.data && (
          <span className="basis-full" data-testid="gantt-whatif-ab-compare" role="status">
            {t('gantt.whatif_ab_compare', { days: abCompare.data.delta.finish_shift_days ?? 0,
              conflicts: abCompare.data.delta.conflict_stages, moved: abCompare.data.delta.moved_stages })}
          </span>
        )}
      </div>
      )}

      <div className="mb-2 rounded border border-dashed border-line p-2 text-xs" data-testid="gantt-whatif-scenarios">
        <span className="font-semibold">{t('gantt.whatif_saved')}</span>
        {completion.data && !completion.data.enabled && (
          <>
            <span className="ms-2 text-mute">{t('gantt.whatif_off')}</span>
            <button type="button" className="btn btn-ghost ms-2" data-testid="gantt-whatif-enable"
              disabled={scenarioReason.trim().length < 3 || saveCompletion.isPending}
              onClick={() => completion.data && saveCompletion.mutate({
                ...completion.data, enabled: true, reason: scenarioReason.trim(),
              })}>
              ●
            </button>
          </>
        )}
        <div className="mt-1 flex flex-wrap items-end gap-2">
          <label>{t('gantt.whatif_name')}
            <input className="input ms-1" data-testid="gantt-whatif-name" value={scenarioName}
              onChange={(e) => setScenarioName(e.target.value)} />
          </label>
          <label>{t('gantt.whatif_reason')}
            <input className="input ms-1" data-testid="gantt-whatif-reason" value={scenarioReason}
              onChange={(e) => setScenarioReason(e.target.value)} />
          </label>
          <button type="button" className="btn" data-testid="gantt-whatif-save"
            disabled={!formMoves.length || !scenarioName.trim() || scenarioReason.trim().length < 3 || saveScenario.isPending}
            onClick={() => saveScenario.mutate({
              name: scenarioName.trim(),
              moves: formMoves.map((mv) => ({ stage_code: mv.code, delta_days: mv.delta })),
              reason: scenarioReason.trim(),
            })}>
            {t('gantt.whatif_save')}
          </button>
          <label>{t('gantt.whatif_change_request')}
            <input className="input ms-1 w-64" data-testid="gantt-whatif-change-request"
              value={changeRequestId} placeholder="change_request_id"
              aria-invalid={!uuidOk(changeRequestId)}
              onChange={(e) => setChangeRequestId(e.target.value)} />
          </label>
          <label>{t('gantt.whatif_steering_decision')}
            <input className="input ms-1 w-64" data-testid="gantt-whatif-steering-decision"
              value={steeringDecisionId} placeholder="steering_decision_id"
              aria-invalid={!uuidOk(steeringDecisionId)}
              onChange={(e) => setSteeringDecisionId(e.target.value)} />
          </label>
          <span className="basis-full text-mute">{t('gantt.whatif_governance_hint')}</span>
        </div>
        {(scenarios.data?.items ?? []).length > 0 && (
          <ul className="mt-2 space-y-1">
            {(scenarios.data?.items ?? []).map((sc) => (
              <li key={sc.id} className="flex flex-wrap items-center gap-2" data-testid={`gantt-scenario-${sc.id}`}>
                <span className="font-medium">{sc.name}</span>
                <span className="text-mute">{t('gantt.whatif_status')}: {sc.status}</span>
                <span className="text-mute">{t('gantt.whatif_shift')}: {sc.finish_shift_days ?? '—'}</span>
                {(sc.change_request_id || sc.steering_decision_id) && (
                  <span className="text-mute" data-testid={`gantt-whatif-linked-${sc.id}`}>
                    {t('gantt.whatif_linked', {
                      change: sc.change_request_id ?? '—',
                      steering: sc.steering_decision_id ?? '—' })}
                  </span>
                )}
                <button type="button" className="btn btn-ghost" onClick={() => setCompareId(sc.id)}>{t('gantt.whatif_compare')}</button>
                {(sc.status === 'draft' || sc.status === 'simulated') && (
                  <>
                    <button type="button" className="btn btn-ghost" data-testid={`gantt-whatif-simulate-${sc.id}`}
                      disabled={scenarioReason.trim().length < 3 || simulateScenario.isPending}
                      onClick={() => simulateScenario.mutate(
                        { id: sc.id, reason: scenarioReason.trim() },
                        { onSuccess: () => setCompareId(sc.id) })}>
                      {t('gantt.whatif_simulate')}
                    </button>
                    <button type="button" className="btn btn-ghost" data-testid={`gantt-whatif-approve-${sc.id}`}
                      disabled={scenarioReason.trim().length < 3 || !governanceOk}
                      onClick={() => decideScenario.mutate({ id: sc.id, decision: 'approved',
                        reason: scenarioReason.trim(),
                        ...(changeRequestId.trim() ? { change_request_id: changeRequestId.trim() } : {}),
                        ...(steeringDecisionId.trim() ? { steering_decision_id: steeringDecisionId.trim() } : {}) })}>
                      {t('gantt.whatif_approve')}
                    </button>
                    <button type="button" className="btn btn-ghost" disabled={scenarioReason.trim().length < 3}
                      onClick={() => decideScenario.mutate({ id: sc.id, decision: 'rejected', reason: scenarioReason.trim() })}>
                      {t('gantt.whatif_reject')}
                    </button>
                  </>
                )}
                {sc.status === 'approved' && (
                  <button type="button" className="btn" disabled={scenarioReason.trim().length < 3}
                    onClick={() => applyScenario.mutate({ id: sc.id, reason: scenarioReason.trim() })}>
                    {t('gantt.whatif_apply')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {compare.data && (
          <div className="mt-2" data-testid="gantt-whatif-compare" role="status">
            {compare.data.rows.filter((r) => r.moved).map((r) => (
              <p key={r.stage_code}>
                {r.stage_code}: {r.current_finish ?? '—'} → {r.scenario_finish ?? '—'}
                {' '}({r.delta_days > 0 ? `+${r.delta_days}` : r.delta_days})
                {r.stale ? ' ⚠' : ''}
              </p>
            ))}
          </div>
        )}
        {compare.data?.insights && (
          <div className="mt-2" data-testid="gantt-whatif-insights">
            <p className="font-semibold">{t('gantt.whatif_adapters')}</p>
            <ul className="space-y-1">
              {Object.values(compare.data.insights.adapters).map((adapter) => (
                <li key={adapter.engine} data-testid={`gantt-whatif-adapter-${adapter.engine}`}
                  data-available={adapter.available ? 'true' : 'false'}>
                  <span className="font-medium">{adapter.engine}</span>{' '}
                  {adapter.available ? (
                    <span>
                      {t('gantt.whatif_adapter_available')}
                      {adapter.candidates !== undefined && <> · {t('gantt.whatif_metric_candidates', { count: adapter.candidates, conflicts: adapter.bookingConflicts ?? 0 })}</>}
                      {adapter.cpi !== undefined && <> · CPI {adapter.cpi ?? '—'} · SPI {adapter.spi ?? '—'}</>}
                      {adapter.slope_per_week !== undefined && <> · {t('gantt.whatif_metric_slope', { slope: adapter.slope_per_week ?? '—', warning: adapter.warning ?? '' })}</>}
                      {adapter.conflicts !== undefined && <> · {t('gantt.whatif_metric_vehicle', { count: adapter.reservations ?? 0, conflicts: adapter.conflicts })}</>}
                      {adapter.projects_affected !== undefined && <> · {t('gantt.whatif_metric_portfolio', { count: adapter.projects_affected, days: adapter.max_finish_shift_days ?? 0, risks: adapter.total_risks ?? 0 })}</>}
                      {adapter.cpm_float?.available && <> · {t('gantt.whatif_float_impact', { critical: adapter.cpm_float.critical_stages?.length ?? 0, near: adapter.cpm_float.near_stages?.length ?? 0 })}</>}
                    </span>
                  ) : (
                    <span className="text-mute">{t('gantt.whatif_adapter_unavailable')}
                      {adapter.reason ? <> — {adapter.reason}</> : null}</span>
                  )}
                </li>
              ))}
            </ul>
            <p className="mt-2 font-semibold">{t('gantt.whatif_ai_drafts')}</p>
            <ul className="space-y-1">
              {compare.data.insights.ai_suggestions.map((point) => (
                <li key={point.kind} data-testid={`gantt-whatif-ai-${point.kind}`}
                  data-available={point.available ? 'true' : 'false'}>
                  <span className="font-medium">{t(`gantt.whatif_ai_kind_${point.kind}`, { defaultValue: point.kind })}</span>{' '}
                  {point.available && point.draft
                    ? <span>{point.draft}</span>
                    : <span className="text-mute">{point.reason ?? t('gantt.whatif_adapter_unavailable')}</span>}
                  <span className="ms-1 text-mute">
                    {t('gantt.whatif_ai_proposal_only', { count: point.citations.length })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
      {proposable.length > 0 && (
        <div className="mb-2 flex flex-wrap items-end gap-2 rounded border border-dashed border-line p-2 text-xs" data-testid="gantt-move" title={t('gantt.move_tip')}>
          <span className="font-semibold">{t('gantt.move')}</span>
          <label>{t('gantt.move_stage')}
            <select className="input ms-1" data-testid="gantt-move-stage" value={mvCode} onChange={(e) => { setMvCode(e.target.value); setSent(''); setMvDate(dayIso(m.rows.find((r) => r.code === e.target.value)?.planned ?? 0)); }}>
              <option value="" />
              {proposable.map((r) => <option key={r.code} value={r.code}>{nm(r.node)}</option>)}
            </select>
          </label>
          <label>{t('gantt.move_date')}
            <input type="date" className="input ms-1" data-testid="gantt-move-date" value={mvDate} onChange={(e) => { setMvDate(e.target.value); setSent(''); }} />
          </label>
          <label>{t('gantt.move_reason')}
            <input className="input ms-1 w-56" data-testid="gantt-move-reason" maxLength={2000} value={mvReason} onChange={(e) => setMvReason(e.target.value)} />
          </label>
          <button type="button" className="btn btn-primary" data-testid="gantt-move-send" disabled={!mvCode || !mvDate || !mvReason.trim() || propose.isPending} onClick={send}>{t('gantt.move_send')}</button>
          {sent && <span className="basis-full" role="status" data-testid="gantt-move-sent">{t('gantt.move_sent', { id: sent })}</span>}
          {propose.isError && <span className="basis-full text-late" role="alert" data-testid="gantt-move-error">{t('gantt.move_error')} {propose.error.message}</span>}
        </div>
      )}
      <div className="mb-2 flex flex-wrap items-end gap-2 rounded border border-dashed border-line p-2 text-xs" data-testid="gantt-links" title={t('gantt.link_tip')}>
        <span className="font-semibold">{t('gantt.link')}</span>
        <button type="button" className="btn" aria-pressed={linkMode} data-testid="gantt-link-mode" onClick={() => { setLinkMode(!linkMode); setLkFrom(''); setLkTo(''); setLkSent(''); }}>{t(linkMode ? 'gantt.link_done' : 'gantt.link_start')}</button>
        {linkMode && <span className="basis-full text-mute" data-testid="gantt-link-help">{t(!lkFrom ? 'gantt.link_pick_from' : !lkTo ? 'gantt.link_pick_to' : 'gantt.link_ready')}</span>}
        {linkMode && lkFrom && lkTo && (
          <>
            <span data-testid="gantt-link-pair" className="font-semibold">{nm(m.rows[orderOf(lkFrom)]!.node)} → {nm(m.rows[orderOf(lkTo)]!.node)} ({t(lkAction === 'add' ? 'gantt.link_add' : 'gantt.link_remove')})</span>
            <label>{t('gantt.move_reason')}
              <input className="input ms-1 w-56" data-testid="gantt-link-reason" maxLength={2000} value={lkReason} onChange={(e) => setLkReason(e.target.value)} />
            </label>
            <button type="button" className="btn btn-primary" data-testid="gantt-link-send" disabled={!lkReason.trim() || linkPropose.isPending} onClick={sendLink}>{t('gantt.link_send')}</button>
          </>
        )}
        {lkSent && <span className="basis-full" role="status" data-testid="gantt-link-sent">{t('gantt.link_sent', { id: lkSent })}</span>}
        {linkPropose.isError && <span className="basis-full text-late" role="alert" data-testid="gantt-link-error">{t('gantt.move_error')} {linkPropose.error.message}</span>}
        {links.length > 0 && (
          <ul className="basis-full space-y-0.5" data-testid="gantt-link-list">
            {links.map((l) => (
              <li key={`${l.from}>${l.to}`} data-testid={`gantt-link-${l.from}-${l.to}`} data-conflict={l.conflict ? 'true' : 'false'} className={l.conflict ? 'text-late' : ''}>
                {nm(m.rows.find((r) => r.code === l.from)!.node)} → {nm(m.rows.find((r) => r.code === l.to)!.node)}{l.conflict ? ` (${t('gantt.dep_conflict')})` : ''}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-2 text-xs" data-testid="gantt-tools">
        <label>{t('gantt.zoom')}
          <select className="input ms-1" data-testid="gantt-zoom" value={zoom} onChange={(e) => setZoom(e.target.value as GanttZoom)}>
            {ZOOMS.map((z) => <option key={z} value={z}>{t(`gantt.zoom_${z}`)}</option>)}
          </select>
        </label>
        <button type="button" className="btn btn-ghost" data-testid="gantt-export" title={t('gantt.export_tip')}
          onClick={() => downloadGantt(ganttSvg(m, (c) => { const r = m.rows.find((x) => x.code === c); return r ? nm(r.node) : c; }, { baseline: t('gantt.baseline'), planned: t('gantt.planned'), actual: t('gantt.actual'), today: t('gantt.today') }), `timeline-${site.site_code ?? 'site'}`)}>{t('gantt.export')}</button>
      </div>
      <div className="overflow-x-auto"><div className="relative" style={width ? { width: width + 168 } : undefined} data-testid="gantt-canvas" data-zoom={zoom}>
        <ul className="space-y-1">
          {m.rows.map((r, ri) => {
            const prev = ri > 0 ? m.rows[ri - 1] : undefined;
            const dep = depOf(r.code);
            const lo = dep ? Math.min(pos(sm, dep.fromDay), pos(sm, dep.toDay)) : 0;
            const hi = dep ? Math.max(pos(sm, dep.fromDay), pos(sm, dep.toDay)) : 0;
            return (
              <li key={r.code} data-ctx data-ctx-value={nm(r.node)} className="flex items-center gap-2 text-sm" data-testid={`gantt-row-${r.code}`} data-critical={isCrit(r.code) ? 'true' : 'false'}>
                {linkMode && r.node.kind !== 'gate'
                  ? <button type="button" className={`btn w-40 shrink-0 justify-start truncate px-1 py-0.5 text-start text-sm ${r.code === lkFrom ? 'btn-primary' : r.code === lkTo ? 'btn-accent' : ''}`} aria-pressed={r.code === lkFrom || r.code === lkTo} data-testid={`gantt-link-pick-${r.code}`} title={t('gantt.link_pick_row', { stage: nm(r.node) })} onClick={() => pickStage(r.code)}>{nm(r.node)}</button>
                  : <span className={`w-40 shrink-0 truncate ${isCrit(r.code) ? 'border-s-2 border-late ps-1 font-semibold' : ''}`} title={isCrit(r.code) ? t('gantt.critical_row') : undefined}>{nm(r.node)}</span>}
                <span className={`w-40 shrink-0 truncate ${isCrit(r.code) ? 'border-s-2 border-late ps-1 font-semibold' : ''}`} title={isCrit(r.code) ? t('gantt.critical_row') : undefined}>{nm(r.node)}</span>
                {fl && cpmCfg.show_float && fl[r.code] && (
                  <span className={`w-16 shrink-0 text-end text-xs ${fl[r.code]!.state === 'critical' ? 'font-semibold text-late' : fl[r.code]!.state === 'near' ? 'text-waitInk' : 'text-mute'}`} data-testid={`gantt-float-${r.code}`} data-float-state={fl[r.code]!.state} data-total-float={fl[r.code]!.totalFloat} data-free-float={fl[r.code]!.freeFloat} title={t('gantt.cpm_float_tip')}>{t('gantt.cpm_float', { days: fl[r.code]!.totalFloat })}</span>
                )}
                <span className="relative h-5 flex-1 rounded bg-card2" dir="ltr">
                  {dep && (
                    <span
                      data-testid={`gantt-dep-${r.code}`}
                      data-conflict={dep.conflict ? 'true' : 'false'}
                      title={dep.conflict ? t('gantt.dep_conflict') : t('gantt.dep_ok')}
                      className={`absolute top-1/2 h-0.5 -translate-y-1/2 ${dep.conflict ? 'bg-late' : 'bg-accent/40'}`}
                      style={{ left: `${lo}%`, width: `${hi - lo}%` }}
                    />
                  )}
                  {dot(r.baseline, 'border-2 border-mute bg-card', t('gantt.baseline'))}
                  {dot(r.planned, 'border-2 border-accent bg-card', t('gantt.planned'))}
                  {dot(r.actual, 'bg-accent', t('gantt.actual'))}
                  {ghost[r.code] !== undefined && (
                    <span data-testid={`gantt-ghost-${r.code}`} title={t('gantt.whatif_ghost')} className="absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed border-late bg-card" style={{ left: `${pos(sm, ghost[r.code]!)}%` }} />
                  {bars && r.bar && r.bar.days > 0 && (
                    <span data-testid={`gantt-bar-${r.code}`} title={t('gantt.bar_days', { count: r.bar.days })} className="absolute top-1/2 h-2.5 -translate-y-1/2 rounded bg-accent/25"
                      style={{ left: `${pos(sm, r.bar.from)}%`, width: `${pos(sm, r.bar.to) - pos(sm, r.bar.from)}%` }} />
                  )}
                  {bars && r.bar && r.bar.days > 0 && r.actual === null && prev && prev.actual === null && prev.planned !== null && (
                    <span role="button" tabIndex={-1} data-testid={`gantt-resize-left-${r.code}`} title={t('gantt.resize_prev', { stage: nm(prev.node) })} onPointerDown={(e) => drag(e, prev.code)}
                      className="absolute top-1/2 z-20 h-3.5 w-1.5 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-sm bg-accent" style={{ left: `${pos(sm, r.bar.from)}%`, touchAction: 'none' }} />
                  {bars && r.bar && r.bar.days > 0 && r.actual === null && r.planned !== null && (
                    <span role="button" tabIndex={-1} data-testid={`gantt-resize-right-${r.code}`} title={t('gantt.resize_stage')} onPointerDown={(e) => drag(e, r.code)}
                      className="absolute top-1/2 z-20 h-3.5 w-1.5 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rounded-sm bg-accent" style={{ left: `${pos(sm, r.bar.to)}%`, touchAction: 'none' }} />
                    <span aria-hidden className="absolute top-1/2 z-10 -translate-y-1/2 ps-1 text-[10px] text-mute" style={{ left: `${pos(sm, r.bar.to)}%` }}>{t('gantt.bar_days_short', { count: r.bar.days })}</span>
                  {dot(r.baseline, 'border-2 border-mute bg-card', t('gantt.baseline'), r.node.kind === 'milestone')}
                  {r.actual === null && r.planned !== null
                    ? <span key="drag" role="button" tabIndex={-1} data-testid={`gantt-drag-${r.code}`} title={t('gantt.move_drag')} onPointerDown={(e) => drag(e, r.code)} className="absolute top-1/2 z-20 h-3 w-3 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize rotate-45 border-2 border-accent bg-card" style={{ left: `${pos(sm, r.planned)}%`, touchAction: 'none' }} />
                    : dot(r.planned, 'border-2 border-accent bg-card', t('gantt.planned'), r.node.kind === 'milestone')}
                  {dot(r.actual, 'bg-accent', t('gantt.actual'), r.node.kind === 'milestone')}
                  {wi?.moved[r.code] !== undefined && (
                    <span data-testid={`gantt-ghost-${r.code}`} title={t('gantt.whatif_ghost')} className="absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-dashed border-late bg-card" style={{ left: `${pos(sm, wi.moved[r.code]!)}%` }} />
                  )}
                </span>
              </li>
            );
          })}
        </ul>
        {m.today !== null && (
          <div className="pointer-events-none absolute inset-y-0 end-0 start-[10.5rem]" aria-hidden="true">
            <span data-testid="gantt-today" title={t('gantt.today')} className="absolute inset-y-0 w-px bg-late" style={{ left: `${pos(sm, m.today)}%` }}>
              <span className="absolute -top-4 -translate-x-1/2 rounded bg-late px-1 text-xs leading-4 text-white">{t('gantt.today')}</span>
            </span>
          </div>
        )}
      </div></div>
      </>)}
    </details>
  );
}
