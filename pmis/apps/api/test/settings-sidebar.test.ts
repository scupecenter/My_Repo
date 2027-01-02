import { describe, expect, it } from 'vitest';
import { sanitizeSettingsSidebar } from '../src/settings/settings-sidebar.service';
import { putSettingsSidebarSchema } from '../src/settings/settings-sidebar.schema';

/** C2-9: the settings sidebar state — sanitize keeps only known keys, the PUT body is strict. */
describe('sanitizeSettingsSidebar', () => {
  it('keeps valid tab groups, sections, home and mobile choices', () => {
    expect(
      sanitizeSettingsSidebar({
        collapsed: ['alerts', 'security'],
        read: ['alerts/policy', 'identity'],
        last_section: 'alerts/policy',
        home: 'last_section',
        mobile_collapsed: true,
      }),
    ).toEqual({
      collapsed: ['alerts', 'security'],
      read: ['alerts/policy'],
      last_section: 'alerts/policy',
      home: 'last_section',
      mobile_collapsed: true,
    });
  });

  it('drops unknown keys, bad ids, duplicates and out-of-range values', () => {
    expect(
      sanitizeSettingsSidebar({
        collapsed: ['alerts', 'ALERTS', 'no space', 'alerts'],
        read: ['alerts', 'alerts/policy', 'alerts/policy'],
        last_section: 'alerts',
        home: 'nowhere',
        mobile_collapsed: 'yes',
        sidebar: {},
      }),
    ).toEqual({ collapsed: ['alerts'], read: ['alerts/policy'] });
  });

  it('accepts an empty or missing object', () => {
    expect(sanitizeSettingsSidebar(null)).toEqual({});
    expect(sanitizeSettingsSidebar(undefined)).toEqual({});
    expect(sanitizeSettingsSidebar('nope')).toEqual({});
  });
});

describe('putSettingsSidebarSchema', () => {
  it('accepts a full prefs object', () => {
    expect(putSettingsSidebarSchema.parse({ settings_sidebar: { collapsed: ['data'], home: 'default' } })).toEqual({
      settings_sidebar: { collapsed: ['data'], home: 'default' },
    });
  });

  it('rejects a bad home value and an unknown key', () => {
    expect(() => putSettingsSidebarSchema.parse({ settings_sidebar: { home: 'nowhere' } })).toThrow();
    expect(() => putSettingsSidebarSchema.parse({ settings_sidebar: { home: 'default', nope: 1 } })).toThrow();
    expect(() => putSettingsSidebarSchema.parse({})).toThrow();
  });
});
