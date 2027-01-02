/**
 * Dynamic reprioritization (P1 point 23) inside the allocation carrier:
 * when funding, risk or strategy signals change, this module PROPOSES a new
 * priority order with the drivers named per item. It never applies anything:
 * every proposal carries applied:false and requires_approval:true, and the
 * decision gate refuses a silent or self-approved change. An authorized
 * human approves an explicit subset with a reason; applying the approved
 * order stays with the existing commit/resolve doors (audited there), so no
 * second priority store is created here.
 */

export interface ReprioritizationSettings {
  enabled: boolean;
  funding_weight: number;
  risk_weight: number;
  strategy_weight: number;
  /** Minimum absolute score change before an item is proposed to move. */
  min_change_score: number;
  /** A single proposal never moves an item more than this many ranks. */
  max_rank_move: number;
  labels: { en: string; ar: string };
}

export const REPRIORITIZATION_SETTINGS: ReprioritizationSettings = {
  enabled: false,
  funding_weight: 40,
  risk_weight: 35,
  strategy_weight: 25,
  min_change_score: 5,
  max_rank_move: 3,
  labels: { en: "Dynamic reprioritization", ar: "إعادة ترتيب الأولويات الديناميكية" },
};

export interface ReprioritizationItem {
  id: string;
  current_rank: number;
  current_score: number;
  /** Percent change in available funding, e.g. -20 = funding cut by a fifth. */
  funding_delta_pct: number;
  /** Change in risk exposure, -100..100; positive = risk grew. */
  risk_delta: number;
  /** Change in strategic alignment, -100..100; positive = more aligned. */
  strategy_delta: number;
}

export type ReprioritizationDriver = "funding" | "risk" | "strategy";

export interface ReprioritizationProposal {
  id: string;
  from_rank: number;
  to_rank: number;
  current_score: number;
  proposed_score: number;
  score_delta: number;
  drivers: ReprioritizationDriver[];
  requires_approval: true;
  applied: false;
}

const round2 = (v: number): number => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Weighted score change from the three named signals; funding cuts and risk growth lower priority. */
export function reprioritizationDelta(
  item: ReprioritizationItem,
  cfg: ReprioritizationSettings = REPRIORITIZATION_SETTINGS,
): { delta: number; drivers: ReprioritizationDriver[] } {
  const total = cfg.funding_weight + cfg.risk_weight + cfg.strategy_weight;
  if (total <= 0) return { delta: 0, drivers: [] };
  const parts: { driver: ReprioritizationDriver; value: number }[] = [
    { driver: "funding", value: (clamp(item.funding_delta_pct, -100, 100) * cfg.funding_weight) / total },
    { driver: "risk", value: (-clamp(item.risk_delta, -100, 100) * cfg.risk_weight) / total },
    { driver: "strategy", value: (clamp(item.strategy_delta, -100, 100) * cfg.strategy_weight) / total },
  ];
  const delta = round2(parts.reduce((sum, p) => sum + p.value, 0));
  const drivers = parts
    .filter((p) => Math.abs(p.value) >= 1)
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value))
    .map((p) => p.driver);
  return { delta, drivers };
}

/**
 * Propose a new order. Items below the change threshold keep their rank;
 * movers are capped at max_rank_move ranks per proposal so one signal swing
 * cannot silently reshuffle the whole portfolio. Preview only.
 */
export function proposeReprioritization(
  items: ReprioritizationItem[],
  cfg: ReprioritizationSettings = REPRIORITIZATION_SETTINGS,
): ReprioritizationProposal[] {
  if (!cfg.enabled) return [];
  const scored = items.map((item) => {
    const { delta, drivers } = reprioritizationDelta(item, cfg);
    return { item, delta, drivers, proposed: round2(item.current_score + delta) };
  });
  const ordered = [...scored].sort(
    (a, b) => b.proposed - a.proposed || a.item.current_rank - b.item.current_rank || a.item.id.localeCompare(b.item.id),
  );
  const proposals: ReprioritizationProposal[] = [];
  ordered.forEach((entry, index) => {
    const wantedRank = index + 1;
    const cappedRank = clamp(wantedRank, entry.item.current_rank - cfg.max_rank_move, entry.item.current_rank + cfg.max_rank_move);
    if (Math.abs(entry.delta) < cfg.min_change_score || cappedRank === entry.item.current_rank) return;
    proposals.push({
      id: entry.item.id,
      from_rank: entry.item.current_rank,
      to_rank: cappedRank,
      current_score: entry.item.current_score,
      proposed_score: entry.proposed,
      score_delta: entry.delta,
      drivers: entry.drivers,
      requires_approval: true,
      applied: false,
    });
  });
  return proposals.sort((a, b) => a.to_rank - b.to_rank || a.id.localeCompare(b.id));
}

export interface ReprioritizationDecision {
  status: "approved_pending_apply" | "rejected";
  approved_ids: string[];
  rejected_ids: string[];
  approver_id: string;
  reason: string;
  applied: false;
  next_step: "existing_commit_doors";
}

/**
 * Human approval gate: no silent reprioritization. The approver must differ
 * from the proposer, a reason is mandatory, and only ids present in the
 * proposal set can be approved. Approval itself applies nothing.
 */
export function decideReprioritization(
  proposals: ReprioritizationProposal[],
  input: { proposer_id: string; approver_id: string; reason: string; approved_ids: string[] },
): ReprioritizationDecision {
  const reason = input.reason.trim();
  if (!input.approver_id || input.approver_id === input.proposer_id) {
    throw new Error("reprioritization_requires_distinct_approver");
  }
  if (reason.length < 3) throw new Error("reprioritization_reason_required");
  const known = new Set(proposals.map((p) => p.id));
  const approved = [...new Set(input.approved_ids)].filter((id) => known.has(id));
  if (approved.length !== new Set(input.approved_ids).size) {
    throw new Error("reprioritization_unknown_item");
  }
  return {
    status: approved.length > 0 ? "approved_pending_apply" : "rejected",
    approved_ids: approved,
    rejected_ids: proposals.map((p) => p.id).filter((id) => !approved.includes(id)),
    approver_id: input.approver_id,
    reason,
    applied: false,
    next_step: "existing_commit_doors",
  };
}
