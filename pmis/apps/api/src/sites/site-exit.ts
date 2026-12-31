// FEAT-30: site exit rules. Pure mirrors of the SQL doors: required
// items per ownership type, only for features that are on; a site
// cannot close with an open required item; money still running and
// cost paid after exit are the KPI.

export const EXIT_KINDS = [
  'lease', 'sharing', 'power_account', 'spectrum', 'circuits', 'fuel',
  'access_keys', 'assets', 'waste', 'documents', 'cost_close',
] as const;
export type ExitKind = (typeof EXIT_KINDS)[number];

export const REQUIRED_BY_OWNERSHIP: Record<string, ExitKind[]> = {
  leased: ['lease', 'power_account', 'spectrum', 'circuits', 'fuel',
    'access_keys', 'assets', 'waste', 'documents', 'cost_close'],
  owned: ['power_account', 'spectrum', 'circuits', 'fuel', 'access_keys',
    'assets', 'waste', 'documents', 'cost_close'],
  shared: ['sharing', 'power_account', 'spectrum', 'circuits',
    'access_keys', 'assets', 'documents', 'cost_close'],
};

export function requiredKinds(
  ownership: string, featuresOn: string[] = ['spectrum', 'waste'],
): ExitKind[] {
  return (REQUIRED_BY_OWNERSHIP[ownership] ?? REQUIRED_BY_OWNERSHIP.leased)
    .filter((k) => (k !== 'spectrum' || featuresOn.includes('spectrum'))
      && (k !== 'waste' || featuresOn.includes('waste')));
}

export interface ExitItem {
  kind: string; required: boolean; state: string; monthlyCost: number;
}

export function canCloseExit(items: ExitItem[]): boolean {
  return !items.some((i) => i.required && i.state === 'open');
}

export function moneyStillRunning(items: ExitItem[]): number {
  return items.filter((i) => i.state === 'open')
    .reduce((s, i) => s + i.monthlyCost, 0);
}

export function costAfterExit(
  lines: Array<{ amount: number; costDate: string }>, closedAt: string | null,
): number {
  if (!closedAt) return 0;
  return lines.filter((l) => l.costDate > closedAt.slice(0, 10))
    .reduce((s, l) => s + l.amount, 0);
}
