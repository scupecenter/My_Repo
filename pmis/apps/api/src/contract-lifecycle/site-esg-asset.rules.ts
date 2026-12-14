// Site ESG and asset lifecycle (10948): pure rules mirroring the DB doors.
export const SITE_ESG_ASSET_LABELS = {
  en: { siteEsg: 'Site ESG', assetLifecycle: 'Asset lifecycle', warranty: 'Warranty', maintenance: 'Maintenance' },
  ar: { siteEsg: 'الاستدامة للموقع', assetLifecycle: 'دورة حياة الأصل', warranty: 'الضمان', maintenance: 'الصيانة' },
} as const;
export const co2eKg = (dieselLitres: number, gridKwh: number, dieselFactor = 2.68, gridFactor = 0.5): number =>
  Math.round((dieselLitres * dieselFactor + gridKwh * gridFactor) * 10) / 10;
export const esgScore = (v: { gridKwh: number; solarKwh: number; wasteKg: number; recycledKg: number; permitStatus: string | null; communityIncidents: number }): number => {
  const renewable = v.gridKwh + v.solarKwh > 0 ? v.solarKwh * 40 / (v.gridKwh + v.solarKwh) : 0;
  const recycling = v.wasteKg > 0 ? v.recycledKg * 30 / v.wasteKg : 0;
  const permit = v.permitStatus === 'valid' || v.permitStatus === 'not_required' ? 20 : v.permitStatus === 'pending' ? 10 : 0;
  const community = Math.max(0, 10 - 2 * v.communityIncidents);
  return Math.round(Math.min(100, renewable + recycling + permit + community) * 10) / 10;
};
export const addDays = (iso: string, days: number): string => {
  const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10);
};
export const nextMaintenance = (lastIso: string | null, intervalDays: number | null): string | null =>
  lastIso && intervalDays ? addDays(lastIso, intervalDays) : null;
export const daysLeft = (endIso: string | null, todayIso: string): number | null =>
  endIso ? Math.round((Date.parse(endIso + 'T00:00:00Z') - Date.parse(todayIso + 'T00:00:00Z')) / 86400000) : null;
export const warrantyExpiring = (endIso: string | null, todayIso: string, alertDays = 60): boolean => {
  const left = daysLeft(endIso, todayIso);
  return left !== null && left >= 0 && left <= alertDays;
};
