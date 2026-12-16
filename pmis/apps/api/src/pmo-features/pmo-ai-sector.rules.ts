/**
 * AI sector rules for the PMO carrier (AI-06 contracts/documents, AI-09
 * scheduling/resources/risk, AI-10 finance/procurement/contractors).
 *
 * Pure deterministic rules over objects this carrier already owns
 * (programmes, dependencies, Monte Carlo, capacity, optimization, AI
 * planning, controlled documents, delegation limits): additions, not a
 * second engine. The language model never computes numbers here; it may
 * only propose inputs. Every extracted clause and every risk signal must
 * carry a citation, every official effect needs human approval, and no
 * financial approval, purchase approval, payment or award is ever
 * automatic. All surfaces are off by default.
 */

export const PMO_AI_SECTOR_SETTINGS = {
  enabled: false,
  contracts: {
    enabled: false,
    min_confidence: 0.8,
    require_citation: true,
    require_human_review: true,
    obligation_alert_days: 30,
  },
  scheduling: {
    enabled: false,
    require_human_approval: true,
    allow_silent_plan_change: false,
  },
  risk: {
    enabled: false,
    require_cited_signals: true,
    min_signals: 1,
  },
  finance: {
    enabled: false,
    read_and_draft_only: true,
    allow_auto_financial_approval: false,
    allow_auto_payment: false,
    allow_auto_award: false,
    price_outlier_pct: 25,
    split_order_window_days: 7,
  },
  labels: {
    en: "AI contracts, scheduling, risk and finance review",
    ar: "مراجعة العقود والجدولة والمخاطر والتمويل بالذكاء الاصطناعي",
  },
} as const;

const round2 = (v: number): number => Math.round(v * 100) / 100;

// ------------------------------------------------------------------ AI-06 contracts

type ClauseKind =
  | "party" | "value" | "date" | "obligation" | "penalty" | "renewal" | "termination";

interface ClauseCitation { document_id: string; page: number; paragraph: string }

export interface ExtractedClause {
  key: string;
  kind: ClauseKind;
  value: string;
  amount?: number | null;
  date?: string | null;
  confidence: number;
  citation: ClauseCitation | null;
  status: "proposed" | "approved" | "rejected";
}

/** AI-06.01: an extraction is approvable only cited, confident and human-reviewed. */
export function clauseExtractionErrors(
  clause: ExtractedClause,
  minConfidence: number = PMO_AI_SECTOR_SETTINGS.contracts.min_confidence,
): string[] {
  const errs: string[] = [];
  if (!clause.key.trim()) errs.push("key_required");
  if (!clause.value.trim()) errs.push("value_required");
  if (!clause.citation || !clause.citation.document_id.trim()
      || clause.citation.page < 1 || !clause.citation.paragraph.trim()) {
    errs.push("citation_required");
  }
  if (!(clause.confidence >= 0 && clause.confidence <= 1)) errs.push("confidence_out_of_range");
  else if (clause.confidence < minConfidence) errs.push("confidence_below_threshold");
  if ((clause.kind === "value" || clause.kind === "penalty")
      && (clause.amount === null || clause.amount === undefined || !(clause.amount >= 0))) {
    errs.push("amount_required");
  }
  if (clause.kind === "date" && (!clause.date || Number.isNaN(Date.parse(clause.date)))) {
    errs.push("date_required");
  }
  return errs;
}

/** AI-06.02: deterministic diff between two contract/document versions, by clause key. */
export function compareClauseVersions(before: ExtractedClause[], after: ExtractedClause[]): {
  added: string[];
  removed: string[];
  changed: { key: string; fields: string[] }[];
} {
  const b = new Map(before.map((c) => [c.key, c]));
  const a = new Map(after.map((c) => [c.key, c]));
  const added = [...a.keys()].filter((k) => !b.has(k)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const removed = [...b.keys()].filter((k) => !a.has(k)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const changed: { key: string; fields: string[] }[] = [];
  for (const key of [...a.keys()].filter((k) => b.has(k)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    const fields: string[] = [];
    const x = b.get(key)!;
    const y = a.get(key)!;
    if (x.value !== y.value) fields.push("value");
    if ((x.amount ?? null) !== (y.amount ?? null)) fields.push("amount");
    if ((x.date ?? null) !== (y.date ?? null)) fields.push("date");
    if (x.kind !== y.kind) fields.push("kind");
    if (fields.length) changed.push({ key, fields });
  }
  return { added, removed, changed };
}

/** AI-06: contradictions inside one extraction set; each finding names its clauses. */
export function clauseContradictions(clauses: ExtractedClause[]): { code: string; keys: string[] }[] {
  const out: { code: string; keys: string[] }[] = [];
  const byKey = new Map<string, ExtractedClause[]>();
  for (const c of clauses) byKey.set(c.key, [...(byKey.get(c.key) ?? []), c]);
  for (const [key, group] of [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    const values = new Set(group.map((c) => `${c.value}|${c.amount ?? ""}|${c.date ?? ""}`));
    if (group.length > 1 && values.size > 1) out.push({ code: "conflicting_values", keys: [key] });
  }
  const start = clauses.find((c) => c.key === "start_date" && c.date);
  const end = clauses.find((c) => c.key === "end_date" && c.date);
  if (start && end && Date.parse(end.date!) < Date.parse(start.date!)) {
    out.push({ code: "end_before_start", keys: ["start_date", "end_date"] });
  }
  const value = clauses.find((c) => c.kind === "value" && c.amount != null);
  const penalty = clauses.find((c) => c.kind === "penalty" && c.amount != null);
  if (value && penalty && penalty.amount! > value.amount!) {
    out.push({ code: "penalty_exceeds_value", keys: [value.key, penalty.key] });
  }
  return out;
}

/** AI-06.03: obligation alerts only from human-approved extractions (AT-AI-06.04). */
export function obligationAlertsDue(
  clauses: ExtractedClause[],
  nowIso: string,
  withinDays: number = PMO_AI_SECTOR_SETTINGS.contracts.obligation_alert_days,
): { key: string; date: string; days_left: number }[] {
  const now = Date.parse(nowIso);
  return clauses
    .filter((c) => c.status === "approved" && c.date && clauseExtractionErrors(c).length === 0)
    .map((c) => ({
      key: c.key,
      date: c.date!,
      days_left: Math.floor((Date.parse(c.date!) - now) / 86400000),
    }))
    .filter((x) => x.days_left >= 0 && x.days_left <= withinDays)
    .sort((x, y) => x.days_left - y.days_left || x.key.localeCompare(y.key));
}

// ------------------------------------------------------------------ AI-09 scheduling

export interface ScheduleTask {
  id: string;
  start_day: number;
  duration_days: number;
  resource_id?: string | null;
  required_skill?: string | null;
}
export interface ScheduleDependency { from: string; to: string; lag_days?: number }

/** AI-09.01: every declared constraint is checked; one breach fails the proposal. */
export function scheduleConstraintBreaches(
  tasks: ScheduleTask[],
  dependencies: ScheduleDependency[],
  blackoutDays: number[] = [],
): { code: string; task_id: string; detail: string }[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const out: { code: string; task_id: string; detail: string }[] = [];
  for (const t of tasks) {
    if (t.duration_days < 0) out.push({ code: "negative_duration", task_id: t.id, detail: "duration" });
    for (let d = t.start_day; d < t.start_day + t.duration_days; d++) {
      if (blackoutDays.includes(d)) {
        out.push({ code: "blackout_day", task_id: t.id, detail: String(d) });
        break;
      }
    }
  }
  for (const dep of dependencies) {
    const from = byId.get(dep.from);
    const to = byId.get(dep.to);
    if (!from || !to) {
      out.push({ code: "unknown_dependency", task_id: dep.to, detail: dep.from });
      continue;
    }
    const earliest = from.start_day + from.duration_days + (dep.lag_days ?? 0);
    if (to.start_day < earliest) {
      out.push({ code: "dependency_breach", task_id: dep.to, detail: dep.from });
    }
  }
  return out;
}

/** Longest path (critical path length in days) over the dependency graph; cycles cut. */
export function criticalPathDays(tasks: ScheduleTask[], dependencies: ScheduleDependency[]): number {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const preds = new Map<string, string[]>();
  for (const d of dependencies) preds.set(d.to, [...(preds.get(d.to) ?? []), d.from]);
  const memo = new Map<string, number>();
  const visit = (id: string, seen: Set<string>): number => {
    if (memo.has(id)) return memo.get(id)!;
    if (seen.has(id) || !byId.has(id)) return 0;
    seen.add(id);
    const base = Math.max(0, ...(preds.get(id) ?? []).map((p) => visit(p, seen)));
    seen.delete(id);
    const total = base + byId.get(id)!.duration_days;
    memo.set(id, total);
    return total;
  };
  return Math.max(0, ...tasks.map((t) => visit(t.id, new Set())));
}

/** AI-09.02: what-if delay on a copy; the approved plan object is never mutated. */
export function whatIfDelay(
  tasks: ScheduleTask[],
  dependencies: ScheduleDependency[],
  taskId: string,
  extraDays: number,
): { baseline_days: number; scenario_days: number; delta_days: number; mutated: false } {
  const baseline = criticalPathDays(tasks, dependencies);
  const scenarioTasks = tasks.map((t) =>
    t.id === taskId ? { ...t, duration_days: t.duration_days + Math.max(0, extraDays) } : { ...t });
  const scenario = criticalPathDays(scenarioTasks, dependencies);
  return { baseline_days: baseline, scenario_days: scenario, delta_days: scenario - baseline, mutated: false };
}

export interface ResourcePool { id: string; capacity: number; skills: string[] }

/** AI-09.03: overload and missing-skill conflicts, named per resource/task. */
export function resourceConflicts(
  tasks: ScheduleTask[],
  pools: ResourcePool[],
): { code: string; resource_id: string; task_id?: string }[] {
  const out: { code: string; resource_id: string; task_id?: string }[] = [];
  for (const pool of pools) {
    const mine = tasks.filter((t) => t.resource_id === pool.id);
    const days = new Set<number>();
    for (const t of mine) for (let d = t.start_day; d < t.start_day + t.duration_days; d++) days.add(d);
    for (const day of [...days].sort((x, y) => x - y)) {
      const concurrent = mine.filter((t) => day >= t.start_day && day < t.start_day + t.duration_days);
      if (concurrent.length > pool.capacity) {
        out.push({ code: "overload", resource_id: pool.id });
        break;
      }
    }
    for (const t of mine) {
      if (t.required_skill && !pool.skills.includes(t.required_skill)) {
        out.push({ code: "skill_gap", resource_id: pool.id, task_id: t.id });
      }
    }
  }
  return out;
}

export interface RiskSignal { code: string; record_id: string; weight: number }

/**
 * AI-09.04: early warning only from cited signals (AT-AI-09.03: no signal,
 * no invented risk). Probability/impact are ranges, never false precision.
 */
export function riskEarlyWarning(signals: RiskSignal[]): {
  level: "none" | "watch" | "warning" | "critical";
  cited_signals: string[];
  probability_range: [number, number] | null;
  requires_human_approval: true;
} {
  const cited = signals.filter((s) => s.record_id.trim() && s.weight > 0);
  if (!cited.length) {
    return { level: "none", cited_signals: [], probability_range: null, requires_human_approval: true };
  }
  const score = cited.reduce((s, x) => s + x.weight, 0);
  const level = score >= 6 ? "critical" : score >= 3 ? "warning" : "watch";
  const mid = Math.min(0.9, 0.2 + score * 0.1);
  return {
    level,
    cited_signals: cited.map((s) => s.code).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    probability_range: [round2(Math.max(0, mid - 0.15)), round2(Math.min(1, mid + 0.15))],
    requires_human_approval: true,
  };
}

/** Root-cause hypotheses ranked by cited evidence; always labelled hypothesis. */
export function rootCauseHypotheses(
  causes: { code: string; evidence_record_ids: string[] }[],
): { code: string; evidence_count: number; kind: "hypothesis" }[] {
  return causes
    .filter((c) => c.evidence_record_ids.length > 0)
    .map((c) => ({ code: c.code, evidence_count: c.evidence_record_ids.length, kind: "hypothesis" as const }))
    .sort((x, y) => y.evidence_count - x.evidence_count || x.code.localeCompare(y.code));
}

// ------------------------------------------------------------------ AI-10 finance

/** AI-10.01: budget vs actual variance, deterministic and cited by inputs. */
export function budgetVariance(budget: number, actual: number): {
  variance: number; variance_pct: number | null; over_budget: boolean;
} {
  return {
    variance: round2(actual - budget),
    variance_pct: budget !== 0 ? round2((100 * (actual - budget)) / Math.abs(budget)) : null,
    over_budget: actual > budget,
  };
}

export interface ThreeWayDoc { id: string; amount: number; quantity: number }

/** AI-10.02: three-way match proposal only; never approves or pays. */
export function threeWayMatch(
  order: ThreeWayDoc | null,
  receipt: ThreeWayDoc | null,
  invoice: ThreeWayDoc | null,
  tolerancePct = 0,
): { matched: boolean; differences: string[]; auto_approved: false; auto_paid: false } {
  const differences: string[] = [];
  if (!order) differences.push("order_missing");
  if (!receipt) differences.push("receipt_missing");
  if (!invoice) differences.push("invoice_missing");
  if (order && receipt && invoice) {
    const within = (x: number, y: number) =>
      Math.abs(x - y) <= (Math.abs(y) * tolerancePct) / 100;
    if (!within(invoice.amount, order.amount)) differences.push("invoice_amount_differs");
    if (!within(receipt.quantity, order.quantity)) differences.push("receipt_quantity_differs");
    if (!within(invoice.quantity, receipt.quantity)) differences.push("invoice_quantity_differs");
  }
  return { matched: differences.length === 0, differences, auto_approved: false, auto_paid: false };
}

export interface InvoiceRef { id: string; supplier_id: string; number: string; amount: number; date: string }

/** AI-10.02/04: duplicate invoices and split-order / price anomalies as review signals. */
export function procurementAnomalies(
  invoices: InvoiceRef[],
  cfgInput?: { price_outlier_pct: number; split_order_window_days: number; approval_threshold: number },
): { code: string; invoice_ids: string[] }[] {
  const cfg = cfgInput ?? {
    price_outlier_pct: PMO_AI_SECTOR_SETTINGS.finance.price_outlier_pct,
    split_order_window_days: PMO_AI_SECTOR_SETTINGS.finance.split_order_window_days,
    approval_threshold: Number.POSITIVE_INFINITY,
  };
  const out: { code: string; invoice_ids: string[] }[] = [];
  const seen = new Map<string, InvoiceRef[]>();
  for (const inv of invoices) {
    const k = `${inv.supplier_id}|${inv.number.trim().toLowerCase()}`;
    seen.set(k, [...(seen.get(k) ?? []), inv]);
  }
  for (const group of seen.values()) {
    if (group.length > 1) out.push({ code: "duplicate_invoice", invoice_ids: group.map((i) => i.id).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) });
  }
  const amounts = invoices.map((i) => i.amount).sort((x, y) => x - y);
  const median = amounts.length ? amounts[Math.floor(amounts.length / 2)]! : 0;
  if (median > 0) {
    for (const inv of invoices) {
      if (inv.amount > median * (1 + cfg.price_outlier_pct / 100)) {
        out.push({ code: "price_out_of_range", invoice_ids: [inv.id] });
      }
    }
  }
  const bySupplier = new Map<string, InvoiceRef[]>();
  for (const inv of invoices) bySupplier.set(inv.supplier_id, [...(bySupplier.get(inv.supplier_id) ?? []), inv]);
  for (const group of bySupplier.values()) {
    const small = group.filter((i) => i.amount < cfg.approval_threshold);
    const total = small.reduce((s, i) => s + i.amount, 0);
    if (small.length > 1 && total >= cfg.approval_threshold) {
      const times = small.map((i) => Date.parse(i.date)).sort((x, y) => x - y);
      if (times[times.length - 1]! - times[0]! <= cfg.split_order_window_days * 86400000) {
        out.push({ code: "possible_split_order", invoice_ids: small.map((i) => i.id).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) });
      }
    }
  }
  return out;
}

export interface Bid { bidder_id: string; price: number; quality_score: number; delivery_days: number }

/**
 * Bid comparison: weighted, explainable ranking as a recommendation only.
 * Award stays a human decision (auto_awarded is always false).
 */
export function compareBids(
  bids: Bid[],
  weightsInput?: { price: number; quality: number; delivery: number },
): { bidder_id: string; score: number; auto_awarded: false }[] {
  const weights = weightsInput ?? { price: 50, quality: 30, delivery: 20 };
  if (!bids.length) return [];
  const minPrice = Math.min(...bids.map((b) => b.price));
  const minDays = Math.min(...bids.map((b) => b.delivery_days));
  const totalWeight = weights.price + weights.quality + weights.delivery || 1;
  return bids
    .map((b) => ({
      bidder_id: b.bidder_id,
      auto_awarded: false as const,
      score: round2(
        (weights.price * (b.price > 0 ? minPrice / b.price : 0)
          + weights.quality * (Math.min(100, Math.max(0, b.quality_score)) / 100)
          + weights.delivery * (b.delivery_days > 0 ? minDays / b.delivery_days : 0))
        * (100 / totalWeight),
      ),
    }))
    .sort((x, y) => y.score - x.score || x.bidder_id.localeCompare(y.bidder_id));
}

/** AI-10.03: contractor scorecard with versioned metric definitions and drill-down ids. */
export function contractorScorecard(input: {
  contractor_id: string;
  metric_definition_version: string;
  qc_pass: number;
  qc_total: number;
  on_time: number;
  milestones: number;
  documents_complete: number;
  documents_required: number;
  record_ids: string[];
}): {
  contractor_id: string;
  metric_definition_version: string;
  quality_pct: number | null;
  on_time_pct: number | null;
  documents_pct: number | null;
  drill_down_record_ids: string[];
  hidden_ranking: false;
} {
  const pct = (n: number, d: number) => (d > 0 ? round2((100 * n) / d) : null);
  return {
    contractor_id: input.contractor_id,
    metric_definition_version: input.metric_definition_version,
    quality_pct: pct(input.qc_pass, input.qc_total),
    on_time_pct: pct(input.on_time, input.milestones),
    documents_pct: pct(input.documents_complete, input.documents_required),
    drill_down_record_ids: [...input.record_ids],
    hidden_ranking: false,
  };
}
