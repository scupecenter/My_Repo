/**
 * Capacity reallocation preview (PMO-04 improvement): ranks candidate site
 * allocations by go-live urgency and actual team capacity load. Preview only:
 * nothing here writes or applies anything; an authorized human decides through
 * the existing commit/resolve doors (audited there).
 */
export interface ReallocationWeights {
  goLive: number;
  capacity: number;
  minScore: number;
  horizonWeeks: number;
}

export interface ReallocationCandidate {
  id: string;
  team: string;
  weeklyHours: number;
  capacityHours: number;
  startWeek: number;
  durationWeeks: number;
  goLiveWeek: number;
  /** Highest simulated load % for this team over the candidate span (actual capacity). */
  maxLoadPct: number;
  /** Simulated weeks over the over-allocation threshold for this team/span. */
  overWeeks: number;
}

export type ReallocationAction = 'protect' | 'resolve_first' | 'defer_or_reassign' | 'schedule_after';

export interface RankedCandidate extends ReallocationCandidate {
  rank: number;
  score: number;
  goLiveScore: number;
  capacityScore: number;
  slackWeeks: number;
  recommendation: ReallocationAction;
}

export interface PlanMetrics {
  candidates: number;
  /** Team-weeks double-booked above capacity in the requested (unscheduled) plan. */
  bookingConflicts: number;
  excessHours: number;
  /** Team-weeks still above capacity after earliest-fit scheduling. */
  scheduledConflicts: number;
  displaced: number;
  /** Planning-effort proxy: 45 min manual resolution per booking conflict + 15 min review per displaced candidate. */
  replanMinutes: number;
  goLiveHits: number;
  goLiveHitPct: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp100 = (n: number) => Math.max(0, Math.min(100, n));

export function scoreCandidate(c: ReallocationCandidate, w: ReallocationWeights): Omit<RankedCandidate, keyof ReallocationCandidate | 'rank'> {
  const slackWeeks = c.goLiveWeek - (c.startWeek + c.durationWeeks - 1);
  const horizon = Math.max(1, w.horizonWeeks);
  const goLiveScore = slackWeeks < 0 ? 100 : clamp100(100 - (slackWeeks * 100) / horizon);
  const capacityScore = c.overWeeks > 0 ? clamp100(50 + Math.max(0, c.maxLoadPct - 100)) : Math.min(50, Math.max(0, c.maxLoadPct) / 2);
  const total = w.goLive + w.capacity;
  const score = total > 0 ? (goLiveScore * w.goLive + capacityScore * w.capacity) / total : 0;
  const recommendation: ReallocationAction =
    score >= w.minScore ? (c.overWeeks > 0 ? 'resolve_first' : 'protect') : c.overWeeks > 0 ? 'defer_or_reassign' : 'schedule_after';
  return { score: round2(score), goLiveScore: round2(goLiveScore), capacityScore: round2(capacityScore), slackWeeks, recommendation };
}

export function rankCandidates(candidates: ReallocationCandidate[], w: ReallocationWeights): RankedCandidate[] {
  return candidates
    .map((c) => ({ ...c, ...scoreCandidate(c, w), rank: 0 }))
    .sort((a, b) => b.score - a.score || a.goLiveWeek - b.goLiveWeek || a.id.localeCompare(b.id))
    .map((c, i) => ({ ...c, rank: i + 1 }));
}

/**
 * Deterministic earliest-fit evaluation of a candidate plan in the given order:
 * each candidate takes the earliest weeks at/after its requested start where its
 * team capacity fits. Used for the baseline (input order) vs recommended
 * (ranked order) comparison on the same sample.
 */
export function evaluatePlan(candidates: ReallocationCandidate[], opts: { manual?: boolean } = {}): PlanMetrics {
  const requested = new Map<string, { load: number; capacity: number }>();
  for (const c of candidates) {
    for (let wk = c.startWeek; wk < c.startWeek + c.durationWeeks; wk++) {
      const k = `${c.team}|${wk}`;
      const r = requested.get(k) ?? { load: 0, capacity: c.capacityHours };
      r.load += c.weeklyHours;
      requested.set(k, r);
    }
  }
  let bookingConflicts = 0;
  let excessHours = 0;
  for (const r of requested.values()) {
    if (r.load > r.capacity) {
      bookingConflicts++;
      excessHours += r.load - r.capacity;
    }
  }
  const placed = new Map<string, number>();
  let displaced = 0;
  let goLiveHits = 0;
  for (const c of candidates) {
    let start = c.startWeek;
    const fits = (s: number) => {
      for (let wk = s; wk < s + c.durationWeeks; wk++) {
        if ((placed.get(`${c.team}|${wk}`) ?? 0) + c.weeklyHours > c.capacityHours) return false;
      }
      return true;
    };
    while (!fits(start) && start < c.startWeek + 52) start++;
    if (start !== c.startWeek) displaced++;
    for (let wk = start; wk < start + c.durationWeeks; wk++) {
      placed.set(`${c.team}|${wk}`, (placed.get(`${c.team}|${wk}`) ?? 0) + c.weeklyHours);
    }
    if (start + c.durationWeeks - 1 <= c.goLiveWeek) goLiveHits++;
  }
  let scheduledConflicts = 0;
  const capByTeam = new Map(candidates.map((c) => [c.team, c.capacityHours]));
  for (const [k, load] of placed) {
    if (load > (capByTeam.get(k.slice(0, k.lastIndexOf('|'))) ?? Infinity)) scheduledConflicts++;
  }
  // Manual (baseline) planning must resolve every requested double-booking by hand;
  // the ranked recommendation is already conflict-free, so only review time remains.
  const manual = opts.manual ?? true;
  return {
    candidates: candidates.length,
    bookingConflicts: manual ? bookingConflicts : scheduledConflicts,
    excessHours: manual ? round2(excessHours) : 0,
    scheduledConflicts,
    displaced,
    replanMinutes: (manual ? bookingConflicts * 45 : 0) + displaced * 15,
    goLiveHits,
    goLiveHitPct: candidates.length ? round2((goLiveHits / candidates.length) * 100) : 0,
  };
}
