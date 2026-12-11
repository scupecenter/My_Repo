import { describe, expect, it } from 'vitest';
import { isSourceKey, reportByKey, sourceRegisterOf } from '../src/reports/report-catalogue';

describe('report keys from request parameters', () => {
  it('keeps the answers for valid string keys', () => {
    expect(reportByKey('procurement_status')?.register).toBe('procurement');
    expect(reportByKey('nope')).toBeUndefined();
    expect(sourceRegisterOf('src_issues')).toBe('issues');
    expect(sourceRegisterOf('issues')).toBeNull();
    expect(isSourceKey('src_issues')).toBe(true);
    expect(isSourceKey('procurement_status')).toBe(false);
  });

  it('treats an array, an object or a missing value as no key', () => {
    for (const bad of [['src_issues'], ['src_issues', 'src_risks'], { 0: 'src_issues' }, undefined, null, 7]) {
      expect(sourceRegisterOf(bad)).toBeNull();
      expect(isSourceKey(bad)).toBe(false);
      expect(reportByKey(bad)).toBeUndefined();
    }
  });
});
