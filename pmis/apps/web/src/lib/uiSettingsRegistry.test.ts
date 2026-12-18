import { describe, expect, it } from 'vitest';
import { APPEARANCE_DEFAULTS, APPEARANCE_OPTIONS } from './appearance';
import { BRANDS } from './brands';
import { DASH_DENSITIES } from './dashPrefs';
import { getExtra, setExtra, UI_EXTRAS } from './uiExtras';
import { DENSITY_GRADES, UI_EXTRA_DEFS, UI_SETTINGS_REGISTRY, uiExtraKey, uiSetting } from './uiSettingsRegistry';

describe('interface settings registry (one source of truth)', () => {
  it('declares every setting once, with a storage place, an owner and a valid default', () => {
    const keys = UI_SETTINGS_REGISTRY.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const d of UI_SETTINGS_REGISTRY) {
      expect(d.storage, d.key).toBeTruthy();
      expect(d.owner, d.key).toBeTruthy();
      if (d.options) expect(d.options, d.key).toContain(d.defaultValue);
      else expect(typeof d.defaultValue, d.key).toBe('boolean');
    }
  });

  it('matches the appearance dimensions, their options and their defaults exactly', () => {
    for (const [k, options] of Object.entries(APPEARANCE_OPTIONS)) {
      const def = uiSetting(`appearance.${k}`);
      expect(def, k).toBeTruthy();
      expect([...(def!.options ?? [])], k).toEqual([...options]);
      expect(def!.defaultValue, k).toBe(APPEARANCE_DEFAULTS[k as keyof typeof APPEARANCE_DEFAULTS]);
    }
  });

  it('matches the design list and the one density vocabulary', () => {
    expect([...(uiSetting('ui.brand')!.options ?? [])]).toEqual([...BRANDS]);
    expect([...(uiSetting('table.density')!.options ?? [])]).toEqual([...DENSITY_GRADES]);
    expect([...(uiSetting('dashboard.density')!.options ?? [])]).toEqual([...DASH_DENSITIES]);
  });

  it('the device extras are exactly the registry extras, defaults included', () => {
    expect(UI_EXTRAS).toEqual(UI_EXTRA_DEFS.map(uiExtraKey));
    for (const d of UI_EXTRA_DEFS) expect(getExtra(uiExtraKey(d) as never), d.key).toBe(d.defaultValue);
  });

  it('accessibility basics are locked on and cannot be switched off', () => {
    expect(uiSetting('a11y.skip_link')!.scope).toBe('locked');
    expect(UI_EXTRAS).not.toContain('skip_link');
    setExtra('skip_link', false);
    expect(getExtra('skip_link')).toBe(true);
  });
});
