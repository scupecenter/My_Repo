import { describe, expect, it } from 'vitest';
import { evaluatePlan, rankCandidates, type ReallocationCandidate } from '../src/pmo-allocation/reallocation';

/**
 * Deterministic before/after benchmark on one representative telecom sample:
 * 6 sites, 2 field teams (40 h/week each), every site needs the full team for
 * 2 weeks starting week 0, so both teams are triple-booked in weeks 0-1.
 * Input order puts the far go-live sites first; the ranked order protects the
 * nearest go-live dates. Same sample, same evaluator, both sides.
 */
const W = { goLive: 60, capacity: 40, minScore: 70, horizonWeeks: 8 };
const site = (id: string, team: string, goLiveWeek: number): ReallocationCandidate => ({
  id, team, weeklyHours: 40, capacityHours: 40, startWeek: 0, durationWeeks: 2,
  goLiveWeek, maxLoadPct: 300, overWeeks: 2,
});
const SAMPLE: ReallocationCandidate[] = [
  site('TR101', 'team-a', 6), site('TR102', 'team-a', 1), site('TR103', 'team-a', 3),
  site('TR201', 'team-b', 6), site('TR202', 'team-b', 1), site('TR203', 'team-b', 3),
];

describe('capacity reallocation preview (benchmark)', () => {
  it('ranks nearest go-live first and only recommends, never applies', () => {
    const ranked = rankCandidates(SAMPLE, W);
    expect(ranked.map((r) => r.id)).toEqual(['TR102', 'TR202', 'TR103', 'TR203', 'TR101', 'TR201']);
    expect(ranked[0]).toMatchObject({ rank: 1, slackWeeks: 0, recommendation: 'resolve_first' });
    expect(ranked[5]?.recommendation).toBe('defer_or_reassign');
  });

  it('before vs after on the same sample: conflicts, replan minutes, go-live hit %', () => {
    const before = evaluatePlan(SAMPLE);
    const after = evaluatePlan(rankCandidates(SAMPLE, W), { manual: false });
    // Exact numbers: 4 double-booked team-weeks (2 teams x weeks 0-1), 80 excess hours each.
    expect(before).toEqual({
      candidates: 6, bookingConflicts: 4, excessHours: 320, scheduledConflicts: 0,
      displaced: 4, replanMinutes: 240, goLiveHits: 2, goLiveHitPct: 33.33,
    });
    expect(after).toEqual({
      candidates: 6, bookingConflicts: 0, excessHours: 0, scheduledConflicts: 0,
      displaced: 4, replanMinutes: 60, goLiveHits: 6, goLiveHitPct: 100,
    });
  });

  it('weights change the ranking and a fitting plan has no conflicts', () => {
    const calm: ReallocationCandidate[] = [
      { ...site('TR301', 'team-a', 6), weeklyHours: 20, maxLoadPct: 50, overWeeks: 0 },
      { ...site('TR302', 'team-a', 1), weeklyHours: 20, maxLoadPct: 50, overWeeks: 0 },
    ];
    expect(rankCandidates(calm, W).map((r) => r.id)).toEqual(['TR302', 'TR301']);
    expect(rankCandidates(calm, W)[0]?.recommendation).toBe('protect');
    expect(evaluatePlan(calm)).toMatchObject({ bookingConflicts: 0, replanMinutes: 0, goLiveHitPct: 100 });
  });
});
