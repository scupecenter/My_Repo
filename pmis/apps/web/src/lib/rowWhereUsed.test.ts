import { describe, expect, it } from 'vitest';
import { ROW_WHERE_USED } from './rowWhereUsed';
import { WHERE_USED } from '@/pages/settings/settingsWhereUsed';
import { SETTINGS_TABS } from '@/pages/settings/Settings';

describe('rowWhereUsed', () => {
  it('covers the four high-impact rows', () => {
    expect(Object.keys(ROW_WHERE_USED).sort()).toEqual(['identity', 'notifications-policy', 'ops-limits', 'retention']);
    for (const w of Object.values(ROW_WHERE_USED)) {
      expect(w.en.trim().length).toBeGreaterThan(0);
      expect(w.ar.trim().length).toBeGreaterThan(0);
    }
  });
  it('every section and tab of the Settings page has a section-level WhereUsed entry', () => {
    const missing: string[] = [];
    for (const tab of SETTINGS_TABS) {
      if (tab.sections.length === 0) {
        if (!WHERE_USED[tab.key]) missing.push(tab.key);
      } else {
        for (const s of tab.sections) if (!WHERE_USED[`${tab.key}/${s.key}`]) missing.push(`${tab.key}/${s.key}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
