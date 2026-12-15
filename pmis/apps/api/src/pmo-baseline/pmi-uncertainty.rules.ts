/**
 * PMI uncertainty simulation (topic 12, migration 12113): three-point
 * (PERT) estimates, seeded Monte Carlo over schedule/cost drivers,
 * sensitivity ranking and contingency at a confidence level — a dry
 * consumer of the baseline/scenario identity and tolerance settings in
 * this carrier. It never writes a baseline, a forecast or a change: the
 * result carries the baseline reference it read and `baseline_changed:
 * false`, and turning a simulation into a change stays with the existing
 * change/tolerance decision doors. Scheduling/change context arrives by
 * reference (task/stage/change ids from their owners), never as a
 * parallel schedule store. Off by default; settings stored
 * (`pmo.pmi_uncertainty`).
 */

export interface PmiUncertaintySettings {
  enabled: boolean;
  default_iterations: number;
  max_iterations: number;
  max_drivers: number;
  /** Confidence levels reported, e.g. [50, 80, 90]. */
  confidence_levels: number[];
  default_confidence: number;
  distribution: 'triangular' | 'beta_pert';
  sensitivity_enabled: boolean;
  ask_context_enabled: boolean;
  mobile_enabled: boolean;
  notify_on_breach: boolean;
}
export const PMI_UNCERTAINTY_DEFAULTS: PmiUncertaintySettings = {
  enabled: false,
  default_iterations: 2000,
  max_iterations: 20000,
  max_drivers: 200,
  confidence_levels: [50, 80, 90],
  default_confidence: 80,
  distribution: 'beta_pert',
  sensitivity_enabled: true,
  ask_context_enabled: false,
  mobile_enabled: false,
  notify_on_breach: false,
};
export function pmiUncertaintySettings(raw: unknown): PmiUncertaintySettings {
  const r = (raw ?? {}) as Partial<PmiUncertaintySettings>;
  const int = (v: unknown, dflt: number, lo: number, hi: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.trunc(v))) : dflt;
  const levels = Array.isArray(r.confidence_levels)
    ? [...new Set(r.confidence_levels.filter((x): x is number => typeof x === 'number' && x > 0 && x < 100))].sort((a, b) => a - b)
    : [];
  return {
    enabled: r.enabled === true,
    default_iterations: int(r.default_iterations, 2000, 100, 20000),
    max_iterations: int(r.max_iterations, 20000, 100, 100000),
    max_drivers: int(r.max_drivers, 200, 1, 1000),
    confidence_levels: levels.length ? levels : [50, 80, 90],
    default_confidence: int(r.default_confidence, 80, 1, 99),
    distribution: r.distribution === 'triangular' ? 'triangular' : 'beta_pert',
    sensitivity_enabled: r.sensitivity_enabled !== false,
    ask_context_enabled: r.ask_context_enabled === true,
    mobile_enabled: r.mobile_enabled === true,
    notify_on_breach: r.notify_on_breach === true,
  };
}

export interface UncertaintyDriver {
  id: string;
  label: string;
  kind: 'duration_days' | 'cost';
  optimistic: number;
  most_likely: number;
  pessimistic: number;
  /** References to the owning schedule/change/risk records. */
  task_ref?: string;
  stage_ref?: string;
  change_ref?: string;
  risk_ref?: string;
  /** Correlation group: drivers in one group share a common shock. */
  correlation_group?: string;
}
export interface UncertaintyInput {
  baseline_ref: string;
  scenario_ref?: string;
  unit: string;
  drivers: UncertaintyDriver[];
  iterations?: number;
  seed?: number;
  confidence?: number;
  /** The committed target the simulation is judged against, if any. */
  target?: number;
}
export interface UncertaintyResult {
  dry_run: true;
  baseline_ref: string;
  scenario_ref: string | null;
  baseline_changed: false;
  unit: string;
  iterations: number;
  seed: number;
  distribution: string;
  pert: { expected: number; sigma: number };
  percentiles: Record<string, number>;
  confidence: number;
  value_at_confidence: number;
  contingency: number;
  target: number | null;
  probability_within_target: number | null;
  sensitivity: Array<{ driver_id: string; label: string; correlation: number; swing: number }>;
  problems: string[];
  ask_context: { enabled: boolean; context_ref: string };
  mobile: { enabled: boolean };
  notify_on_breach: boolean;
}

/** Deterministic PRNG (mulberry32): same seed, same simulation. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleTriangular(rnd: () => number, o: number, m: number, p: number): number {
  if (p === o) return o;
  const u = rnd();
  const c = (m - o) / (p - o);
  return u < c ? o + Math.sqrt(u * (p - o) * (m - o)) : p - Math.sqrt((1 - u) * (p - o) * (p - m));
}
/** Beta-PERT via the standard alpha/beta shape and a gamma-ratio beta sample. */
function sampleBetaPert(rnd: () => number, o: number, m: number, p: number): number {
  if (p === o) return o;
  const alpha = 1 + 4 * ((m - o) / (p - o));
  const beta = 1 + 4 * ((p - m) / (p - o));
  const gamma = (shape: number): number => {
    // Marsaglia–Tsang; shape >= 1 here by construction.
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x = 0;
      let v = 0;
      do {
        const u1 = Math.max(rnd(), 1e-12);
        const u2 = rnd();
        x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = rnd();
      if (u < 1 - 0.0331 * x * x * x * x) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };
  const x = gamma(alpha);
  const y = gamma(beta);
  return o + (p - o) * (x / (x + y));
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Run the dry simulation. Drivers are summed (a schedule path or a cost
 * stack); a correlation group shares one shock quantile across its
 * drivers. Nothing is persisted and the baseline is never touched.
 */
export function simulateUncertainty(cfg: PmiUncertaintySettings, input: UncertaintyInput): UncertaintyResult {
  const problems: string[] = [];
  if (!cfg.enabled) problems.push('pmi_uncertainty_disabled');
  if (!input.baseline_ref?.trim()) problems.push('baseline_ref_required');
  if (!input.drivers?.length) problems.push('drivers_required');
  if ((input.drivers?.length ?? 0) > cfg.max_drivers) problems.push('too_many_drivers');
  for (const d of input.drivers ?? []) {
    if (!(d.optimistic <= d.most_likely && d.most_likely <= d.pessimistic)) {
      problems.push(`driver_order_invalid:${d.id}`);
    }
    if (![d.optimistic, d.most_likely, d.pessimistic].every(Number.isFinite)) {
      problems.push(`driver_value_invalid:${d.id}`);
    }
  }
  const iterations = Math.min(
    Math.max(100, Math.trunc(input.iterations ?? cfg.default_iterations)),
    cfg.max_iterations,
  );
  const seed = Math.trunc(input.seed ?? 42);
  const confidence = Math.min(99, Math.max(1, input.confidence ?? cfg.default_confidence));
  const drivers = input.drivers ?? [];
  const pertExpected = drivers.reduce((s, d) => s + (d.optimistic + 4 * d.most_likely + d.pessimistic) / 6, 0);
  const pertSigma = Math.sqrt(drivers.reduce((s, d) => s + ((d.pessimistic - d.optimistic) / 6) ** 2, 0));

  const totals: number[] = [];
  const perDriver: number[][] = drivers.map(() => []);
  if (problems.length === 0) {
    const rnd = seededRandom(seed);
    const sample = cfg.distribution === 'triangular' ? sampleTriangular : sampleBetaPert;
    for (let i = 0; i < iterations; i++) {
      const groupShock = new Map<string, number>();
      let total = 0;
      drivers.forEach((d, idx) => {
        let v: number;
        if (d.correlation_group) {
          // One shared quantile per group per iteration, mapped through the
          // driver's own triangular inverse — a common-cause shock.
          if (!groupShock.has(d.correlation_group)) groupShock.set(d.correlation_group, rnd());
          const u = groupShock.get(d.correlation_group)!;
          v = sampleTriangular(() => u, d.optimistic, d.most_likely, d.pessimistic);
        } else {
          v = sample(rnd, d.optimistic, d.most_likely, d.pessimistic);
        }
        perDriver[idx]!.push(v);
        total += v;
      });
      totals.push(total);
    }
  }
  const sorted = [...totals].sort((a, b) => a - b);
  const pct = (level: number) => sorted.length
    ? sorted[Math.min(sorted.length - 1, Math.floor((level / 100) * sorted.length))]!
    : pertExpected;
  const percentiles: Record<string, number> = {};
  for (const level of cfg.confidence_levels) percentiles[`p${level}`] = round(pct(level));
  const valueAtConfidence = pct(confidence);

  const sensitivity = cfg.sensitivity_enabled && totals.length
    ? drivers.map((d, idx) => {
        const xs = perDriver[idx]!;
        const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
        const my = totals.reduce((s, v) => s + v, 0) / totals.length;
        let cov = 0; let vx = 0; let vy = 0;
        for (let i = 0; i < xs.length; i++) {
          cov += (xs[i]! - mx) * (totals[i]! - my);
          vx += (xs[i]! - mx) ** 2;
          vy += (totals[i]! - my) ** 2;
        }
        return {
          driver_id: d.id, label: d.label,
          correlation: round(vx && vy ? cov / Math.sqrt(vx * vy) : 0),
          swing: round(d.pessimistic - d.optimistic),
        };
      }).sort((a, b) => Math.abs(b.correlation) - Math.abs(a.correlation))
    : [];

  return {
    dry_run: true,
    baseline_ref: input.baseline_ref,
    scenario_ref: input.scenario_ref ?? null,
    baseline_changed: false,
    unit: input.unit,
    iterations,
    seed,
    distribution: cfg.distribution,
    pert: { expected: round(pertExpected), sigma: round(pertSigma) },
    percentiles,
    confidence,
    value_at_confidence: round(valueAtConfidence),
    contingency: round(Math.max(0, valueAtConfidence - pertExpected)),
    target: input.target ?? null,
    probability_within_target: input.target !== undefined && totals.length
      ? round(totals.filter((t) => t <= input.target!).length / totals.length)
      : null,
    sensitivity,
    problems,
    ask_context: { enabled: cfg.ask_context_enabled, context_ref: `${input.baseline_ref}:${seed}` },
    mobile: { enabled: cfg.mobile_enabled },
    notify_on_breach: cfg.notify_on_breach,
  };
}
