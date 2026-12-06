import { describe, expect, it } from 'vitest';
import { csvCell, payrollCsv, payrollFileName, payrollHeader, type PayrollRow } from '../src/attendance/attendance.csv';

const row = (o: Partial<PayrollRow> = {}): PayrollRow => ({
  user_id: 'u1', display_name: 'أحمد', email: 'a@x.test', days: 3, payable_minutes: 1450, weekend_minutes: 30, holiday_minutes: 60, late_minutes: 25, late_days: 2, absence_days: 1, sites: 2,
  off_site_entries: 1, pending_entries: 0, rejected_entries: 0, open_entries: 0, adjusted_entries: 1, ...o,
});

describe('attendance payroll csv', () => {
  it('neutralises formulas and quotes commas, quotes and new lines', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('Ali, "the" engineer')).toBe('"Ali, ""the"" engineer"');
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell(12)).toBe('12');
  });

  it('writes a byte-order mark, a header, hours with a dot and two decimals and CRLF lines', () => {
    const csv = payrollCsv([row()]);
    expect(csv.startsWith('\uFEFFuser_id,name,email,days,payable_hours,weekend_hours,holiday_hours,late_minutes,late_days,absence_days,sites,')).toBe(true);
    expect(csv).toContain('u1,أحمد,a@x.test,3,24.17,0.50,1.00,25,2,1,2,1,0,0,0,1\r\n');
  });

  it('can write whole minutes instead of hours, and the header says so', () => {
    const csv = payrollCsv([row()], { unit: 'minutes' });
    expect(csv).toContain('payable_minutes,weekend_minutes,holiday_minutes');
    expect(csv).toContain('u1,أحمد,a@x.test,3,1450,30,60,25,2,1,2,1,0,0,0,1\r\n');
  });

  it('has an Arabic header with the same number of columns', () => {
    expect(payrollHeader('ar')).toHaveLength(payrollHeader('en').length);
    expect(payrollCsv([], { lang: 'ar' }).split('\r\n')[0]).toContain('الاسم');
  });

  it('adds a totals row only when asked, and does not add up sites', () => {
    const rows = [row(), row({ user_id: 'u2', display_name: 'Sara', payable_minutes: 600, late_minutes: 5, late_days: 1 })];
    expect(payrollCsv(rows).split('\r\n')).toHaveLength(4);
    const lines = payrollCsv(rows, { totals: true }).split('\r\n');
    expect(lines).toHaveLength(5);
    expect(lines[3]).toBe(',Total,,6,34.17,1.00,2.00,30,3,2,,2,0,0,0,2');
    expect(payrollCsv(rows, { totals: true, lang: 'ar' })).toContain(',الإجمالي,');
  });

  it('an empty month is the header only, with no totals row', () => {
    expect(payrollCsv([]).split('\r\n')).toHaveLength(2);
    expect(payrollCsv([], { totals: true }).split('\r\n')).toHaveLength(2);
  });

  it('names the file by month and site code, without unsafe characters', () => {
    expect(payrollFileName('2026-11')).toBe('attendance-2026-11.csv');
    expect(payrollFileName('2026-11', 'TRP/001 "x"')).toBe('attendance-2026-11-TRP_001__x_.csv');
  });
});
