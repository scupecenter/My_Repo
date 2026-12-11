import { describe, expect, it } from 'vitest';
import { SETTINGS_TABS } from './Settings';
import { isSettingKey } from './settingsDeepLink';
import { SETTINGS_REGISTRY, isRegisteredKey, registryKeys } from './settingsRegistry';
import { WHERE_USED } from './settingsWhereUsed';

/** The PMO sections the registry names before the PMO group lands (S2-4, P2-1). */
const PMO_SECTIONS = ['type', 'evm', 'gates', 'benefits', 'risks'];

describe('settings registry (C2-2, the search index source)', () => {
  it('every entry has a well-formed key, a title and description in both languages, and synonyms in both languages', () => {
    expect(SETTINGS_REGISTRY.length).toBeGreaterThan(0);
    for (const e of SETTINGS_REGISTRY) {
      expect(isSettingKey(e.key), e.key).toBe(true);
      expect(e.titleEn.trim().length, e.key).toBeGreaterThan(2);
      expect(e.titleAr.trim().length, e.key).toBeGreaterThan(2);
      expect(e.descEn.trim().length, e.key).toBeGreaterThan(10);
      expect(e.descAr.trim().length, e.key).toBeGreaterThan(10);
      expect(e.synonymsEn.length, e.key).toBeGreaterThan(0);
      expect(e.synonymsAr.length, e.key).toBeGreaterThan(0);
      expect(e.group.length, e.key).toBeGreaterThan(0);
      expect(e.section.length, e.key).toBeGreaterThan(0);
    }
  });

  it('no key appears twice, and every pmo.* key is scoped pmo in the pmo group', () => {
    const keys = registryKeys();
    expect(new Set(keys).size).toBe(keys.length);
    for (const e of SETTINGS_REGISTRY) {
      if (e.key.startsWith('pmo.')) {
        expect(e.scope).toBe('pmo');
        expect(e.group).toBe('pmo');
        expect(PMO_SECTIONS).toContain(e.section);
      } else {
        expect(e.scope).toBe('general');
      }
    }
  });

  it('every entry names a section that exists (a tab section, a where-used section, or a PMO section)', () => {
    const tabSections = new Set<string>();
    for (const tab of SETTINGS_TABS) for (const s of tab.sections) tabSections.add(`${tab.key}/${s.key}`);
    for (const e of SETTINGS_REGISTRY) {
      const id = `${e.group}/${e.section}`;
      const ok = tabSections.has(id) || WHERE_USED[id] !== undefined || (e.group === 'pmo' && PMO_SECTIONS.includes(e.section));
      expect(ok, id).toBe(true);
    }
  });

  it('the sections with individual keys are covered by the registry', () => {
    const covered = new Set(SETTINGS_REGISTRY.map((e) => `${e.group}/${e.section}`));
    for (const id of ['alerts/policy', 'workflow/idle', 'screens/dashboard', 'screens/interface', 'data/values', 'security/dlp']) {
      expect(covered.has(id), id).toBe(true);
    }
  });

  it('looks a key up and answers whether it is registered', () => {
    expect(isRegisteredKey('notifications.policy')).toBe(true);
    expect(isRegisteredKey('pmo.type')).toBe(true);
    expect(isRegisteredKey('no.such.key')).toBe(false);
    expect(isRegisteredKey('Bad Key')).toBe(false);
  });
});
