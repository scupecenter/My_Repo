import { classifyProposal } from '../ai/ai-hitl-policy';
import { evaluatePlan, type ReallocationCandidate } from '../pmo-allocation/reallocation';
import { evmAnalysis, type EvmInput } from '../pmo-baseline/pmo-evm.rules';
import { forecastExposure, type ExposurePoint } from '../pmo-predictive/pmo-predictive.rules';
import { analyseWbs } from '../pmo-wbs/pmo-wbs-graph';

/**
 * What-If insight card (9700, sole carrier #4423): adapters over the existing
 * engines only -- pmo-wbs (graph/CPM), pmo-allocation (evaluatePlan),
 * pmo-baseline (evmAnalysis, read-only), pmo-predictive (forecastExposure)
 * and vehicle_reservations (overlap of supplied reservations). No second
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

export function buildWhatIfInsights(compare: CompareShape, settings: WhatIfInsightSettings = {}) {
  const rows = compare.rows ?? [];
  const inputs = compare.insight_inputs ?? {};
  const scenario = compare.scenario ?? {};
  const citations = [
    ...(scenario.id ? [{ source: 'what_if_scenarios', id: scenario.id }] : []),
    ...(scenario.site_id ? [{ source: 'sites', id: scenario.site_id }] : []),
    ...rows.filter((r) => r.moved).map((r) => ({ source: 'what_if_adjustments', id: r.stage_code })),
  ];

  // pmo-wbs: sequential stage graph over scenario dates (CPM critical chain).
  const nodes = rows.map((r) => ({
    id: r.stage_code, code: r.stage_code,
    duration_days: Math.max(0, days(r.scenario_start, r.scenario_finish) ?? 0),
  }));
  const edges = rows.slice(1).map((r, i) => ({
    from_node_id: rows[i]!.stage_code, to_node_id: r.stage_code, kind: 'FS', lag_days: 0,
  }));
  const wbs = settings.adapters === false
    ? unavailable('pmo-wbs', 'enabled what_if adapters setting')
    : { engine: 'pmo-wbs', available: true as const, can_execute: false as const,
        ...analyseWbs(nodes, edges),
        float_impact_days: scenario.finish_shift_days ?? null,
        stale_stages: rows.filter((r) => r.stale).map((r) => r.stage_code) };

  const allocation = inputs.allocation_candidates?.length
    ? { engine: 'pmo-allocation', available: true as const, can_execute: false as const,
        ...evaluatePlan(inputs.allocation_candidates) }
    : unavailable('pmo-allocation', 'allocation_candidates (team capacity)');
  const baseline = inputs.evm
    ? { engine: 'pmo-baseline', available: true as const, can_execute: false as const,
        read_only: true as const, ...evmAnalysis(inputs.evm) }
    : unavailable('pmo-baseline', 'evm (bac/pv/ev/ac)');
  const predictive = inputs.exposure_points && inputs.exposure_points.length >= 2
    ? { engine: 'pmo-predictive', can_execute: false as const,
        ...forecastExposure(inputs.exposure_points, 4), available: true as const }
    : unavailable('pmo-predictive', 'exposure_points (at least two readings)');
  const reservations = inputs.vehicle_reservations;
  const vehicle = reservations
    ? { engine: 'vehicle_reservations', available: true as const, can_execute: false as const,
        conflicts: reservations.filter((a, i) => reservations.some((b, j) =>
          j > i && a.vehicle_id === b.vehicle_id
          && a.from_date <= b.to_date && b.from_date <= a.to_date)).length }
    : unavailable('vehicle_reservations', 'vehicle_reservations');

  const portfolio = inputs.portfolio?.length
    ? { engine: 'portfolio-insight', available: true as const, can_execute: false as const,
        projects_affected: inputs.portfolio.length,
        max_finish_shift_days: Math.max(...inputs.portfolio.map((x) => x.finish_shift_days)),
        total_risks: inputs.portfolio.reduce((n, x) => n + x.risk_count, 0) }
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
      `Draft only, not saved: ${moved.map((r) => `${r.stage_code} ${r.delta_days >= 0 ? '+' : ''}${r.delta_days}d`).join(', ') || 'no moves'}; finish shift ${shift} days. A person saves it explicitly.`),
    draft('compare_explain', settings.ai_compare_explain,
      `Scenario finish ${scenario.scenario_finish ?? 'unknown'} against current ${scenario.base_finish ?? 'unknown'} (${shift} days), from ${moved.length} moved stage(s) on the compare card.`),
    draft('conflict_risk_review', settings.ai_conflict_risk,
      stale.length
        ? `Stale stage(s) ${stale.map((r) => r.stage_code).join(', ')}: the approved plan changed since save; apply will refuse whole until re-saved.`
        : 'No stale stage on the compare card; adapter conflicts, when available, are named on the card. No automatic fix.'),
    draft('verification_governance_draft', settings.ai_verification_governance,
      `Governance draft: status ${scenario.status ?? 'draft'}; second-person approval, change_control/steering_decisions linkage when strategic, planned dates only, stale refusal. This draft approves and applies nothing.`),
  ];

  return {
    can_execute: false as const,
    citations,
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
  const movedCount = (c: CompareShape) => (c.rows ?? []).filter((r) => r.moved).length;
  const staleCount = (c: CompareShape) => (c.rows ?? []).filter((r) => r.stale).length;
  const sa = shift(a); const sb = shift(b);
  return {
    can_execute: false as const,
    a: { scenario: a.scenario ?? {}, insights: buildWhatIfInsights(a, settings) },
    b: { scenario: b.scenario ?? {}, insights: buildWhatIfInsights(b, settings) },
    delta: {
      finish_shift_days: sa === null || sb === null ? null : sb - sa,
      moved_stages: movedCount(b) - movedCount(a),
      stale_stages: staleCount(b) - staleCount(a),
    },
  };
}
