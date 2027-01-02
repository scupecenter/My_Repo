/** FEAT-10/DOM-30 pure rules: rent schedule with yearly escalation. */
export type Frequency = 'monthly' | 'quarterly' | 'semiannual' | 'annual';
export const periodsPerYear = (f: Frequency): number =>
  f === 'monthly' ? 12 : f === 'quarterly' ? 4 : f === 'semiannual' ? 2 : 1;
export interface ScheduleLine { seq_no: number; due_offset_months: number; amount: number }
export function buildSchedule(annualRent: number, frequency: Frequency,
  escalationPct: number, years: number): ScheduleLine[] {
  const per = periodsPerYear(frequency);
  const stepMonths = 12 / per;
  const lines: ScheduleLine[] = [];
  for (let i = 0; i < per * years; i++) {
    const yearIndex = Math.floor(i / per);
    const amount = Math.round((annualRent / per)
      * Math.pow(1 + escalationPct / 100, yearIndex) * 100) / 100;
    lines.push({ seq_no: i + 1, due_offset_months: i * stepMonths, amount });
  }
  return lines;
}
export function invoiceWithinTolerance(agreed: number, invoiced: number,
  tolerancePct: number): boolean {
  return Math.abs(invoiced - agreed) <= agreed * tolerancePct / 100;
}
