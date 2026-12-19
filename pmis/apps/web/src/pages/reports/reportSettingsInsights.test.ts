import { describe, expect, it } from 'vitest';
import { REPORT_SETTING_KEYS, type HeaderPreview, type ImpactPreview, type SettingImpact, type WhereUsed, type WhereUsedEntry } from '@/api/reportSettings';

/** C1-10 (migration 10301): the insight screen covers the report settings the proposal names. */
describe('reportSettingsInsights', () => {
  it('lists the twelve report settings, each once', () => {
    expect(REPORT_SETTING_KEYS).toHaveLength(12);
    expect(new Set(REPORT_SETTING_KEYS).size).toBe(12);
    expect(REPORT_SETTING_KEYS).toContain('reports.row_limit');
    expect(REPORT_SETTING_KEYS).toContain('reports.header_text_ar');
    expect(REPORT_SETTING_KEYS).toContain('reports.public_share');
  });

  it('keeps the insight API types aligned with their payloads', () => {
    const entry: WhereUsedEntry = { kind: 'report', label: 'Weekly pack', href: null, detail: 'uses reports.row_limit' };
    const whereUsed: WhereUsed = { key: 'reports.row_limit', uses: [entry], total: 1, hidden: 0 };
    const impact: SettingImpact = { kind: 'report', label: 'Weekly pack', href: null, severity: 'medium', detail: 'row limit changes' };
    const preview: ImpactPreview = { key: whereUsed.key, current: 100, proposed: 200, impacts: [impact], requires_confirmation: true, audit_note: 'preview only' };
    const header: HeaderPreview = { html: '<header />', logo: { present: false, url: null }, format: 'pdf' };
    expect(whereUsed.uses[0]).toBe(entry);
    expect(preview.impacts[0].severity).toBe('medium');
    expect(header.logo.present).toBe(false);
  });
});
