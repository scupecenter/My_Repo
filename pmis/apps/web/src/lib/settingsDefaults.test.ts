// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { SETTINGS_TABS } from '../pages/settings/Settings';
import { BUNDLE_ENTRIES } from './settingsBundle';
import {
  BUNDLE_AUDIT_KEYS,
  BUNDLE_EXCLUDED_REASONS,
  EXCLUDED_KEYS,
  EXCLUDED_SECTIONS,
  PMO_SETTINGS_INDEX,
  SECTION_KEYS,
} from './settingsDefaults';

/** The central key registry (migration 10181; must-have م-5): every key maps to a real section, every bundle entry is accounted for, and no section is left without a key or an explicit exclusion. */

const sectionIds = (): Set<string> => {
  const ids = new Set<string>();
  for (const tab of SETTINGS_TABS) {
    if (tab.sections.length === 0) ids.add(tab.key);
    else for (const s of tab.sections) ids.add(`${tab.key}/${s.key}`);
  }
  return ids;
};

describe('settings key registry (م-5)', () => {
  it('every mapped key points at a real tab or section', () => {
    const ids = sectionIds();
    for (const [key, section] of Object.entries(SECTION_KEYS)) {
      expect(ids.has(section), `${key} maps to ${section}, which is not a Settings tab or section`).toBe(true);
    }
  });

  it('every bundle entry is mapped to an audit key or explicitly excluded with a reason', () => {
    for (const entry of BUNDLE_ENTRIES) {
      expect(entry.key in BUNDLE_AUDIT_KEYS, `${entry.key} is missing from BUNDLE_AUDIT_KEYS`).toBe(true);
      const auditKey = BUNDLE_AUDIT_KEYS[entry.key];
      if (auditKey === null) {
        expect(BUNDLE_EXCLUDED_REASONS[entry.key], `${entry.key} is unmapped without a reason`).toBeTruthy();
      } else {
        expect(SECTION_KEYS[auditKey], `${entry.key} maps to audit key ${auditKey}, which has no section`).toBeTruthy();
      }
    }
  });

  it('every section has at least one key or an explicit exclusion', () => {
    const ids = sectionIds();
    const covered = new Set(Object.values(SECTION_KEYS));
    for (const id of ids) {
      expect(covered.has(id) || id in EXCLUDED_SECTIONS, `${id} has no key and no exclusion`).toBe(true);
    }
  });

  it('migration 10182 maps the system setting and the two verified audit keys', () => {
    expect(SECTION_KEYS['settings.system']).toBe('data/system');
    expect(SECTION_KEYS['logs.retention']).toBe('security/retention');
    expect(SECTION_KEYS['security_alerts']).toBe('security/alerts');
    expect('security/retention' in EXCLUDED_SECTIONS).toBe(false);
    expect('security/alerts' in EXCLUDED_SECTIONS).toBe(false);
  });

  it('excluded keys and sections carry a reason, and PMO entries claim no audit key yet', () => {
    for (const [key, reason] of Object.entries(EXCLUDED_KEYS)) expect(reason.length, key).toBeGreaterThan(0);
    for (const [id, reason] of Object.entries(EXCLUDED_SECTIONS)) expect(reason.length, id).toBeGreaterThan(0);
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
