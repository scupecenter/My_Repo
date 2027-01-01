/**
 * Value economics, predictive early warning, control-tower exceptions, infrastructure
 * readiness and dynamic reprioritization (migration 11615, P1 points 15-18 and 23).
 * Pure rules over the objects this carrier already owns (NPV/IRR/payback in
 * pmo-governance.rules.ts, benefits rollup, capacity, optimization): additions, not a
 * second engine. Every surface is off by default with full settings and bilingual
 * labels; a human approves every reprioritization and every gate waiver.
 */

export const VALUE_CONTROL_SETTINGS = {
  enabled: false,
  early_warning: { enabled: false, spi_floor: 0.9, slip_days_warn: 14, cost_overrun_pct_warn: 10, dq_score_floor: 80 },
  health_index: { enabled: false, weights: { schedule: 30, cost: 25, scope: 20, risk: 15, quality: 10 } },
  control_tower: { enabled: false, ack_sla_hours: 24, escalation_hours: 72, max_escalation_level: 3 },
  infra_readiness: { enabled: false, require_grid_power: true, require_optical_fiber: true, require_hoto: false, allow_waiver: true },
  reprioritization: { enabled: false, min_score_delta: 5, require_human_approval: true },
  labels: {
    en: "Value, early warning and control tower",
    ar: "القيمة والإنذار المبكر وبرج التحكم",
  },
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

// ------------------------------------------------------------------ 15 value economics

/** Return on investment, percent; null when the investment is zero or unknown. */
export function roiPct(totalBenefit: number, totalCost: number): number | null {
  if (totalCost <= 0) return null;
  return round2((100 * (totalBenefit - totalCost)) / totalCost);
}

/**
 * Cost of delay: value lost per period of delay. With a weekly benefit run-rate and
 * a delay in weeks, the leakage is run-rate x weeks, plus any fixed penalty.
 */
export function costOfDelay(input: { weeklyBenefit: number; delayWeeks: number; fixedPenalty?: number }): number {
  return round2(Math.max(0, input.weeklyBenefit) * Math.max(0, input.delayWeeks) + Math.max(0, input.fixedPenalty ?? 0));
}

/** Benefits leakage: planned benefit not realised, amount and percent of plan. */
export function benefitsLeakage(planned: number, realised: number): { amount: number; pct: number | null } {
  const amount = round2(Math.max(0, planned - realised));
  return { amount, pct: planned > 0 ? round2((100 * amount) / planned) : null };
}

/** Value score combining ROI and urgency (cost of delay) for ranking, 0-100. */
export function valueScore(input: { roiPct: number | null; weeklyCostOfDelay: number; weeklyBenefit: number }): number {
  const roiPart = input.roiPct === null ? 0 : Math.min(50, Math.max(0, input.roiPct / 2));
  const urgencyPart = input.weeklyBenefit > 0
    ? Math.min(50, (50 * Math.max(0, input.weeklyCostOfDelay)) / input.weeklyBenefit)
    : 0;
  return round2(roiPart + urgencyPart);
}

// ------------------------------------------------------------------ 16 early warning + health index

export interface EarlyWarningInput {
  spi: number | null;
  forecastSlipDays: number | null;
  costOverrunPct: number | null;
  dqScore: number | null;
  openCriticalRisks: number;
}

export interface EarlyWarning {
  level: "none" | "watch" | "warning" | "critical";
  signals: string[];
}

/** Predictive early warning: named signals against the configured floors, worst level wins. */
export function earlyWarning(
  input: EarlyWarningInput,
  cfg: { spi_floor: number; slip_days_warn: number; cost_overrun_pct_warn: number; dq_score_floor: number } =
    VALUE_CONTROL_SETTINGS.early_warning,
): EarlyWarning {
  const signals: string[] = [];
  if (input.spi !== null && input.spi < cfg.spi_floor) signals.push("spi_below_floor");
  if (input.forecastSlipDays !== null && input.forecastSlipDays >= cfg.slip_days_warn) signals.push("forecast_slip");
  if (input.costOverrunPct !== null && input.costOverrunPct >= cfg.cost_overrun_pct_warn) signals.push("cost_overrun");
  if (input.dqScore !== null && input.dqScore < cfg.dq_score_floor) signals.push("data_quality_low");
  if (input.openCriticalRisks > 0) signals.push("critical_risk_open");
  const level = signals.length >= 3 ? "critical" : signals.length === 2 ? "warning" : signals.length === 1 ? "watch" : "none";
  return { level, signals };
}

export interface HealthComponent {
  key: "schedule" | "cost" | "scope" | "risk" | "quality";
  score: number | null; // 0-100, null = not measured
  weight: number;
}

export interface HealthIndex {
  score: number | null;
  band: "green" | "amber" | "red" | "unknown";
  /** Explainable: every component with its contribution, missing ones named. */
  contributions: { key: string; score: number | null; weight: number; contribution: number | null }[];
  missing: string[];
}

/**
 * Explainable health index: weighted mean over measured components only (weights
 * renormalised), each contribution shown; nothing measured answers unknown, never 0.
 */
export function healthIndex(components: HealthComponent[], bandsInput?: { green: number; amber: number }): HealthIndex {
  const bands = bandsInput ?? { green: 85, amber: 70 };
  const measured = components.filter((c) => c.score !== null && c.weight > 0);
  const totalWeight = measured.reduce((s, c) => s + c.weight, 0);
  const contributions = components.map((c) => ({
    key: c.key,
    score: c.score,
    weight: c.weight,
    contribution: c.score !== null && totalWeight > 0 ? round2((c.score * c.weight) / totalWeight) : null,
  }));
  const missing = components.filter((c) => c.score === null).map((c) => c.key);
  if (!measured.length || totalWeight <= 0) return { score: null, band: "unknown", contributions, missing };
  const score = round2(measured.reduce((s, c) => s + (c.score as number) * c.weight, 0) / totalWeight);
  return { score, band: score >= bands.green ? "green" : score >= bands.amber ? "amber" : "red", contributions, missing };
}

// ------------------------------------------------------------------ 17 control tower exceptions

export interface TowerException {
  id: string;
  owner_id: string | null;
  raised_at: string; // ISO
  acknowledged_at: string | null;
  resolved_at: string | null;
  escalation_level: number;
}

export interface TowerState {
  status: "open_unacknowledged" | "acknowledged" | "escalated" | "resolved";
  ack_overdue: boolean;
  escalation_due: boolean;
  next_escalation_level: number;
  age_hours: number;
}

/** Control-tower state of one exception: owner acknowledgement SLA and escalation clock. */
export function towerExceptionState(
  e: TowerException,
  nowIso: string,
  cfg: { ack_sla_hours: number; escalation_hours: number; max_escalation_level: number } =
    VALUE_CONTROL_SETTINGS.control_tower,
): TowerState {
  const ageHours = Math.max(0, (Date.parse(nowIso) - Date.parse(e.raised_at)) / 3_600_000);
  if (e.resolved_at) {
    return { status: "resolved", ack_overdue: false, escalation_due: false, next_escalation_level: e.escalation_level, age_hours: round2(ageHours) };
  }
  const ackOverdue = !e.acknowledged_at && ageHours > cfg.ack_sla_hours;
  const escalationDue = ageHours > cfg.escalation_hours * (e.escalation_level + 1) && e.escalation_level < cfg.max_escalation_level;
  return {
    status: e.escalation_level > 0 || escalationDue ? "escalated" : e.acknowledged_at ? "acknowledged" : "open_unacknowledged",
    ack_overdue: ackOverdue,
    escalation_due: escalationDue,
    next_escalation_level: escalationDue ? e.escalation_level + 1 : e.escalation_level,
    age_hours: round2(ageHours),
  };
}

/** An exception without an owner is a control gap, named as such. */
export function towerOwnerGaps(exceptions: TowerException[]): string[] {
  return exceptions.filter((e) => !e.owner_id && !e.resolved_at).map((e) => e.id);
}

// ------------------------------------------------------------------ 18 infra readiness gate before On-Air

export interface InfraReadinessInput {
  grid_power_ready: boolean | null;
  optical_fiber_ready: boolean | null;
  hoto_complete: boolean | null;
  waiver: { approved_by: string; reason: string } | null;
}

export interface InfraReadiness {
  allowed: boolean;
  missing: string[];
  waived: boolean;
}

/**
 * Infrastructure readiness gate before On-Air: required scopes must be ready
 * (unknown counts as not ready); a named human waiver with a reason is the only
 * way through, and it is reported as waived, never hidden.
 */
export function infraReadinessGate(
  input: InfraReadinessInput,
  cfg: { require_grid_power: boolean; require_optical_fiber: boolean; require_hoto: boolean; allow_waiver: boolean } =
    VALUE_CONTROL_SETTINGS.infra_readiness,
): InfraReadiness {
  const missing: string[] = [];
  if (cfg.require_grid_power && input.grid_power_ready !== true) missing.push("grid_power");
  if (cfg.require_optical_fiber && input.optical_fiber_ready !== true) missing.push("optical_fiber");
  if (cfg.require_hoto && input.hoto_complete !== true) missing.push("hoto");
  if (!missing.length) return { allowed: true, missing, waived: false };
  const waived = cfg.allow_waiver && !!input.waiver && input.waiver.approved_by.trim().length > 0 && input.waiver.reason.trim().length >= 3;
  return { allowed: waived, missing, waived };
}

// ------------------------------------------------------------------ 23 dynamic reprioritization

export interface ReprioritizationItem {
  id: string;
  current_rank: number;
  value_score: number;
  previous_value_score: number;
}

export interface ReprioritizationProposal {
  id: string;
  from_rank: number;
  to_rank: number;
  score_delta: number;
  /** Always true: a proposal is never applied without a human decision. */
  requires_human_approval: true;
}

/**
 * Dynamic reprioritization proposals: re-rank by value score, propose only moves
 * whose score changed by at least the configured delta. Proposals only; applying
 * one needs a recorded human approval (the caller enforces it).
 */
export function reprioritizationProposals(
  items: ReprioritizationItem[],
  cfg: { min_score_delta: number } = VALUE_CONTROL_SETTINGS.reprioritization,
): ReprioritizationProposal[] {
  const ranked = [...items].sort((a, b) => b.value_score - a.value_score || a.current_rank - b.current_rank);
  const proposals: ReprioritizationProposal[] = [];
  ranked.forEach((item, i) => {
    const toRank = i + 1;
    const delta = round2(item.value_score - item.previous_value_score);
    if (toRank !== item.current_rank && Math.abs(delta) >= cfg.min_score_delta) {
      proposals.push({ id: item.id, from_rank: item.current_rank, to_rank: toRank, score_delta: delta, requires_human_approval: true });
    }
  });
  return proposals;
}
