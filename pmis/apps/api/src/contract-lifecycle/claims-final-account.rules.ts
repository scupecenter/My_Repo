/**
 * DOM-26 claims, extension of time, delay recovery and final account:
 * pure deadline and totals rules shared by the panel and the tests. The
 * SQL doors repeat every rule; these helpers only preview the outcome.
 */
export const NOTICE_OFFSETS = [14, 7, 1] as const;

export function addDays(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Notice deadline for an event: event date plus the configured notice days. */
export function noticeDeadline(eventDate: string, noticeDays: number): string {
  return addDays(eventDate, noticeDays);
}

/** Offset bucket due today for a deadline, or null when no notice is due. */
export function noticeOffsetDue(deadline: string, today: string): number | null {
  const ms = Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  const days = Math.round(ms / 86_400_000);
  return (NOTICE_OFFSETS as readonly number[]).includes(days) ? days : null;
}

/** An approved EOT moves the contract end date by the granted days. */
export function eotNewEndDate(
  currentEnd: string | null,
  daysGranted: number,
  revisedCompletion?: string | null,
): string | null {
  if (revisedCompletion) return revisedCompletion;
  return currentEnd ? addDays(currentEnd, daysGranted) : null;
}

export const HANDOVER_CHECKLIST_KEYS = [
  'handover_certificate',
  'as_built_drawings',
  'om_manuals',
  'snag_list_closed',
  'warranty_terms',
] as const;

export function handoverMissing(
  checklist: Record<string, unknown> | null | undefined,
): string[] {
  return HANDOVER_CHECKLIST_KEYS.filter((k) => checklist?.[k] !== true);
}

export interface ClaimRow {
  contract_ref: string | null;
  status: string;
  amount: number | null;
  amount_awarded: number | null;
  days_awarded: number | null;
}

export function contractClaimTotals(rows: ClaimRow[]): Array<{
  contract_ref: string;
  claims_approved: number;
  claims_amount: number;
  claims_awarded: number;
  days_awarded: number;
}> {
  const by = new Map<string, ReturnType<typeof contractClaimTotals>[number]>();
  for (const r of rows) {
    if (!r.contract_ref) continue;
    const cur = by.get(r.contract_ref) ?? {
      contract_ref: r.contract_ref, claims_approved: 0,
      claims_amount: 0, claims_awarded: 0, days_awarded: 0,
    };
    if (['approved', 'partly_approved', 'settled'].includes(r.status)) {
      cur.claims_approved += 1;
    }
    if (!['rejected', 'withdrawn'].includes(r.status)) {
      cur.claims_amount += r.amount ?? 0;
    }
    cur.claims_awarded += r.amount_awarded ?? 0;
    cur.days_awarded += r.days_awarded ?? 0;
    by.set(r.contract_ref, cur);
  }
  return [...by.values()].sort((a, b) => a.contract_ref.localeCompare(b.contract_ref));
}

export function finalAccountBalance(fa: {
  original_value: number; variations_value: number; claims_value: number;
  deductions: number; retention_released: number; previously_paid: number;
}): number {
  return fa.original_value + fa.variations_value + fa.claims_value
    - fa.deductions + fa.retention_released - fa.previously_paid;
}
