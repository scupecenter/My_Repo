import { describe, expect, it } from 'vitest';
import { previewReportSettingImpacts, reportSettingDef, REPORT_SETTINGS } from '../src/reports/report-settings.catalogue';
import { escapeHeaderHtml, renderReportHeaderHtml } from '../src/reports/report-header.preview';

/** C1-10 (migration 10301): impact preview (E2), where-used on report settings and the header/logo preview. Pure checks; the live counts come from the service. */
describe('report setting impact preview', () => {
  it('covers exactly the report settings the proposal names', () => {
    expect(REPORT_SETTINGS.map((d) => d.key).sort()).toEqual([
      'reports.company_contacts', 'reports.default_format', 'reports.default_recipients_per_team', 'reports.formats_by_role',
      'reports.header_text_ar', 'reports.header_text_en', 'reports.hidden', 'reports.mail_language',
      'reports.public_share', 'reports.retention_days', 'reports.row_limit', 'reports.snapshot_retention_days',
    ]);
    for (const d of REPORT_SETTINGS) expect(reportSettingDef(d.key)).toBe(d);
    expect(reportSettingDef('reports.no_such_key')).toBeUndefined();
  });

  it('marks a row-limit drop and switching sharing off as high, and asks for confirmation', () => {
    const drop = previewReportSettingImpacts('reports.row_limit', 10000, 100, { schedules: 3, subscriptions: 1 });
    expect(drop.requires_confirmation).toBe(true);
    expect(drop.impacts[0]?.severity).toBe('high');
    expect(drop.impacts[0]?.detail).toContain('3 scheduled export(s)');
    const rise = previewReportSettingImpacts('reports.row_limit', 100, 10000, { schedules: 3, subscriptions: 0 });
    expect(rise.requires_confirmation).toBe(false);
    expect(rise.impacts[0]?.severity).toBe('low');
    const off = previewReportSettingImpacts('reports.public_share', { enabled: true }, { enabled: false }, { schedules: 0, subscriptions: 0 });
    expect(off.requires_confirmation).toBe(true);
    expect(off.impacts[0]?.label).toBe('Signed links stop working');
  });

  it('lists exactly the formats a role loses, and nothing when nothing is lost', () => {
    const lost = previewReportSettingImpacts('reports.formats_by_role', { pmo: ['xlsx', 'pdf'] }, { pmo: ['xlsx'] }, { schedules: 2, subscriptions: 0 });
    expect(lost.requires_confirmation).toBe(true);
    expect(lost.impacts.map((i) => i.label)).toEqual(['Role pmo loses pdf']);
    const kept = previewReportSettingImpacts('reports.formats_by_role', { pmo: ['xlsx'] }, { pmo: ['xlsx', 'pdf'] }, { schedules: 2, subscriptions: 0 });
    expect(kept.requires_confirmation).toBe(false);
    expect(kept.impacts[0]?.severity).toBe('low');
  });

  it('refuses an unknown key and a value of the wrong shape', () => {
    expect(() => previewReportSettingImpacts('reports.nope', 1, 2, { schedules: 0, subscriptions: 0 })).toThrow('unknown report setting');
    expect(() => previewReportSettingImpacts('reports.row_limit', 10000, 'many', { schedules: 0, subscriptions: 0 })).toThrow('invalid value');
    expect(() => previewReportSettingImpacts('reports.mail_language', 'ar', 'fr', { schedules: 0, subscriptions: 0 })).toThrow('invalid value');
  });

  it('renders the header with both languages and the logo, escaped, and without a logo when none is enabled', () => {
    const html = renderReportHeaderHtml({ header_text_en: 'Weekly <pack>', header_text_ar: 'الحزمة الأسبوعية', mail_language: 'ar', format: 'pdf' }, { present: true, url: '/ui/assets/logo?v=3' });
    expect(html).toContain('/ui/assets/logo?v=3');
    expect(html).toContain('Weekly &lt;pack&gt;');
    expect(html).not.toContain('<pack>');
    expect(html).toContain('الحزمة الأسبوعية');
    expect(html).toContain('PDF');
    const plain = renderReportHeaderHtml({ header_text_en: 'Report', header_text_ar: '', mail_language: 'en', format: 'xlsx' }, { present: false, url: null });
    expect(plain).not.toContain('<img');
    expect(plain).toContain('Report');
    expect(escapeHeaderHtml('a"b&c<d>')).toBe('a&quot;b&amp;c&lt;d&gt;');
    // Strix 2026-12-18: a stored-XSS payload in the header text or logo URL renders inert.
    const evil = renderReportHeaderHtml(
      { header_text_en: '<img src=x onerror=alert(1)>', header_text_ar: "';alert(2);//", mail_language: 'en', format: 'pdf' },
      { present: true, url: 'x" onerror="alert(3)' });
    expect(evil).not.toContain('<img src=x');
    expect(evil).not.toContain('onerror=alert(1)>');
    expect(evil).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(evil).not.toContain('" onerror="');
  });
});
