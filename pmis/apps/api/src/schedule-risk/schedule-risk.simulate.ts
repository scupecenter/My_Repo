/**
 * FT2-14: Monte Carlo schedule risk. A pure module (no database, no clock): the service reads the open tasks and their predecessor links and
 * hands them here. Each remaining task gets a triangular duration (optimistic, most likely, pessimistic, in working days); a forward pass over the
 * predecessor links gives the finish of the whole site in each run. The runs give the finish percentiles, the chance of meeting a target and the
 * criticality index of every task (the share of runs in which the task sat on the longest path). A seeded generator keeps the answer stable.
 */

export interface RiskTask {
  id: string;
  /** most likely remaining working days (0 for a gate or a milestone) */
  days: number;
  /** ids of the predecessors that are still open; a predecessor that is approved or not applicable is left out by the caller */
  preds: string[];
}

export interface RiskSettings {
  iterations: number;
  /** optimistic duration as a percent of the most likely one (1 to 100) */
  optimisticPct: number;
  /** pessimistic duration as a percent of the most likely one (100 or more) */
  pessimisticPct: number;
  seed: number;
}

export interface RiskResult {
  iterations: number;
  /** working days from today to the finish, at each percentile asked, sorted by percentile */
  finish_wd: Record<string, number>;
  mean_wd: number;
  min_wd: number;
  max_wd: number;
  /** the histogram of the finish: `bins` buckets from min to max, with the count of runs in each */
  histogram: { from_wd: number; to_wd: number; count: number }[];
  /** a task id with its criticality in percent (0 to 100), highest first */
  criticality: { task_id: string; pct: number }[];
  /** the longest path with the most likely durations (the deterministic schedule) */
  most_likely_wd: number;
  /** `finish_wd` values of every run, sorted (kept so the caller can price a target) */
  sorted: Float64Array;
}

/** A small seeded generator (mulberry32): the same seed gives the same runs. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A stable 32 bit seed from a text (a site id), so the same site always gets the same runs. */
export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** One draw from the triangular distribution on [lo, hi] with the mode `m`. */
export function triangular(u: number, lo: number, m: number, hi: number): number {
  if (hi <= lo) return m;
  const f = (m - lo) / (hi - lo);
  return u < f ? lo + Math.sqrt(u * (hi - lo) * (m - lo)) : hi - Math.sqrt((1 - u) * (hi - lo) * (hi - m));
}

/** The tasks in an order where every predecessor comes first. Links to an unknown id are ignored. A cycle (the database forbids one) drops its members. */
export function topoOrder(tasks: RiskTask[]): RiskTask[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const indeg = new Map<string, number>();
  const next = new Map<string, string[]>();
  for (const t of tasks) {
    const ps = t.preds.filter((p) => byId.has(p) && p !== t.id);
    indeg.set(t.id, ps.length);
    for (const p of ps) next.set(p, [...(next.get(p) ?? []), t.id]);
  }
  const queue = tasks.filter((t) => indeg.get(t.id) === 0).map((t) => t.id);
  const out: RiskTask[] = [];
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]!;
    out.push(byId.get(id)!);
    for (const n of next.get(id) ?? []) {
      const d = (indeg.get(n) ?? 0) - 1;
      indeg.set(n, d);
      if (d === 0) queue.push(n);
    }
  }
  return out;
}

/** The value at percentile `p` (0 to 100) of a sorted array (nearest rank). */
export function percentile(sorted: ArrayLike<number>, p: number): number {
  if (sorted.length === 0) return 0;
  const k = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[k]!;
}

/** The share of runs that finish in `days` working days or sooner, in percent (one decimal). */
export function chanceWithin(sorted: ArrayLike<number>, days: number): number {
  if (sorted.length === 0) return 0;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid]! <= days + 1e-9) lo = mid + 1;
    else hi = mid;
  }
  return Math.round((lo / sorted.length) * 1000) / 10;
}

export function simulate(input: RiskTask[], s: RiskSettings, percentiles: number[] = [50, 80, 90], bins = 12): RiskResult {
  const tasks = topoOrder(input);
  const n = tasks.length;
  const idx = new Map(tasks.map((t, i) => [t.id, i]));
  const preds = tasks.map((t) => t.preds.map((p) => idx.get(p)).filter((x): x is number => x !== undefined && x !== idx.get(t.id)));
  const iterations = Math.max(1, Math.floor(s.iterations));
  const lo = Math.min(100, Math.max(1, s.optimisticPct)) / 100;
  const hi = Math.max(100, s.pessimisticPct) / 100;
  const rand = rng(s.seed);
  const crit = new Float64Array(n);
  const finishes = new Float64Array(iterations);
  const fin = new Float64Array(n);
  const via = new Int32Array(n);
  for (let it = 0; it < iterations; it++) {
    let last = -1;
    let best = 0;
    for (let i = 0; i < n; i++) {
      const m = tasks[i]!.days;
      const d = m <= 0 ? 0 : triangular(rand(), m * lo, m, m * hi);
      let start = 0;
      let from = -1;
      for (const p of preds[i]!) {
        if (from === -1 || fin[p]! >= start) { start = fin[p]!; from = p; }
      }
      fin[i] = start + d;
      via[i] = from;
      if (fin[i]! >= best) { best = fin[i]!; last = i; }
    }
    finishes[it] = best;
    for (let c = last; c >= 0; c = via[c]!) crit[c]! += 1;
  }
  const sorted = Float64Array.from(finishes).sort();
  const mean = n === 0 ? 0 : finishes.reduce((a, b) => a + b, 0) / iterations;
  const min = sorted[0] ?? 0;
  const max = sorted[sorted.length - 1] ?? 0;
  const width = (max - min) / bins || 1;
  const hist = Array.from({ length: bins }, (_, i) => ({ from_wd: round1(min + i * width), to_wd: round1(min + (i + 1) * width), count: 0 }));
  for (const f of sorted) hist[Math.min(bins - 1, Math.floor((f - min) / width))]!.count += 1;
  // the deterministic path: every task at its most likely duration
  const det = new Float64Array(n);
  let likely = 0;
  for (let i = 0; i < n; i++) {
    let start = 0;
    for (const p of preds[i]!) start = Math.max(start, det[p]!);
    det[i] = start + tasks[i]!.days;
    likely = Math.max(likely, det[i]!);
  }
  const finish_wd: Record<string, number> = {};
  for (const p of [...percentiles].sort((a, b) => a - b)) finish_wd[String(p)] = round1(percentile(sorted, p));
  return {
    iterations,
    finish_wd,
    mean_wd: round1(mean),
    min_wd: round1(min),
    max_wd: round1(max),
    histogram: hist,
    criticality: tasks
      .map((t, i) => ({ task_id: t.id, pct: Math.round((crit[i]! / iterations) * 1000) / 10 }))
      .filter((c) => c.pct > 0)
      .sort((a, b) => b.pct - a.pct || a.task_id.localeCompare(b.task_id)),
    most_likely_wd: round1(likely),
    sorted,
  };
}

function round1(x: number): number {
  return Math.round(x * 10) / 10;
}
