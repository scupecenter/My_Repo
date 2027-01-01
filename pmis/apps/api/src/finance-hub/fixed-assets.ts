/** FEAT-18 pure rules: straight-line/declining depreciation, accruals. */
export function monthlyDepreciation(cost: number, lifeMonths: number,
  salvagePct: number, method: string, accumulated: number): number {
  if (lifeMonths <= 0) return 0;
  const raw = method === 'declining_balance'
    ? Math.max(cost - accumulated, 0) * 2 / lifeMonths
    : cost * (1 - salvagePct / 100) / lifeMonths;
  return Math.round(raw * 100) / 100;
}
export function netBookValue(cost: number, accumulated: number): number {
  return Math.round((cost - accumulated) * 100) / 100;
}
export function accrualAmount(acceptedWork: number, invoiced: number): number {
  return Math.round((acceptedWork - invoiced) * 100) / 100;
}
export function disposalGainLoss(cost: number, accumulated: number,
  proceeds: number): number {
  return Math.round((proceeds - netBookValue(cost, accumulated)) * 100) / 100;
}
export type FixedAssetMode = 'erp_feed' | 'system';
export const DEFAULT_MODE: FixedAssetMode = 'erp_feed';
