/** The monthly payroll file (M4 Attendance). Formula-looking text is neutralised, quotes are doubled, and a byte-order mark lets Excel read the Arabic names. */
export interface PayrollRow {
  user_id: string;
  display_name: string;
  email: string;
  days: number;
  payable_minutes: number;
  holiday_minutes: number;
  off_site_entries: number;
  pending_entries: number;
  rejected_entries: number;
  open_entries: number;
  adjusted_entries: number;
}

export const PAYROLL_HEADER = ['user_id', 'name', 'email', 'days', 'payable_hours', 'holiday_hours', 'off_site_entries', 'pending_entries', 'rejected_entries', 'open_entries', 'adjusted_entries'];

export function csvCell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const hours = (minutes: number): string => (minutes / 60).toFixed(2);

export function payrollCsv(rows: PayrollRow[]): string {
  const lines = [PAYROLL_HEADER.map(csvCell).join(',')];
  for (const r of rows) {
    lines.push(
      [r.user_id, r.display_name, r.email, r.days, hours(r.payable_minutes), hours(r.holiday_minutes), r.off_site_entries, r.pending_entries, r.rejected_entries, r.open_entries, r.adjusted_entries]
        .map(csvCell)
        .join(','),
    );
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
