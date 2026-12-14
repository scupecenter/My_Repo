/**
 * Unified data/input/output QC (AI-04). Deterministic and pure: no model, no database, no writes.
 * Findings carry a severity (blocker | warning | note). A blocker quarantines the record: it must not
 * enter official outputs and it is never finally approved automatically; a person decides, and any
 * correction goes through the governed write proposal path (diff, preview, approval, audit, rollback).
 * Everything is off by default through ai.config.write.qc (migration 12102).
 */
export type QcSeverity = "blocker" | "warning" | "note";
export interface QcFinding { record_id: string; rule: string; severity: QcSeverity; detail: string }
export interface QcRecord { id: string; fields: Record<string, unknown>; evidence?: string[]; updated_at?: string }
export interface QcConfig {
  enabled: boolean;
  required_fields: string[];
  duplicate_keys: string[];
  numeric_ranges: Record<string, { min?: number; max?: number }>;
  sum_checks: { total: string; parts: string[]; tolerance?: number }[];
  date_pairs: { start: string; end: string }[];
  evidence_required: boolean;
  max_age_hours: number | null;
  anomaly_z: number;
  quarantine_on_blocker: boolean;
}
export const QC_DEFAULTS: QcConfig = {
  enabled: false, required_fields: [], duplicate_keys: [], numeric_ranges: {}, sum_checks: [],
  date_pairs: [{ start: "starts_at", end: "ends_at" }], evidence_required: true,
  max_age_hours: null, anomaly_z: 3.5, quarantine_on_blocker: true,
};
export interface QcResult {
  enabled: boolean;
  decision: "pass" | "review" | "blocked";
  findings: QcFinding[];
  counts: Record<QcSeverity, number>;
  quarantined: string[];
  /** Critical (blocker) results are never finally approved automatically. */
  auto_final_approval: false;
  human_decision_required: boolean;
  records_checked: number;
}
const empty = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function evaluateQc(records: QcRecord[], cfg: Partial<QcConfig> = {}, now: Date = new Date()): QcResult {
  const c: QcConfig = { ...QC_DEFAULTS, ...cfg };
  const findings: QcFinding[] = [];
  const add = (record_id: string, rule: string, severity: QcSeverity, detail: string) => findings.push({ record_id, rule, severity, detail });
  // Duplicate ids and duplicate business keys.
  const seenId = new Map<string, number>();
  const seenKey = new Map<string, string>();
  for (const r of records) {
    seenId.set(r.id, (seenId.get(r.id) ?? 0) + 1);
    if (c.duplicate_keys.length > 0 && c.duplicate_keys.every((k) => !empty(r.fields[k]))) {
      const tuple = c.duplicate_keys.map((k) => String(r.fields[k])).join("");
      const first = seenKey.get(tuple);
      if (first !== undefined && first !== r.id) add(r.id, "duplicate", "blocker", `same ${c.duplicate_keys.join("+")} as record ${first}`);
      else seenKey.set(tuple, r.id);
    }
  }
  for (const [id, n] of seenId) if (n > 1) add(id, "duplicate_id", "blocker", `record id appears ${n} times`);
  // Numeric anomaly baseline per ranged/observed numeric field (z-score, only with enough points).
  const numericFields = new Set<string>([...Object.keys(c.numeric_ranges), ...c.sum_checks.flatMap((s) => [s.total, ...s.parts])]);
  const stats = new Map<string, { mean: number; sd: number; n: number }>();
  for (const f of numericFields) {
    const vals = records.map((r) => num(r.fields[f])).filter((v): v is number => v !== null);
    if (vals.length >= 5) {
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / vals.length);
      if (sd > 0) stats.set(f, { mean, sd, n: vals.length });
    }
  }
  for (const r of records) {
    for (const f of c.required_fields) if (empty(r.fields[f])) add(r.id, "completeness", "blocker", `required field ${f} is missing`);
    if (c.evidence_required && (!r.evidence || r.evidence.length === 0)) add(r.id, "evidence", "blocker", "no evidence reference attached");
    for (const p of c.date_pairs) {
      const s = r.fields[p.start], e = r.fields[p.end];
      if (typeof s === "string" && typeof e === "string" && !Number.isNaN(Date.parse(s)) && !Number.isNaN(Date.parse(e)) && Date.parse(e) < Date.parse(s)) {
        add(r.id, "contradiction", "blocker", `${p.end} is before ${p.start}`);
      }
    }
    for (const s of c.sum_checks) {
      const total = num(r.fields[s.total]);
      const parts = s.parts.map((p) => num(r.fields[p]));
      if (total !== null && parts.every((v) => v !== null)) {
        const sum = parts.reduce((a, b) => a + (b as number), 0);
        if (Math.abs(total - sum) > (s.tolerance ?? 0.005)) add(r.id, "contradiction", "blocker", `${s.total}=${total} does not reconcile with ${s.parts.join("+")}=${sum}`);
      } else if (total !== null) add(r.id, "completeness", "warning", `${s.total} present but a part of ${s.parts.join("+")} is missing or not numeric`);
    }
    for (const [f, range] of Object.entries(c.numeric_ranges)) {
      const v = num(r.fields[f]);
      if (v === null) { if (!empty(r.fields[f])) add(r.id, "format", "warning", `${f} is not numeric`); continue; }
      if ((range.min !== undefined && v < range.min) || (range.max !== undefined && v > range.max)) {
        add(r.id, "range", "blocker", `${f}=${v} is outside ${range.min ?? "-inf"}..${range.max ?? "inf"}`);
      }
    }
    for (const [f, st] of stats) {
      const v = num(r.fields[f]);
      if (v !== null && Math.abs(v - st.mean) / st.sd > c.anomaly_z) {
        add(r.id, "anomaly", "warning", `${f}=${v} is an outlier (mean ${Math.round(st.mean * 100) / 100}, z>${c.anomaly_z}); review, never auto-delete`);
      }
    }
    if (c.max_age_hours !== null && r.updated_at && !Number.isNaN(Date.parse(r.updated_at))) {
      const ageH = (now.getTime() - Date.parse(r.updated_at)) / 3_600_000;
      if (ageH > c.max_age_hours) add(r.id, "freshness", "warning", `data is ${Math.floor(ageH)}h old, over the ${c.max_age_hours}h limit; label it with its as-of time`);
    }
  }
  const counts: Record<QcSeverity, number> = { blocker: 0, warning: 0, note: 0 };
  for (const f of findings) counts[f.severity] += 1;
  const quarantined = c.quarantine_on_blocker ? [...new Set(findings.filter((f) => f.severity === "blocker").map((f) => f.record_id))] : [];
  return {
    enabled: c.enabled,
    decision: counts.blocker > 0 ? "blocked" : counts.warning > 0 ? "review" : "pass",
    findings, counts, quarantined,
    auto_final_approval: false,
    human_decision_required: counts.blocker > 0 || counts.warning > 0,
    records_checked: records.length,
  };
}

/** Output QC: a total must reconcile with its parts and every number must carry a citation. */
export function evaluateOutputQc(input: { total: number; parts: number[]; numbers: { value: number; citation?: string }[]; tolerance?: number }): QcResult {
  const findings: QcFinding[] = [];
  const sum = input.parts.reduce((a, b) => a + b, 0);
  if (Math.abs(input.total - sum) > (input.tolerance ?? 0.005)) {
    findings.push({ record_id: "output", rule: "reconciliation", severity: "blocker", detail: `total ${input.total} does not reconcile with parts sum ${sum}` });
  }
  input.numbers.forEach((n, i) => {
    if (!n.citation) findings.push({ record_id: "output", rule: "evidence", severity: "blocker", detail: `number #${i + 1} (${n.value}) has no citation and must not be shown` });
  });
  const counts: Record<QcSeverity, number> = { blocker: findings.length, warning: 0, note: 0 };
  return {
    enabled: true, decision: findings.length ? "blocked" : "pass", findings, counts,
    quarantined: findings.length ? ["output"] : [], auto_final_approval: false,
    human_decision_required: findings.length > 0, records_checked: 1,
  };
}
