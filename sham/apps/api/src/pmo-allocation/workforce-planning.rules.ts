/**
 * Workforce planning (migration 11621, P1 point 21) over the allocation and
 * capacity objects this carrier already owns: demand vs supply by skill and
 * period, the hiring/contractor gap, utilisation with an overload guard, and a
 * scenario comparison that stays a preview until a human commits it through the
 * existing request-and-commit doors. Full settings, off by default, bilingual.
 */

export const WORKFORCE_SETTINGS = {
  enabled: false,
  horizon_periods: 6,
  target_utilisation_pct: 85,
  overload_pct: 100,
  contractor_share_cap_pct: 40,
  labels: { en: "Workforce planning", ar: "تخطيط القوى العاملة" },
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

export interface WorkforceRow {
  skill: string;
  period: string; // e.g. 2027-01
  demand_fte: number;
  supply_fte: number; // internal
  contractor_fte: number;
  succession_ready_fte?: number; // people ready to step into this skill
}

export interface WorkforceGap extends WorkforceRow {
  total_supply_fte: number;
  gap_fte: number; // positive = short
  utilisation_pct: number | null;
  contractor_share_pct: number | null;
  succession_coverage_pct: number | null; // ready successors vs internal supply
  hiring_need_fte: number; // FTE to add so demand sits at target utilisation
  status: "short" | "balanced" | "surplus" | "overloaded";
}

/** Demand vs supply per skill/period with the gap and guards named. */
export function workforceGaps(
  rows: WorkforceRow[],
  cfg: { target_utilisation_pct: number; overload_pct: number; contractor_share_cap_pct: number } = WORKFORCE_SETTINGS,
): WorkforceGap[] {
  return rows.map((r) => {
    const total = round2(r.supply_fte + r.contractor_fte);
    const gap = round2(r.demand_fte - total);
    const utilisation = total > 0 ? round2((100 * r.demand_fte) / total) : null;
    const contractorShare = total > 0 ? round2((100 * r.contractor_fte) / total) : null;
    const status: WorkforceGap["status"] =
      utilisation !== null && utilisation > cfg.overload_pct ? "overloaded"
      : gap > 0 ? "short"
      : gap < 0 ? "surplus"
      : "balanced";
    void cfg.contractor_share_cap_pct;
    const succession = r.succession_ready_fte ?? 0;
    return {
      ...r,
      succession_ready_fte: succession,
      total_supply_fte: total,
      gap_fte: gap,
      utilisation_pct: utilisation,
      contractor_share_pct: contractorShare,
      succession_coverage_pct: r.supply_fte > 0 ? round2((100 * succession) / r.supply_fte) : null,
      hiring_need_fte: hiringNeedFte(r.demand_fte, total, cfg.target_utilisation_pct),
      status,
    };
  });
}

/** Contractor share above the cap is a named breach per skill/period. */
export function contractorCapBreaches(gaps: WorkforceGap[], capPct: number = WORKFORCE_SETTINGS.contractor_share_cap_pct): string[] {
  return gaps
    .filter((g) => g.contractor_share_pct !== null && g.contractor_share_pct > capPct)
    .map((g) => `${g.skill}:${g.period}`);
}

/**
 * Hiring need to close the gap at the target utilisation: FTE to add so demand
 * sits at the target percent of supply. Zero when already at or under target.
 */
export function hiringNeedFte(demandFte: number, supplyFte: number, targetUtilisationPct: number = WORKFORCE_SETTINGS.target_utilisation_pct): number {
  if (demandFte <= 0 || targetUtilisationPct <= 0) return 0;
  const neededSupply = demandFte / (targetUtilisationPct / 100);
  return round2(Math.max(0, neededSupply - supplyFte));
}

export interface WorkforceScenario {
  name: string;
  rows: WorkforceRow[];
}

/** Scenario comparison: total shortfall and overload periods per scenario, preview only. */
export function compareScenarios(scenarios: WorkforceScenario[]): {
  name: string;
  shortfall_fte: number;
  overloaded_periods: number;
  contractor_share_pct: number | null;
}[] {
  return scenarios.map((s) => {
    const gaps = workforceGaps(s.rows);
    const totalSupply = gaps.reduce((sum, g) => sum + g.total_supply_fte, 0);
    const contractor = gaps.reduce((sum, g) => sum + g.contractor_fte, 0);
    return {
      name: s.name,
      shortfall_fte: round2(gaps.reduce((sum, g) => sum + Math.max(0, g.gap_fte), 0)),
      overloaded_periods: gaps.filter((g) => g.status === "overloaded").length,
      contractor_share_pct: totalSupply > 0 ? round2((100 * contractor) / totalSupply) : null,
    };
  });
}

/** Skill-periods whose succession bench is thinner than the floor percent of internal supply. */
export function successionThinSpots(gaps: WorkforceGap[], floorPct = 25): string[] {
  return gaps
    .filter((g) => g.supply_fte > 0 && (g.succession_coverage_pct ?? 0) < floorPct)
    .map((g) => `${g.skill}:${g.period}`);
}
