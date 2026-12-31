/**
 * DOM-28 incident investigation, CAPA and HSE indicators: pure rules
 * shared by the panel and the tests. The SQL doors repeat every rule.
 */

/** LTIFR per million hours; null when no hours are recorded. */
export function ltifr(lostTimeInjuries: number, manHours: number): number | null {
  if (manHours <= 0) return null;
  return Math.round((lostTimeInjuries * 1_000_000 / manHours) * 10_000) / 10_000;
}

export function autoOpenInvestigation(severity: string): boolean {
  return severity === 'high' || severity === 'critical';
}

/** Overdue CAPA escalation level: 0 not overdue, 1 overdue, 2 over 7 days, 3 over 30. */
export function capaEscalationLevel(
  dueDate: string | null,
  today: string,
  status: string,
): number {
  if (!dueDate || !['open', 'in_progress'].includes(status)) return 0;
  const days = Math.round(
    (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${dueDate}T00:00:00Z`))
      / 86_400_000);
  if (days <= 0) return 0;
  if (days > 30) return 3;
  if (days > 7) return 2;
  return 1;
}

export interface IndicatorInput {
  incidents: number;
  lost_time_injuries: number;
  recordable_injuries: number;
  ptw_count: number;
  toolbox_talks: number;
  man_hours: number;
}

export function computeIndicators(input: IndicatorInput): {
  ltifr: number | null;
  trifr: number | null;
  ptw_per_incident: number | null;
} {
  return {
    ltifr: ltifr(input.lost_time_injuries, input.man_hours),
    trifr: ltifr(input.recordable_injuries, input.man_hours),
    ptw_per_incident: input.incidents > 0
      ? Math.round((input.ptw_count / input.incidents) * 100) / 100
      : null,
  };
}
