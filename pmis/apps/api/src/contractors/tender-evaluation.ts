/** FEAT-12 tender evaluation rules (pure; SQL door mirrors them). */

export interface Criterion {
  id: string;
  kind: 'technical' | 'commercial';
  weight: number;
  min_score: number | null;
  max_score: number;
}

export interface Score {
  bidder_id: string;
  criterion_id: string;
  score: number;
}

/** Weighted technical total, hand-checkable: sum(score/max*weight)/sum(weight)*100. */
export function weightedTotal(
  bidderId: string,
  criteria: Criterion[],
  scores: Score[],
): { weighted: number | null; belowMinimum: boolean } {
  const technical = criteria.filter((c) => c.kind === 'technical');
  let num = 0;
  let den = 0;
  let belowMinimum = false;
  for (const c of technical) {
    const own = scores.filter(
      (s) => s.bidder_id === bidderId && s.criterion_id === c.id,
    );
    if (!own.length) continue;
    const avg = own.reduce((s, x) => s + x.score, 0) / own.length;
    if (c.min_score !== null && avg < c.min_score) belowMinimum = true;
    num += (avg / c.max_score) * c.weight;
    den += c.weight;
  }
  return {
    weighted: den > 0 ? Math.round((num / den) * 10000) / 100 : null,
    belowMinimum,
  };
}

/** Two envelopes: an evaluator cannot see prices before technical close. */
export function pricesVisible(technicalClosedAt: string | null): boolean {
  return technicalClosedAt !== null;
}

/** Delegation limits: over the limit needs the higher approver. */
export function awardApprovalLevel(
  awardValue: number,
  procTeamLimit: number,
  steeringLimit: number,
): 'proc_team' | 'steering' | 'higher' {
  if (awardValue <= procTeamLimit) return 'proc_team';
  if (awardValue <= steeringLimit) return 'steering';
  return 'higher';
}

export interface Qualification {
  category: string;
  region: string | null;
  value_limit: number | null;
  valid_from: string;
  valid_to: string;
  state: string;
}

/** Invitation list comes from valid qualifications only. */
export function invitationEligible(
  q: Qualification,
  query: { category: string; region?: string | null; value?: number | null; date: string },
): boolean {
  return (
    q.state === 'valid' &&
    q.category === query.category &&
    q.valid_from <= query.date &&
    q.valid_to >= query.date &&
    (!query.region || q.region === null || q.region === query.region) &&
    (query.value == null || q.value_limit === null || q.value_limit >= query.value)
  );
}

export function savingVsEstimate(estimate: number, awardValue: number): number {
  return estimate - awardValue;
}
