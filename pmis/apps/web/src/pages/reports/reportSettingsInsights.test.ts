import { describe, expect, it } from 'vitest';
import { REPORT_SETTING_KEYS } from '@/api/reportSettings';

/** C1-10 (migration 10301): the insight screen covers the report settings the proposal names. */
describe('reportSettingsInsights', () => {
  it('lists the twelve report settings, each once', () => {
    expect(REPORT_SETTING_KEYS).toHaveLength(12);
    expect(new Set(REPORT_SETTING_KEYS).size).toBe(12);
    expect(REPORT_SETTING_KEYS).toContain('reports.row_limit');
    expect(REPORT_SETTING_KEYS).toContain('reports.header_text_ar');
    expect(REPORT_SETTING_KEYS).toContain('reports.public_share');
  });
});
