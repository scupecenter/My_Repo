/**
 * The monthly payroll file (M4 Attendance, polished in M10). CSV only. Formula-looking text is neutralised, quotes are doubled, and a byte-order mark lets Excel read the Arabic names.
 * Numbers never use a locale: the decimal separator is always a dot, so the file reads the same on every machine. The header can be English or Arabic (lang); hours are decimal
 * hours with two decimals or whole minutes (unit); a totals row is optional (totals) and never on by default, because a payroll import reads every row as a person.
 */
export interface PayrollRow {
  user_id: string;
  display_name: string;
  email: string;
  days: number;
  payable_minutes: number;
  weekend_minutes?: number;
  holiday_minutes: number;
  late_minutes?: number;
  late_days?: number;
  absence_days?: number;
  sites?: number;
  off_site_entries: number;
  pending_entries: number;
  rejected_entries: number;
  open_entries: number;
  adjusted_entries: number;
}

export type CsvLang = 'en' | 'ar';
export type CsvUnit = 'hours' | 'minutes';
export interface CsvOptions {
  lang?: CsvLang;
  unit?: CsvUnit;
  totals?: boolean;
}

const KEYS = ['user_id', 'name', 'email', 'days', 'payable', 'weekend', 'holiday', 'late_minutes', 'late_days', 'absence_days', 'sites', 'off_site_entries', 'pending_entries', 'rejected_entries', 'open_entries', 'adjusted_entries'] as const;

/** The English header keeps the M4 names; with `minutes` the hour columns say so. */
export function payrollHeader(lang: CsvLang = 'en', unit: CsvUnit = 'hours'): string[] {
  const u = unit === 'hours' ? 'hours' : 'minutes';
  if (lang === 'ar') {
    const ua = unit === 'hours' ? 'ساعات' : 'دقائق';
    return ['المعرّف', 'الاسم', 'البريد', 'الأيام', `المدفوع (${ua})`, `نهاية الأسبوع (${ua})`, `العطل الرسمية (${ua})`, 'التأخير (دقائق)', 'أيام التأخير', 'أيام الغياب', 'المواقع', 'تسجيلات خارج النطاق', 'بانتظار القرار', 'مرفوضة', 'بلا انصراف', 'معدّلة'];
  }
  return ['user_id', 'name', 'email', 'days', `payable_${u}`, `weekend_${u}`, `holiday_${u}`, 'late_minutes', 'late_days', 'absence_days', 'sites', 'off_site_entries', 'pending_entries', 'rejected_entries', 'open_entries', 'adjusted_entries'];
}

/** Kept for the M4 callers and tests: the English header in hours. */
export const PAYROLL_HEADER = payrollHeader('en', 'hours');

export function csvCell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const hours = (minutes: number): string => (minutes / 60).toFixed(2);

function cells(r: PayrollRow, unit: CsvUnit): (string | number)[] {
  const t = (m: number): string | number => (unit === 'hours' ? hours(m) : Math.round(m));
  return [r.user_id, r.display_name, r.email, r.days, t(r.payable_minutes), t(r.weekend_minutes ?? 0), t(r.holiday_minutes), r.late_minutes ?? 0, r.late_days ?? 0, r.absence_days ?? 0, r.sites ?? 0,
    r.off_site_entries, r.pending_entries, r.rejected_entries, r.open_entries, r.adjusted_entries];
}

export function payrollCsv(rows: PayrollRow[], opts: CsvOptions = {}): string {
  const lang = opts.lang ?? 'en';
  const unit = opts.unit ?? 'hours';
  const lines = [payrollHeader(lang, unit).map(csvCell).join(',')];
  for (const r of rows) lines.push(cells(r, unit).map(csvCell).join(','));
  if (opts.totals && rows.length > 0) {
    const sum = (f: (r: PayrollRow) => number): number => rows.reduce((a, r) => a + f(r), 0);
    const total: PayrollRow = {
      user_id: '', display_name: lang === 'ar' ? 'الإجمالي' : 'Total', email: '', days: sum((r) => r.days), payable_minutes: sum((r) => r.payable_minutes), weekend_minutes: sum((r) => r.weekend_minutes ?? 0),
      holiday_minutes: sum((r) => r.holiday_minutes), late_minutes: sum((r) => r.late_minutes ?? 0), late_days: sum((r) => r.late_days ?? 0), absence_days: sum((r) => r.absence_days ?? 0), sites: 0,
      off_site_entries: sum((r) => r.off_site_entries), pending_entries: sum((r) => r.pending_entries), rejected_entries: sum((r) => r.rejected_entries), open_entries: sum((r) => r.open_entries), adjusted_entries: sum((r) => r.adjusted_entries),
    };
    const c = cells(total, unit);
    c[10] = ''; // the sites of different people are not added up
    lines.push(c.map(csvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

/** The file name: attendance-YYYY-MM, with the site code when the file is for one site. Only letters, digits, dot, dash and underscore survive. */
export function payrollFileName(month: string, siteCode?: string | null): string {
  const safe = (siteCode ?? '').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 40);
  return `attendance-${month}${safe ? `-${safe}` : ''}.csv`;
}

export const PAYROLL_KEYS = KEYS;
