// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { BUNDLE_ENTRIES } from './settingsBundle';
import { BUNDLE_AUDIT_KEYS, BUNDLE_EXCLUDED_REASONS, PMO_SETTINGS_INDEX } from './settingsDefaults';

/**
 * The key-to-section mapping is declared once in the settings registry (migration 9640) and the Changed dots are
 * generated from it; this file only pins the bundle translation and the PMO index that remain in code.
 */
describe('settings bundle translation and PMO index', () => {
  it('every bundle entry is mapped to an audit key or explicitly excluded with a reason', () => {
    for (const entry of BUNDLE_ENTRIES) {
      expect(entry.key in BUNDLE_AUDIT_KEYS, `${entry.key} is missing from BUNDLE_AUDIT_KEYS`).toBe(true);
      const auditKey = BUNDLE_AUDIT_KEYS[entry.key];
      if (auditKey === null) {
        expect(BUNDLE_EXCLUDED_REASONS[entry.key], `${entry.key} is unmapped without a reason`).toBeTruthy();
      } else {
        expect(auditKey.length, `${entry.key} maps to an empty audit key`).toBeGreaterThan(0);
      }
    }
  });

  it('PMO entries claim no audit key yet and carry their search text', () => {
    expect(PMO_SETTINGS_INDEX.length).toBeGreaterThan(0);
    for (const entry of PMO_SETTINGS_INDEX) {
      expect(entry.auditKey).toBeNull();
      expect(entry.reason.length).toBeGreaterThan(0);
      expect(entry.titleEn.length).toBeGreaterThan(0);
      expect(entry.descriptionEn.length).toBeGreaterThan(0);
      expect(entry.synonymsEn.length).toBeGreaterThan(0);
    }
  });
});
