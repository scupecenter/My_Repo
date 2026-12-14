/**
 * PMO governance wiring (migration 11720, programme71 points 13-25 partials):
 * value economics, infrastructure readiness, workforce planning, goals
 * alignment, dynamic reprioritization and the unified business case. Pure
 * rules: the same math the API applies over the stored records; gate
 * assurance and the decision register reuse gate-assurance.rules (11620).
 * Full settings, off by default, bilingual labels.
 */
export const PMO_GOVERNANCE_SETTINGS = {
  enabled: false,
  discount_rate_pct: 10,
  cost_of_delay_per_week_pct: 1,
  readiness_require_all: true,
  workforce: { horizon_periods: 6, target_utilisation_pct: 85, overload_pct: 100, contractor_share_cap_pct: 40, succession_cover_min: 1 },
  reprioritization: { require_human_approval: true, min_score_delta: 5 },
  business_case: { leakage_warn_pct: 20, pir_due_days: 180 },
  labels: { en: "PMO governance and value", ar: "حوكمة وقيمة مكتب إدارة المشاريع" },
} as const;
const round2 = (v: number): number => Math.round(v * 100) / 100;

// ---------------------------------------------------------- 15 value economics
export interface Cashflow { period: number; amount: number } // period 0 = now, yearly steps
export function npv(flows: Cashflow[], discountRatePct: number): number {
  const r = discountRatePct / 100;
  return round2(flows.reduce((s, f) => s + f.amount / Math.pow(1 + r, f.period), 0));
}
/** IRR by bisection on NPV; null when the flows never change sign. */
export function irrPct(flows: Cashflow[]): number | null {
  const hasPos = flows.some((f) => f.amount > 0), hasNeg = flows.some((f) => f.amount < 0);
  if (!hasPos || !hasNeg) return null;
  let lo = -0.9, hi = 10;
  const at = (r: number) => flows.reduce((s, f) => s + f.amount / Math.pow(1 + r, f.period), 0);
  if (at(lo) * at(hi) > 0) return null;
  for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (at(lo) * at(mid) <= 0) hi = mid; else lo = mid; }
  return round2(((lo + hi) / 2) * 100);
}
export function roiPct(flows: Cashflow[]): number | null {
  const cost = -flows.filter((f) => f.amount < 0).reduce((s, f) => s + f.amount, 0);
  const gain = flows.filter((f) => f.amount > 0).reduce((s, f) => s + f.amount, 0);
  return cost > 0 ? round2((100 * (gain - cost)) / cost) : null;
}
/** Payback in periods, interpolated inside the crossing period; null if never. */
export function paybackPeriods(flows: Cashflow[]): number | null {
  let cum = 0;
  for (const f of [...flows].sort((a, b) => a.period - b.period)) {
    const prev = cum; cum += f.amount;
    if (prev < 0 && cum >= 0 && f.amount > 0) return round2(f.period - 1 + -prev / f.amount);
  }
  return cum >= 0 && flows.length ? 0 : null;
}
export function costOfDelay(weeklyBenefit: number, delayWeeks: number, perWeekPct: number = PMO_GOVERNANCE_SETTINGS.cost_of_delay_per_week_pct): number {
  return round2(weeklyBenefit * Math.max(0, delayWeeks) * (1 + perWeekPct / 100));
}
export function appraise(flows: Cashflow[], discountRatePct: number, weeklyBenefit = 0, delayWeeks = 0) {
  return { npv: npv(flows, discountRatePct), irr_pct: irrPct(flows), roi_pct: roiPct(flows),
    payback_periods: paybackPeriods(flows), cost_of_delay: costOfDelay(weeklyBenefit, delayWeeks),
    total_cost: round2(-flows.filter((f) => f.amount < 0).reduce((s, f) => s + f.amount, 0)),
    total_benefit: round2(flows.filter((f) => f.amount > 0).reduce((s, f) => s + f.amount, 0)) };
}

// ---------------------------------------------------------- 18 readiness gate
export const READINESS_CHECKS = ["grid_power", "optical_fiber", "materials", "permits"] as const;
export type ReadinessCheck = (typeof READINESS_CHECKS)[number];
export interface ReadinessAssessment { checks: Partial<Record<ReadinessCheck, boolean>>; evidence_links?: string[] }
export function readinessGate(a: ReadinessAssessment, requireAll = true) {
  const missing = READINESS_CHECKS.filter((c) => a.checks[c] !== true);
  const ready = requireAll ? missing.length === 0 : missing.length < READINESS_CHECKS.length;
  return { ready, missing, complete_pct: round2((100 * (READINESS_CHECKS.length - missing.length)) / READINESS_CHECKS.length),
    on_air_allowed: ready };
}

// ---------------------------------------------------------- 21 workforce planning
export interface WorkforceRow { skill: string; period: string; demand_fte: number; supply_fte: number; contractor_fte: number;
  skill_level?: number | null; required_level?: number | null; successors?: number | null; critical_roles?: number | null }
export function workforceGaps(rows: WorkforceRow[], cfg: { target_utilisation_pct: number; overload_pct: number; contractor_share_cap_pct: number; succession_cover_min: number } = PMO_GOVERNANCE_SETTINGS.workforce) {
  return rows.map((r) => {
    const total = round2(r.supply_fte + r.contractor_fte);
    const gap = round2(r.demand_fte - total);
    const utilisation = total > 0 ? round2((100 * r.demand_fte) / total) : null;
    const contractorShare = total > 0 ? round2((100 * r.contractor_fte) / total) : null;
    const skillGap = r.required_level != null && r.skill_level != null ? Math.max(0, r.required_level - r.skill_level) : null;
    const successionGap = r.critical_roles != null ? Math.max(0, r.critical_roles * cfg.succession_cover_min - (r.successors ?? 0)) : null;
    return { ...r, total_supply_fte: total, gap_fte: gap, utilisation_pct: utilisation,
      contractor_share_pct: contractorShare, contractor_cap_breach: contractorShare !== null && contractorShare > cfg.contractor_share_cap_pct,
      skill_gap: skillGap, succession_gap: successionGap,
      hiring_need_fte: hiringNeedFte(r.demand_fte, total, cfg.target_utilisation_pct),
      status: utilisation !== null && utilisation > cfg.overload_pct ? "overloaded" : gap > 0 ? "short" : gap < 0 ? "surplus" : "balanced" };
  });
}
export function hiringNeedFte(demandFte: number, supplyFte: number, targetUtilisationPct: number): number {
  if (demandFte <= 0 || targetUtilisationPct <= 0) return 0;
  return round2(Math.max(0, demandFte / (targetUtilisationPct / 100) - supplyFte));
}
export function compareWorkforceScenarios(scenarios: { name: string; rows: WorkforceRow[] }[]) {
  return scenarios.map((s) => { const g = workforceGaps(s.rows);
    return { name: s.name, shortfall_fte: round2(g.reduce((sum, x) => sum + Math.max(0, x.gap_fte), 0)),
      overloaded_periods: g.filter((x) => x.status === "overloaded").length,
      skill_gaps: g.filter((x) => (x.skill_gap ?? 0) > 0).length,
      succession_gaps: g.filter((x) => (x.succession_gap ?? 0) > 0).length }; });
}

// ---------------------------------------------------------- 22 goals alignment
export interface GoalLinks { investments: number; funding_sources: number; benefits: number; projects: number; key_result_progress_pct?: number | null }
export function goalLinkGaps(l: GoalLinks): string[] {
  const g: string[] = [];
  if (l.investments <= 0) g.push("investment");
  if (l.funding_sources <= 0) g.push("funding");
  if (l.benefits <= 0) g.push("benefits");
  if (l.projects <= 0) g.push("project");
  return g;
}
/** Alignment 0-100: link completeness (60) + key-result progress (40); null progress scores links only, named. */
export function goalAlignmentScore(l: GoalLinks): { score: number; gaps: string[]; basis: string } {
  const gaps = goalLinkGaps(l);
  const linkScore = ((4 - gaps.length) / 4) * 60;
  const progress = l.key_result_progress_pct == null ? null : Math.min(100, Math.max(0, l.key_result_progress_pct));
  return { score: round2(linkScore + (progress === null ? 0 : (progress / 100) * 40)), gaps,
    basis: progress === null ? "links only, no key-result progress" : "links and key-result progress" };
}

// ---------------------------------------------------------- 23 dynamic reprioritization
export type ReprioritizationTrigger = "funding" | "risk" | "strategy";
export interface PriorityCandidate { project_key: string; current_rank: number; value_score: number; risk_score: number; strategy_score: number; funding_available: boolean }
export function reprioritize(candidates: PriorityCandidate[], trigger: ReprioritizationTrigger,
  cfg: { require_human_approval: boolean; min_score_delta: number } = PMO_GOVERNANCE_SETTINGS.reprioritization) {
  const scored = candidates.map((c) => {
    const score = round2(c.value_score * 0.5 + c.strategy_score * 0.3 - c.risk_score * 0.2 + (c.funding_available ? 10 : -20));
    return { ...c, score };
  }).sort((a, b) => b.score - a.score || a.current_rank - b.current_rank);
  const proposals = scored.map((c, i) => ({ project_key: c.project_key, from_rank: c.current_rank, to_rank: i + 1,
    score: c.score, trigger, status: "proposed" as const,
    material: Math.abs(i + 1 - c.current_rank) > 0 }));
  return { trigger, require_human_approval: cfg.require_human_approval, proposals,
    changed: proposals.filter((p) => p.material).length };
}

// ---------------------------------------------------------- 24 business case
export interface BusinessCaseInput { planned_benefit: number; realized_benefit: number; planned_cost: number; actual_cost: number;
  completed_on?: string | null; pir_completed_on?: string | null; today?: string }
export function businessCaseHealth(b: BusinessCaseInput, cfg: { leakage_warn_pct: number; pir_due_days: number } = PMO_GOVERNANCE_SETTINGS.business_case) {
  const leakage = b.planned_benefit > 0 ? round2((100 * Math.max(0, b.planned_benefit - b.realized_benefit)) / b.planned_benefit) : null;
  const costOverrun = b.planned_cost > 0 ? round2((100 * (b.actual_cost - b.planned_cost)) / b.planned_cost) : null;
  let pirDue: string | null = null, pirOverdue = false;
  if (b.completed_on && !b.pir_completed_on) {
    const due = new Date(Date.parse(b.completed_on) + cfg.pir_due_days * 86_400_000);
    pirDue = due.toISOString().slice(0, 10);
    pirOverdue = !!b.today && b.today > pirDue;
  }
  return { benefits_leakage_pct: leakage, leakage_warning: leakage !== null && leakage > cfg.leakage_warn_pct,
    cost_overrun_pct: costOverrun, pir_due_on: pirDue, pir_overdue: pirOverdue,
    pir_status: b.pir_completed_on ? "done" : b.completed_on ? (pirOverdue ? "overdue" : "due") : "not_due" };
}
