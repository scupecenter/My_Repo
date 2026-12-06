import { describe, expect, it } from 'vitest';
import en from '@/i18n/en.json';
import ar from '@/i18n/ar.json';
import { SETTINGS_TABS } from '@/pages/settings/Settings';
import { whereUsed } from './settingsHelp';

type Dict = { settingshelp?: Record<string, string> };

describe('settings help (SL-12)', () => {
  it('has a description in English and Arabic for every section of every tab', () => {
    const miss: string[] = [];
    for (const tab of SETTINGS_TABS) for (const s of tab.sections) {
      const k = `desc_${tab.key}_${s.key}`;
      if (!(en as Dict).settingshelp?.[k] || !(ar as Dict).settingshelp?.[k]) miss.push(k);
    }
    expect(miss).toEqual([]);
  });
  it('lists each screen once, with an address', () => {
    const u = whereUsed('sla', 'rules');
    expect(u.length).toBeGreaterThan(0);
    expect(new Set(u.map((x) => x.to)).size).toBe(u.length);
  });
  it('has a label for every listed screen', () => {
    for (const tab of SETTINGS_TABS) for (const s of tab.sections) for (const u of whereUsed(tab.key, s.key)) {
      expect((en as Dict).settingshelp?.[`screen_${u.key}`]).toBeTruthy();
      expect((ar as Dict).settingshelp?.[`screen_${u.key}`]).toBeTruthy();
    }
  });
});
