// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { LAST_SETTINGS_SECTION_KEY, readLastSection, writeLastSection } from './settingsPrefs';

describe('settingsPrefs', () => {
  it('the last-section key is namespaced to Settings', () => {
    expect(LAST_SETTINGS_SECTION_KEY).toBe('pmis.settings.lastSection');
  });
  it('a written last section reads back, and an empty value clears it', () => {
    writeLastSection('data/system');
    expect(readLastSection()).toBe('data/system');
    writeLastSection('');
    expect(readLastSection()).toBeNull();
  });
  it('a section outside Settings is ignored on read', () => {
    localStorage.setItem(LAST_SETTINGS_SECTION_KEY, 'registers');
    expect(readLastSection()).toBeNull();
  });
});
