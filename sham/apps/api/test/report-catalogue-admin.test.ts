import { describe, expect, it } from 'vitest';
import { REPORTS, reportByKey } from '../src/reports/report-catalogue';

// 11010: admin catalogue entries live over the same report_key door; built-in keys stay unique
// and an admin entry may never shadow a built-in report (the service refuses it).
describe('report catalogue admin', () => {
  it('built-in report keys are unique', () => {
    expect(new Set(REPORTS.map((r) => r.key)).size).toBe(REPORTS.length);
  });
  it('a built-in key resolves, an unknown key does not', () => {
    expect(reportByKey(REPORTS[0]!.key)).toBeDefined();
    expect(reportByKey('admin_added_example')).toBeUndefined();
  });
});
