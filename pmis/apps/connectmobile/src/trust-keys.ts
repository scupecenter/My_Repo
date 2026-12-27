/** KMS/HSM mobile surface: read-only key-registry summary for Connect
 * Mobile. Counts/state only — no secret, endpoint credential or PIN ever
 * reaches the phone; activation stays on the web Trust settings screen. */
export interface TrustKeySummary { purpose: string; kid: string; status: string; provider?: string; key_version?: number; expires_at?: string | null }
export interface TrustMobileSummary {
  surface: 'connectmobile'; imposed: boolean; total: number; active: number;
  expiring_soon: number; by_provider: Record<string, number>; keys: TrustKeySummary[];
}
export function trustMobileSummary(
  status: { keys?: TrustKeySummary[]; key_provider?: { imposed?: boolean };
    rotation_alerts?: unknown[] },
): TrustMobileSummary {
  const keys = status.keys ?? [];
  const by: Record<string, number> = {};
  for (const k of keys) by[k.provider ?? 'local'] = (by[k.provider ?? 'local'] ?? 0) + 1;
  return { surface: 'connectmobile', imposed: status.key_provider?.imposed === true,
    total: keys.length, active: keys.filter((k) => k.status === 'active').length,
    expiring_soon: status.rotation_alerts?.length ?? 0, by_provider: by, keys };
}
export const TRUST_MOBILE_ROUTE = '/trust/status';
