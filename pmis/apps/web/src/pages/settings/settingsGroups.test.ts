import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { SETTINGS_GOALS, SETTINGS_GROUPS, PMO_SETTINGS_AREAS, hubOfTab } from './settingsGroups';
import { SETTINGS_TABS } from './settingsTabs';

/** The 249 settings pages, grouped into functional hubs: every tab in exactly one hub, every goal and PMO area pointing at a real section. */
describe('settings hubs', () => {
  it('puts every settings tab in exactly one hub, with no tab missing or twice', () => {
    const grouped = SETTINGS_GROUPS.flatMap((g) => [...g.tabs]);
    expect([...grouped].sort()).toEqual(SETTINGS_TABS.map((t) => t.key).sort());
    expect(new Set(grouped).size).toBe(grouped.length);
    for (const tab of SETTINGS_TABS) expect(hubOfTab(tab.key)).not.toBeNull();
    expect(hubOfTab('no-such-tab')).toBeNull();
  });

  it('points every goal target at a real tab section', () => {
    for (const goal of SETTINGS_GOALS) {
      for (const id of goal.targets) {
        const [tab, section] = id.split('/');
        const def = SETTINGS_TABS.find((x) => x.key === tab);
        expect(def, id).toBeDefined();
        if (section) expect(def!.sections.map((s) => s.key), id).toContain(section);
      }
    }
  });

  it('points every linked PMO area at a real settings section', () => {
    for (const area of PMO_SETTINGS_AREAS) {
      if (!area.to) continue;
      const [, tab, section] = area.to.replace('/admin/settings/', '').split('/').length === 2
        ? ['', ...area.to.replace('/admin/settings/', '').split('/')]
        : ['', '', ''];
      const def = SETTINGS_TABS.find((x) => x.key === tab);
      expect(def, area.to).toBeDefined();
      expect(def!.sections.map((s) => s.key), area.to).toContain(section);
    }
  });

  it('names every hub and goal in English and Arabic', () => {
    const enS = (en as unknown as Record<string, Record<string, string>>).settings;
    const arS = (ar as unknown as Record<string, Record<string, string>>).settings;
    for (const g of SETTINGS_GROUPS) {
      expect(enS[`group_${g.key}`]).toBeTruthy();
      expect(arS[`group_${g.key}`]).toBeTruthy();
    }
    for (const goal of SETTINGS_GOALS) {
      expect(enS[`goals_${goal.key}`]).toBeTruthy();
      expect(arS[`goals_${goal.key}`]).toBeTruthy();
    }
    expect(enS.hubs_title).toBeTruthy();
    expect(arS.hubs_title).toBeTruthy();
  });
});
