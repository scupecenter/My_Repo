import { classifyProposal } from '../ai/ai-hitl-policy';
import { evaluatePlan, type ReallocationCandidate } from '../pmo-allocation/reallocation';
import { evmAnalysis, type EvmInput } from '../pmo-baseline/pmo-evm.rules';
import { forecastExposure, type ExposurePoint } from '../pmo-predictive/pmo-predictive.rules';
import { scheduleGraph } from '../engines/graph';
import { analyseWbs } from '../pmo-wbs/pmo-wbs-graph';

/**
 * What-If insight card (9700, sole carrier #4423): adapters over the existing
 * engines only -- pmo-wbs (graph/CPM), pmo-allocation (evaluatePlan),
 * pmo-baseline (evmAnalysis, read-only), pmo-predictive (forecastExposure)
 * and vehicle_reservations (overlap of supplied reservations). The inputs
 * are produced by what_if_insight_inputs in migration 9700 from the real
 * registers (region/project filtered); a source with no reading contributes
 * no key. No second
 * engine, no table, no write: an adapter with no real input reading answers
 * available:false with the missing input named, never an invented number.
 * The four AI points are proposal drafts over this card only, behind the
 * what_if.completion settings (off by default) and the AI HITL gate;
 * can_execute is false on every point, always.
 */
interface WhatIfCompareRow {
  stage_code: string;
  current_start: string | null;
  current_finish: string | null;
  scenario_start: string | null;
  scenario_finish: string | null;
  delta_days: number;
  moved: boolean;
  stale: boolean;
}
interface WhatIfInsightInputs {
  allocation_candidates?: ReallocationCandidate[];
  evm?: EvmInput;
  exposure_points?: ExposurePoint[];
  vehicle_reservations?: { vehicle_id: string; from_date: string; to_date: string }[];
  portfolio?: { project_id: string; finish_shift_days: number; risk_count: number }[];
}
export interface WhatIfInsightSettings {
  ai_suggestions?: boolean;
  ai_draft_scenario?: boolean;
  ai_compare_explain?: boolean;
  ai_conflict_risk?: boolean;
  ai_verification_governance?: boolean;
  adapters?: boolean;
}
interface CompareShape {
  scenario?: {
    id?: string; site_id?: string; name?: string; status?: string;
    base_finish?: string | null; scenario_finish?: string | null;
    finish_shift_days?: number | null;
    adjustments?: { stage_code: string; delta_days: number }[];
  };
  rows?: WhatIfCompareRow[];
  insight_inputs?: WhatIfInsightInputs;
}

const days = (a: string | null, b: string | null): number | null => {
  if (!a || !b) return null;
  const ms = Date.parse(b) - Date.parse(a);
  return Number.isFinite(ms) ? Math.round(ms / 86_400_000) : null;
};
const unavailable = (engine: string, missing: string) => ({
  engine, available: false as const, can_execute: false as const,
  reason: `Unavailable: no ${missing} reading was supplied for this scenario; no number is invented.`,
});
const dayNumber = (d: string | null): number | null => {
  if (!d) return null;
  const ms = Date.parse(d);
  return Number.isFinite(ms) ? Math.floor(ms / 86_400_000) : null;
};
/** Near-critical threshold in days, matching the web CPM defaults (near_days). */
const NEAR_FLOAT_DAYS = 5;

/**
 * Untrusted text (stage codes, status, dates from the compare card) never
 * reaches an AI draft verbatim: a label keeps only code characters, a status
 * must be a lifecycle word and a date must be ISO, so a crafted scenario
 * cannot smuggle an instruction into a proposal draft (prompt injection).
 */
const safeLabel = (value: unknown): string => {
  const cleaned = typeof value === 'string'
    ? value.replace(/[^A-Za-z0-9_.\/-]/g, '').slice(0, 40) : '';
  return cleaned || 'stage';
};
const safeStatus = (value: unknown): string =>
  ['draft', 'simulated', 'approved', 'rejected', 'applied', 'archived']
    .includes(value as string) ? (value as string) : 'draft';
const safeDate = (value: unknown): string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : 'unknown';
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * Server CPM float for the scenario (folded from #4422 scenarioFloats; the
 * client computes no scenario float). The one graph engine (scheduleGraph)
 * runs the forward/backward pass over the sequential stage chain: a stage's
 * duration is its scenario finish minus its scenario start, its earliest
 * start is never before its scenario start, and the deadline is the current
 * (base) finish, so negative total float means the scenario already misses
 * the current finish. The same pass over the current dates gives each
 * stage's float delta. No dated scenario row answers available:false.
 */
function cpmFloat(rows: WhatIfCompareRow[], baseFinish: string | null) {
  const dated = rows.filter((r) => dayNumber(r.scenario_start) !== null
    && dayNumber(r.scenario_finish) !== null);
  if (!dated.length) {
    return { available: false as const,
      reason: 'Unavailable: no dated scenario stage was supplied; no float is invented.' };
  }
  const starts = dated.flatMap((r) => [dayNumber(r.scenario_start), dayNumber(r.current_start)])
    .filter((x): x is number => x !== null);
  const origin = Math.min(...starts);
  const base = dayNumber(baseFinish);
  const pass = (startOf: (r: WhatIfCompareRow) => string | null,
    finishOf: (r: WhatIfCompareRow) => string | null) => {
    const usable = dated.filter((r) => dayNumber(startOf(r)) !== null
      && dayNumber(finishOf(r)) !== null);
    if (!usable.length) return null;
    const nodes = usable.map((r) => ({
      id: r.stage_code,
      duration: Math.max(0, dayNumber(finishOf(r))! - dayNumber(startOf(r))!),
      notBefore: dayNumber(startOf(r))! - origin,
    }));
    const edges = usable.slice(1).map((r, i) => ({
      from: usable[i]!.stage_code, to: r.stage_code, type: 'FS' as const, lag: 0,
    }));
    return scheduleGraph(nodes, edges,
      base !== null ? { deadline: base - origin, criticalAt: 0 } : { criticalAt: 0 });
  };
  const scenarioPass = pass((r) => r.scenario_start, (r) => r.scenario_finish);
  if (!scenarioPass) {
    return { available: false as const,
      reason: 'Unavailable: the scenario stage graph could not be scheduled; no float is invented.' };
  }
  const currentPass = pass((r) => r.current_start, (r) => r.current_finish);
  const stages = dated.map((r) => {
    const s = scenarioPass.rows[r.stage_code]!;
    const c = currentPass?.rows[r.stage_code];
    return {
      stage_code: r.stage_code,
      total_float_days: s.totalFloat,
      free_float_days: s.freeFloat,
      critical: s.critical,
      state: s.totalFloat <= 0 ? 'critical' as const
        : s.totalFloat <= NEAR_FLOAT_DAYS ? 'near' as const : 'ok' as const,
      current_total_float_days: c ? c.totalFloat : null,
      float_delta_days: c ? s.totalFloat - c.totalFloat : null,
      moved: r.moved,
    };
  });
  const movedDeltas = stages.filter((s) => s.moved && s.float_delta_days !== null)
    .map((s) => s.float_delta_days!);
  return {
    available: true as const,
    engine: 'engines/graph scheduleGraph',
    deadline: baseFinish,
    near_days: NEAR_FLOAT_DAYS,
    stages,
    critical_stages: stages.filter((s) => s.state === 'critical').map((s) => s.stage_code),
    near_stages: stages.filter((s) => s.state === 'near').map((s) => s.stage_code),
    min_total_float_days: Math.min(...stages.map((s) => s.total_float_days)),
    float_impact_days: movedDeltas.length ? Math.min(...movedDeltas) : null,
  };
}

/**
 * Server summary folded from #4422 (variance and order conflicts): variance
 * is the scenario finish against the current (base) finish, and a conflict
 * is a dated stage whose scenario finish falls before the dated stage
 * before it in the compare-card order. Computed here only; the web client
 * displays these numbers and calculates no scenario figure itself (137).
 */
function scenarioSummary(compare: CompareShape) {
  const rows = compare.rows ?? [];
  const scenario = compare.scenario ?? {};
  const dated = rows.filter((r) => dayNumber(r.scenario_finish) !== null);
  const conflicts: string[] = [];
  for (let k = 1; k < dated.length; k += 1) {
    if (dayNumber(dated[k]!.scenario_finish)! < dayNumber(dated[k - 1]!.scenario_finish)!)
      conflicts.push(dated[k]!.stage_code);
  }
  return {
    variance_days: days(scenario.base_finish ?? null, scenario.scenario_finish ?? null),
    conflicts,
    conflict_count: conflicts.length,
    moved_stages: rows.filter((r) => r.moved).length,
    stale_stages: rows.filter((r) => r.stale).map((r) => r.stage_code),
  };
}

export function buildWhatIfInsights(compare: CompareShape, settings: WhatIfInsightSettings = {}) {
  const rows = compare.rows ?? [];
  const inputs = compare.insight_inputs ?? {};
  const scenario = compare.scenario ?? {};
  const citations = [
    ...(scenario.id ? [{ source: 'what_if_scenarios', id: scenario.id }] : []),
    ...(scenario.site_id ? [{ source: 'sites', id: scenario.site_id }] : []),
    ...rows.filter((r) => r.moved).map((r) => ({ source: 'what_if_adjustments', id: safeLabel(r.stage_code) })),
  ];

  // pmo-wbs: sequential stage graph over scenario dates (CPM critical chain).
  const nodes = rows.map((r) => ({
    id: r.stage_code, code: r.stage_code,
    duration_days: Math.max(0, days(r.scenario_start, r.scenario_finish) ?? 0),
  }));
  const edges = rows.slice(1).map((r, i) => ({
    from_node_id: rows[i]!.stage_code, to_node_id: r.stage_code, kind: 'FS', lag_days: 0,
  }));
  const float = cpmFloat(rows, scenario.base_finish ?? null);
  const wbs = settings.adapters === false
    ? unavailable('pmo-wbs', 'enabled what_if adapters setting')
    : { engine: 'pmo-wbs', available: true as const, can_execute: false as const,
        ...analyseWbs(nodes, edges),
        cpm_float: float,
        float_impact_days: float.available ? float.float_impact_days : null,
        stale_stages: rows.filter((r) => r.stale).map((r) => r.stage_code) };

  // The adapters setting gates every adapter, not only pmo-wbs: off by
  // default in what_if.completion until a System Admin enables it.
  const adaptersOff = settings.adapters === false;
  const off = (engine: string) => unavailable(engine, 'enabled what_if adapters setting');
  const allocIn = inputs.allocation_candidates;
  const allocation = adaptersOff ? off('pmo-allocation')
    : allocIn?.length && allocIn.every((c) => finite(c.weeklyHours)
        && finite(c.capacityHours) && c.capacityHours > 0
        && finite(c.startWeek) && finite(c.durationWeeks) && c.durationWeeks > 0
        && finite(c.goLiveWeek) && finite(c.maxLoadPct) && finite(c.overWeeks))
      ? { engine: 'pmo-allocation', available: true as const, can_execute: false as const,
          ...evaluatePlan(allocIn) }
      : unavailable('pmo-allocation', 'allocation_candidates (team capacity)');
  const evmIn = inputs.evm;
  const baseline = adaptersOff ? off('pmo-baseline')
    : evmIn && finite(evmIn.bac) && finite(evmIn.pv) && finite(evmIn.ev) && finite(evmIn.ac)
      ? { engine: 'pmo-baseline', available: true as const, can_execute: false as const,
          read_only: true as const, ...evmAnalysis(evmIn) }
      : unavailable('pmo-baseline', 'evm (bac/pv/ev/ac)');
  const exposureIn = (inputs.exposure_points ?? []).filter((pt) => finite(pt.exposure));
  const predictive = adaptersOff ? off('pmo-predictive')
    : exposureIn.length >= 2
      ? { engine: 'pmo-predictive', can_execute: false as const,
          ...forecastExposure(exposureIn, 4), available: true as const }
      : unavailable('pmo-predictive', 'exposure_points (at least two readings)');
  const reservations = (inputs.vehicle_reservations ?? []).filter((r) =>
    safeDate(r.from_date) !== 'unknown' && safeDate(r.to_date) !== 'unknown'
    && r.from_date <= r.to_date);
  const vehicle = adaptersOff ? off('vehicle_reservations')
    : reservations.length
      ? { engine: 'vehicle_reservations', available: true as const, can_execute: false as const,
          reservations: reservations.length,
          conflicts: reservations.filter((a, i) => reservations.some((b, j) =>
            j > i && a.vehicle_id === b.vehicle_id
            && a.from_date <= b.to_date && b.from_date <= a.to_date)).length }
      : unavailable('vehicle_reservations', 'vehicle_reservations');

  const portfolioIn = (inputs.portfolio ?? []).filter((x) =>
    finite(x.finish_shift_days) && finite(x.risk_count));
  const portfolio = adaptersOff ? off('portfolio-insight')
    : portfolioIn.length
      ? { engine: 'portfolio-insight', available: true as const, can_execute: false as const,
          projects_affected: portfolioIn.length,
          max_finish_shift_days: Math.max(...portfolioIn.map((x) => x.finish_shift_days)),
          total_risks: portfolioIn.reduce((n, x) => n + x.risk_count, 0) }
      : unavailable('portfolio-insight', 'portfolio (affected projects)');
  const moved = rows.filter((r) => r.moved);
  const stale = rows.filter((r) => r.stale);
  const draft = (kind: string, on: boolean | undefined, text: string) => {
    const verdict = classifyProposal('what_if', { kind, text });
    if (!settings.ai_suggestions || !on) {
      return { kind, available: false as const, can_execute: false as const,
        approval_required: true as const, citations,
        reason: 'Off by default: a System Admin enables ai_suggestions and this point in what_if.completion first.' };
    }
    return { kind, available: true as const, can_execute: false as const,
      approval_required: true as const, hitl_sensitive: verdict.sensitive,
      proposal_only: true as const, saved: false as const, citations, draft: text };
  };
  const shift = scenario.finish_shift_days ?? 0;
  const ai_suggestions = [
    draft('draft_scenario', settings.ai_draft_scenario,
      `Draft only, not saved: ${moved.map((r) => `${safeLabel(r.stage_code)} ${r.delta_days >= 0 ? '+' : ''}${r.delta_days}d`).join(', ') || 'no moves'}; finish shift ${shift} days. A person saves it explicitly.`),
    draft('compare_explain', settings.ai_compare_explain,
      `Scenario finish ${safeDate(scenario.scenario_finish)} against current ${safeDate(scenario.base_finish)} (${shift} days), from ${moved.length} moved stage(s) on the compare card.`),
    draft('conflict_risk_review', settings.ai_conflict_risk,
      stale.length
        ? `Stale stage(s) ${stale.map((r) => safeLabel(r.stage_code)).join(', ')}: the approved plan changed since save; apply will refuse whole until re-saved.`
        : 'No stale stage on the compare card; adapter conflicts, when available, are named on the card. No automatic fix.'),
    draft('verification_governance_draft', settings.ai_verification_governance,
      `Governance draft: status ${safeStatus(scenario.status)}; second-person approval, change_control/steering_decisions linkage when strategic, planned dates only, stale refusal. This draft approves and applies nothing.`),
  ];

  return {
    can_execute: false as const,
    citations,
    summary: scenarioSummary(compare),
    adapters: { 'pmo-wbs': wbs, 'pmo-allocation': allocation, 'pmo-baseline': baseline,
      'pmo-predictive': predictive, vehicle_reservations: vehicle,
      'portfolio-insight': portfolio },
    ai_suggestions,
  };
}

/** One A/B comparison card from two server compare cards (137): deltas are
 * computed here, never in the web client. */
export function buildWhatIfAbCard(a: CompareShape, b: CompareShape,
  settings: WhatIfInsightSettings = {}) {
  const shift = (c: CompareShape) => c.scenario?.finish_shift_days ?? null;
  const sa = shift(a); const sb = shift(b);
  const sumA = scenarioSummary(a); const sumB = scenarioSummary(b);
  return {
    can_execute: false as const,
    a: { scenario: a.scenario ?? {}, insights: buildWhatIfInsights(a, settings) },
    b: { scenario: b.scenario ?? {}, insights: buildWhatIfInsights(b, settings) },
    delta: {
      finish_shift_days: sa === null || sb === null ? null : sb - sa,
      variance_days: sumA.variance_days === null || sumB.variance_days === null
        ? null : sumB.variance_days - sumA.variance_days,
      conflict_stages: sumB.conflict_count - sumA.conflict_count,
      moved_stages: sumB.moved_stages - sumA.moved_stages,
      stale_stages: sumB.stale_stages.length - sumA.stale_stages.length,
    },
  };
}
