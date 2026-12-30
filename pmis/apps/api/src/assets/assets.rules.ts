/**
 * Asset register rules (999611, REL-14/15/16/24): the pure decisions the API
 * checks before it calls the database doors, which repeat every check in
 * SQL. Kept free of I/O so the unit tests cover them directly.
 */

export const ASSET_STATUSES = [
  'planned', 'stored', 'in_service', 'under_maintenance', 'warranty_claim', 'retired', 'disposed',
] as const;
export type AssetStatus = (typeof ASSET_STATUSES)[number];

/** The asset state machine; the SQL door asset_transition_allowed mirrors it. */
const TRANSITIONS: Record<AssetStatus, readonly AssetStatus[]> = {
  planned: ['stored', 'in_service', 'retired', 'disposed'],
  stored: ['planned', 'in_service', 'retired', 'disposed'],
  in_service: ['stored', 'under_maintenance', 'warranty_claim', 'retired', 'disposed'],
  under_maintenance: ['in_service', 'warranty_claim', 'retired', 'disposed'],
  warranty_claim: ['in_service', 'under_maintenance', 'retired', 'disposed'],
  retired: ['stored', 'disposed'],
  disposed: [],
};

export function assetTransitionAllowed(from: string, to: string): boolean {
  const allowed = TRANSITIONS[from as AssetStatus];
  return allowed !== undefined && allowed.includes(to as AssetStatus);
}

export function assetNextStatuses(from: string): readonly AssetStatus[] {
  return TRANSITIONS[from as AssetStatus] ?? [];
}

/** Straight-line book value, floored at salvage; null when cost or life is unknown. */
export function assetBookValue(input: {
  purchaseCost: number | null;
  salvageValue: number | null;
  usefulLifeMonths: number | null;
  commissionedAt: string | null;
  today: string;
}): number | null {
  const { purchaseCost, usefulLifeMonths, commissionedAt } = input;
  if (purchaseCost === null || usefulLifeMonths === null || usefulLifeMonths <= 0 || !commissionedAt) return null;
  const start = Date.parse(`${commissionedAt}T00:00:00Z`);
  const now = Date.parse(`${input.today}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(now)) return null;
  // Straight-line by calendar month: whole months plus the fraction of the
  // current month, so an exact month anniversary depreciates exactly.
  const s = new Date(start); const n = new Date(now);
  let whole = (n.getUTCFullYear() - s.getUTCFullYear()) * 12 + (n.getUTCMonth() - s.getUTCMonth());
  const anchor = Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + whole, s.getUTCDate());
  if (anchor > now) whole -= 1;
  const from = Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + whole, s.getUTCDate());
  const to = Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + whole + 1, s.getUTCDate());
  const ageMonths = Math.max(0, whole + (to > from ? (now - from) / (to - from) : 0));
  const salvage = input.salvageValue ?? 0;
  const value = purchaseCost - (purchaseCost - salvage) * Math.min(1, ageMonths / usefulLifeMonths);
  return Math.round(Math.max(salvage, value) * 100) / 100;
}

/** Next PM due date: from completion, or on the fixed cadence from the last due date. */
export function pmNextDue(input: {
  doneOn: string;
  intervalDays: number | null;
  scheduleMode: 'completion' | 'fixed';
  previousDue: string | null;
}): string | null {
  if (input.intervalDays === null || input.intervalDays <= 0) return null;
  const day = 86400000;
  const done = Date.parse(`${input.doneOn}T00:00:00Z`);
  if (Number.isNaN(done)) return null;
  if (input.scheduleMode === 'fixed' && input.previousDue) {
    const prev = Date.parse(`${input.previousDue}T00:00:00Z`);
    if (!Number.isNaN(prev)) {
      const steps = Math.max(1, Math.ceil(Math.max(0, done - prev) / day / input.intervalDays));
      return new Date(prev + steps * input.intervalDays * day).toISOString().slice(0, 10);
    }
  }
  return new Date(done + input.intervalDays * day).toISOString().slice(0, 10);
}

export interface DisposalCandidateInput {
  ageYears: number | null;
  condition: string | null;
  warrantyEnd: string | null;
  failures: number;
  repairCostRatio: number | null;
  replacementDue: string | null;
  today: string;
  minAgeYears: number;
  costRatio: number;
}

/** Decommission candidate reasons (REL-24); the nightly SQL tick mirrors this. */
export function disposalCandidateReasons(input: DisposalCandidateInput): string[] {
  const reasons: string[] = [];
  if (input.ageYears !== null && input.ageYears >= input.minAgeYears) reasons.push('age');
  if (input.condition === 'poor' || input.condition === 'failed') reasons.push('condition');
  if (input.warrantyEnd !== null && input.warrantyEnd < input.today) reasons.push('warranty_ended');
  if (input.failures >= 3) reasons.push('repeated_failures');
  if (input.repairCostRatio !== null && input.repairCostRatio >= input.costRatio) reasons.push('repair_cost');
  if (input.replacementDue !== null && input.replacementDue <= input.today) reasons.push('replacement_due');
  return reasons;
}

/** The Excel template / export columns, in order. Import accepts the same headers. */
export const ASSET_EXCEL_COLUMNS = [
  'code', 'title_en', 'title_ar', 'asset_class', 'asset_kind', 'criticality',
  'site_ref', 'serial_no', 'manufacturer', 'model', 'firmware', 'status',
  'installed_date', 'commissioned_at', 'warranty_start', 'warranty_end',
  'maintenance_interval_days', 'last_maintenance_date', 'condition',
  'replacement_due', 'purchase_cost', 'currency', 'cost_source_ref',
  'useful_life_months', 'salvage_value', 'quantity', 'custody',
] as const;
