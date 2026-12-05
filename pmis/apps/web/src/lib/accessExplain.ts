/** N-047: explain, from data the server already returns, why a person can or cannot see a module in a region. Display only; the server stays the judge. */
export type ExplainAssignment = {
  is_active_now?: boolean;
  region_ids: 'all' | number[];
  module_keys: 'all' | string[];
  profile_ids: string[];
};
export type ExplainProfile = { id: string; grants?: { module_key: string; action: string }[] };
export type ExplainReason = 'no_assignment' | 'ended' | 'module_not_in_assignment' | 'region_not_in_assignment' | 'profile_lacks_grant' | 'profile_unknown' | 'ok';

export function explainAccess(rows: ExplainAssignment[], moduleKey: string, regionId: number | null, profiles: ExplainProfile[], action = 'view'): ExplainReason {
  if (!rows.length) return 'no_assignment';
  const live = rows.filter((r) => r.is_active_now);
  if (!live.length) return 'ended';
  const byModule = live.filter((r) => r.module_keys === 'all' || r.module_keys.includes(moduleKey));
  if (!byModule.length) return 'module_not_in_assignment';
  const byRegion = regionId === null ? byModule : byModule.filter((r) => r.region_ids === 'all' || r.region_ids.includes(regionId));
  if (!byRegion.length) return 'region_not_in_assignment';
  if (byRegion.every((r) => !r.profile_ids.length)) return 'profile_unknown';
  const ok = byRegion.some((r) => r.profile_ids.some((id) => (profiles.find((p) => p.id === id)?.grants ?? []).some((g) => g.module_key === moduleKey && g.action === action)));
  return ok ? 'ok' : 'profile_lacks_grant';
}
