/**
 * FEAT-06: real budget and cash forecast by period, CAPEX/OPEX, programme
 * and site. The old budget was a list inside a setting (one number per site
 * or supplier, no year/class/version/approval) and a new PO was never
 * checked against money left. Now: versioned budgets with period lines,
 * commitments created on PO approval, actuals from the ledger, forecast
 * rebuilt from payment milestones and PO dates, and a Settings control
 * (off / warn / block) — in block mode a PO over the remaining amount is
 * refused with the amount shown.
 */
export type BudgetControlMode = 'off' | 'warn' | 'block';
export type CostClass = 'capex' | 'opex';

export interface BudgetPosition {
  budget: number;
  commitment: number;
  actual: number;
  forecast: number;
}

export const remaining = (p: BudgetPosition): number =>
  Math.round((p.budget - p.commitment - p.actual) * 100) / 100;

export type PoDecision =
  | { decision: 'allow'; remaining: number; warning: string | null }
  | { decision: 'refuse'; remaining: number; message: string };

export function poDecision(
  mode: BudgetControlMode,
  position: BudgetPosition,
  poAmount: number,
  warnThresholdPct = 90,
): PoDecision {
  const left = remaining(position);
  if (mode === 'off') return { decision: 'allow', remaining: left, warning: null };
  if (poAmount > left) {
    const message = `PO amount ${poAmount} exceeds remaining budget ${left}`;
    if (mode === 'block') return { decision: 'refuse', remaining: left, message };
    return { decision: 'allow', remaining: left, warning: message };
  }
  const usedPct = position.budget > 0
    ? ((position.commitment + position.actual + poAmount) / position.budget) * 100 : 0;
  return {
    decision: 'allow', remaining: left,
    warning: usedPct >= warnThresholdPct
      ? `Budget use reaches ${Math.round(usedPct)}% (alert at ${warnThresholdPct}%)` : null,
  };
}

export interface ForecastInput {
  period_id: string;
  /** Payment milestones due in the period (from FEAT-01 ledger/milestones). */
  milestones_due: number;
  /** Open PO commitments expected to be invoiced in the period. */
  commitments_due: number;
  /** BOQ progress based expected cost in the period. */
  boq_progress: number;
}

export interface ForecastLine extends ForecastInput {
  amount: number;
  method: 'milestones+commitments+boq';
}

/** Daily forecast rebuild: milestones + commitments + BOQ progress. */
export function buildCashForecast(inputs: ForecastInput[]): ForecastLine[] {
  return inputs.map((i) => ({
    ...i,
    amount: Math.round((i.milestones_due + i.commitments_due + i.boq_progress) * 100) / 100,
    method: 'milestones+commitments+boq' as const,
  }));
}

export interface PositionRow extends BudgetPosition {
  group_key: string;
  remaining: number;
  used_pct: number;
}

/** Position by site/project/month; actual totals must equal the ledger. */
export function aggregatePosition(
  rows: Array<BudgetPosition & { group_key: string }>,
): PositionRow[] {
  const by = new Map<string, BudgetPosition>();
  for (const r of rows) {
    const cur = by.get(r.group_key) ?? { budget: 0, commitment: 0, actual: 0, forecast: 0 };
    cur.budget += r.budget; cur.commitment += r.commitment;
    cur.actual += r.actual; cur.forecast += r.forecast;
    by.set(r.group_key, cur);
  }
  return [...by.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([group_key, p]) => ({
    group_key, ...p, remaining: remaining(p),
    used_pct: p.budget > 0
      ? Math.round(((p.commitment + p.actual) / p.budget) * 1000) / 10 : 0,
  }));
}

/** Excel import: tab/comma rows period,cost_class,category,amount,currency. */
export function parseBudgetImport(text: string): Array<{
  period_label: string; cost_class: CostClass; cost_category: string;
  amount: number; currency: string;
}> {
  const out: ReturnType<typeof parseBudgetImport> = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || /^period\b/i.test(line)) continue;
    const cells = line.split(/\t|,/).map((c) => c.trim());
    if (cells.length < 5) throw new Error(`budget import row needs 5 columns: ${line}`);
    const [period_label, cls, cost_category, amountText, currency] = cells;
    const cost_class = cls.toLowerCase();
    if (cost_class !== 'capex' && cost_class !== 'opex') {
      throw new Error(`cost_class must be capex or opex: ${line}`);
    }
    const amount = Number(amountText);
    if (!Number.isFinite(amount) || amount < 0) throw new Error(`bad amount: ${line}`);
    if (!/^[A-Z]{3}$/.test(currency)) throw new Error(`bad currency: ${line}`);
    out.push({ period_label, cost_class, cost_category, amount, currency });
  }
  return out;
}
