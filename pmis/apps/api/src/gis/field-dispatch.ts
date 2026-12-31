// FEAT-26: automatic field dispatch rules. Pure mirror of the SQL rule
// function: one evaluation collects every block (skill, certificate,
// permit, access, parts, vehicle, weather, hours), so a person with an
// expired climbing certificate is never proposed for tower work and the
// reason is shown; accepting makes all bookings or none.

export interface DispatchCandidate {
  workKind: string; workId: string; requiredSkill: string;
  towerWork: boolean; teamId: string; personName: string;
  skillValidUntil: string | null; certificateValidUntil: string | null;
  permitValid: boolean; accessValid: boolean; partsReserved: boolean;
  vehicleId: string; vehicleLegal: boolean; weatherOk: boolean;
  hoursUsed: number; hoursLimit: number; travelKm: number; loadCount: number;
}

export interface DispatchWeights { travel: number; load: number; skill: number }

export const DEFAULT_WEIGHTS: DispatchWeights = { travel: 1, load: 2, skill: 3 };

export function blockedReasons(c: DispatchCandidate, runDate: string): string[] {
  const reasons: string[] = [];
  if (!c.skillValidUntil || c.skillValidUntil < runDate) {
    reasons.push(`skill_expired:${c.requiredSkill}`);
  }
  if (c.towerWork && (!c.certificateValidUntil || c.certificateValidUntil < runDate)) {
    reasons.push('climbing_certificate_expired');
  }
  if (!c.permitValid) reasons.push('permit_missing');
  if (!c.accessValid) reasons.push('access_missing');
  if (!c.partsReserved) reasons.push('parts_not_reserved');
  if (!c.vehicleLegal) reasons.push('vehicle_not_legal');
  if (!c.weatherOk) reasons.push('weather_unsafe');
  if (c.hoursUsed >= c.hoursLimit) reasons.push('hours_limit_reached');
  return reasons;
}

export function dispatchScore(
  c: DispatchCandidate, runDate: string, weights: DispatchWeights = DEFAULT_WEIGHTS,
): number {
  const longSkill = c.skillValidUntil !== null
    && c.skillValidUntil >= new Date(
      Date.parse(`${runDate}T00:00:00Z`) + 365 * 86400000)
      .toISOString().slice(0, 10);
  return Math.round((100 - weights.travel * c.travelKm
    - weights.load * c.loadCount * 5
    + weights.skill * (longSkill ? 2 : 0)) * 100) / 100;
}

export function evaluateCandidates(
  candidates: DispatchCandidate[], runDate: string,
  weights: DispatchWeights = DEFAULT_WEIGHTS,
): Array<{ candidate: DispatchCandidate; blockedReasons: string[];
  score: number; state: 'proposed' | 'blocked' }> {
  return candidates
    .map((candidate) => {
      const reasons = blockedReasons(candidate, runDate);
      return {
        candidate, blockedReasons: reasons,
        score: dispatchScore(candidate, runDate, weights),
        state: reasons.length === 0 ? 'proposed' as const : 'blocked' as const,
      };
    })
    .sort((a, b) => b.score - a.score);
}

export function bookingKinds(): string[] {
  return ['team', 'vehicle', 'parts', 'permit'];
}

export function canAccept(
  proposal: { state: string; blockedReasons: string[] },
  booked: Array<{ kind: string; ref: string }>,
  teamId: string, vehicleId: string,
): boolean {
  if (proposal.state !== 'proposed' || proposal.blockedReasons.length > 0) return false;
  return !booked.some((b) => (b.kind === 'team' && b.ref === teamId)
    || (b.kind === 'vehicle' && vehicleId !== '' && b.ref === vehicleId));
}
