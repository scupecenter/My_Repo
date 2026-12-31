// FEAT-25: environment rules. Pure mirrors of the SQL doors: aspect
// score, versioned emission factors picked by period (a later factor
// never changes an earlier figure), recycled share and manifest alerts.

export interface EmissionFactor {
  sourceKind: string; factorKgCo2e: number;
  validFrom: string; validTo: string | null;
}

export function aspectScore(severity: number, likelihood: number): number {
  return severity * likelihood;
}

export function factorForPeriod(
  factors: EmissionFactor[], sourceKind: string,
  periodFrom: string, periodTo: string,
): EmissionFactor | null {
  const valid = factors
    .filter((f) => f.sourceKind === sourceKind
      && f.validFrom <= periodTo
      && (f.validTo === null || f.validTo >= periodFrom))
    .sort((a, b) => b.validFrom.localeCompare(a.validFrom));
  return valid[0] ?? null;
}

export function co2eKg(quantity: number, factor: EmissionFactor | null): number {
  return quantity * (factor?.factorKgCo2e ?? 0);
}

export function recycledPct(transfers: Array<{ kg: number; recycledKg: number }>): number {
  const total = transfers.reduce((sum, t) => sum + t.kg, 0);
  if (total === 0) return 0;
  return Math.round((100 * transfers.reduce((sum, t) => sum + t.recycledKg, 0)) / total);
}

export function manifestOverdue(
  transfer: { state: string; manifestRef: string | null; shippedAt: string | null },
  today: string, alertDays = 14,
): boolean {
  if (transfer.state !== 'shipped' && transfer.state !== 'received') return false;
  if (transfer.manifestRef && transfer.manifestRef.trim() !== '') return false;
  if (!transfer.shippedAt) return false;
  const due = new Date(`${transfer.shippedAt}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + alertDays);
  return due.toISOString().slice(0, 10) < today;
}

export function canCloseDisposal(
  transfers: Array<{ manifestRef: string | null; receivedAt: string | null }>,
): boolean {
  return transfers.some((t) => t.manifestRef !== null
    && t.manifestRef.trim() !== '' && t.receivedAt !== null);
}
