import { describe, expect, it, vi } from 'vitest';
import {
  SETTINGS_SAVE_EVENT,
  findSettingsSaveButton,
  matchesOpenSettingsShortcut,
  matchesSaveShortcut,
  requestSettingsSave,
} from './settingsShortcuts';

const key = (init: KeyboardEventInit): KeyboardEvent => new KeyboardEvent('keydown', init);

describe('settings keyboard shortcuts (C2-4)', () => {
  it('Ctrl+S and Cmd+S save; a repeated key or another key does not', () => {
    expect(matchesSaveShortcut(key({ key: 's', ctrlKey: true }))).toBe(true);
    expect(matchesSaveShortcut(key({ key: 'S', metaKey: true }))).toBe(true);
    expect(matchesSaveShortcut(key({ key: 's', ctrlKey: true, repeat: true }))).toBe(false);
    expect(matchesSaveShortcut(key({ key: 's' }))).toBe(false);
    expect(matchesSaveShortcut(key({ key: 'x', ctrlKey: true }))).toBe(false);
  });

  it('Ctrl+, and Cmd+, open Settings; a plain comma does not', () => {
    expect(matchesOpenSettingsShortcut(key({ key: ',', ctrlKey: true }))).toBe(true);
    expect(matchesOpenSettingsShortcut(key({ key: ',', metaKey: true }))).toBe(true);
    expect(matchesOpenSettingsShortcut(key({ key: ',' }))).toBe(false);
    expect(matchesOpenSettingsShortcut(key({ key: '.', ctrlKey: true }))).toBe(false);
  });

  it('finds the marked save button, skips a disabled one and one inside a dialog', () => {
    document.body.innerHTML =
      '<button data-testid="other-save" disabled>Save</button>' +
      '<div role="dialog"><button data-testid="dialog-save">Save</button></div>' +
      '<button data-settings-save>Save</button>';
    const found = findSettingsSaveButton();
    expect(found?.getAttribute('data-settings-save')).toBe('');
    document.body.innerHTML = '<button data-testid="page-save">Save</button>';
    expect(findSettingsSaveButton()?.getAttribute('data-testid')).toBe('page-save');
    document.body.innerHTML = '';
    expect(findSettingsSaveButton()).toBeNull();
  });

  it('requestSettingsSave dispatches the event a button-less page listens for', () => {
    const onSave = vi.fn();
    window.addEventListener(SETTINGS_SAVE_EVENT, onSave);
    try {
      requestSettingsSave();
      expect(onSave).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener(SETTINGS_SAVE_EVENT, onSave);
    }
  });
});
