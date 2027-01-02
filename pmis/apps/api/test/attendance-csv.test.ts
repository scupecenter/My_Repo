import { describe, expect, it } from 'vitest';
import { csvCell, payrollCsv } from '../src/attendance/attendance.csv';

describe('attendance payroll csv', () => {
  it('neutralises formulas and quotes commas, quotes and new lines', () => {
    expect(csvCell('=SUM(A1)')).toBe("'=SUM(A1)");
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('Ali, "the" engineer')).toBe('"Ali, ""the"" engineer"');
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell(12)).toBe('12');
  });

  it('writes a byte-order mark, a header, hours with two decimals and CRLF lines', () => {
    const csv = payrollCsv([{ user_id: 'u1', display_name: 'أحمد', email: 'a@x.test', days: 3, payable_minutes: 1450, holiday_minutes: 90, off_site_entries: 1, pending_entries: 0, rejected_entries: 0, open_entries: 0, adjusted_entries: 1 }]);
    expect(csv.startsWith('\uFEFFuser_id,name,email,days,payable_hours,holiday_hours')).toBe(true);
    expect(csv).toContain('u1,أحمد,a@x.test,3,24.17,1.50,1,0,0,0,1\r\n');
  });

  it('an empty month is the header only', () => {
    expect(payrollCsv([]).split('\r\n')).toHaveLength(2);
  });
});
