import { describe, expect, it } from 'vitest';
import { markSectionRead, resolveSettingsHome, sanitizeSettingsSidebar, toggleCollapsed } from './settingsSidebar';

/** C2-9: collapse, read tracking and the optional home — pure helpers. */
describe('settings sidebar helpers', () => {
  it('folds and unfolds a group', () => {
    expect(toggleCollapsed(['alerts'], 'data')).toEqual(['alerts', 'data']);
    expect(toggleCollapsed(['alerts', 'data'], 'alerts')).toEqual(['data']);
    expect(toggleCollapsed(undefined, 'alerts')).toEqual(['alerts']);
  });

  it('marks a section read, most recent first, de-duplicated', () => {
    expect(markSectionRead(['alerts/policy'], 'data/reset')).toEqual(['data/reset', 'alerts/policy']);
    expect(markSectionRead(['alerts/policy', 'data/reset'], 'alerts/policy')).toEqual(['alerts/policy', 'data/reset']);
    expect(markSectionRead(undefined, 'alerts/policy')).toEqual(['alerts/policy']);
  });

  it('sanitizes a stored copy the same way the server does', () => {
    expect(sanitizeSettingsSidebar({ collapsed: ['alerts', 'bad id'], read: ['alerts/policy'], home: 'last_section' })).toEqual({
      collapsed: ['alerts'],
      read: ['alerts/policy'],
      home: 'last_section',
    });
  });

  it('resolves the home only when the user chose it and the section is visible to the role', () => {
    const prefs = { home: 'last_section' as const, last_section: 'alerts/policy' };
    expect(resolveSettingsHome(prefs, () => true)).toBe('alerts/policy');
    // A hidden last section falls back to the default home.
    expect(resolveSettingsHome(prefs, () => false)).toBeNull();
    expect(resolveSettingsHome({ home: 'default', last_section: 'alerts/policy' }, () => true)).toBeNull();
    expect(resolveSettingsHome({ home: 'last_section' }, () => true)).toBeNull();
    expect(resolveSettingsHome(undefined, () => true)).toBeNull();
  });
});
