// FEAT-19: software versions, support end dates and configuration backup.
// Pure mirrors of the SQL doors: support radar 365/180/90 days, an
// unapproved version opens a work order, a config change outside an
// approved network change raises an alert, and marking a version
// unsupported opens one planned job per site.

export type CatalogueStatus = 'approved' | 'supported' | 'unsupported' | 'end_of_life';

export function supportRadar(supportEnd: string | null, today: string): 365 | 180 | 90 | 0 | null {
  if (!supportEnd) return null;
  const days = Math.round(
    (Date.parse(`${supportEnd}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000,
  );
  if (days < 0) return 0;
  if (days <= 90) return 90;
  if (days <= 180) return 180;
  if (days <= 365) return 365;
  return null;
}

export function isApprovedVersion(
  status: CatalogueStatus, approvedVersions: string[], version: string,
): boolean {
  return status === 'approved'
    || (approvedVersions.length > 0 && approvedVersions.includes(version));
}

export interface AssetOnVersion { assetId: string; siteId: string | null }

/** One planned job per site for every asset on an unsupported version. */
export function plannedJobsPerSite(assets: AssetOnVersion[]): Array<{
  siteId: string | null; assetIds: string[];
}> {
  const bySite = new Map<string, string[]>();
  for (const a of assets) {
    const key = a.siteId ?? 'no-site';
    bySite.set(key, [...(bySite.get(key) ?? []), a.assetId]);
  }
  return [...bySite.entries()].map(([siteId, assetIds]) => ({
    siteId: siteId === 'no-site' ? null : siteId, assetIds,
  }));
}

export function configChangeAlert(input: {
  previousHash: string | null; newHash: string; approvedNetworkChangeRef: string | null;
}): boolean {
  return input.previousHash !== null && input.previousHash !== input.newHash
    && !input.approvedNetworkChangeRef;
}

export function softwareKpi(rows: Array<{ approved: boolean; outOfSupport: boolean }>): {
  approvedPct: number; outOfSupport: number;
} {
  return {
    approvedPct: rows.length
      ? Math.round((1000 * rows.filter((r) => r.approved).length) / rows.length) / 10 : 0,
    outOfSupport: rows.filter((r) => r.outOfSupport).length,
  };
}
