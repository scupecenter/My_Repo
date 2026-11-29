// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { APPEARANCE_DEFAULTS, APPEARANCE_PRESETS, applyAppearance, paint, sanitizeAppearance, savedAppearance } from './appearance';

describe('appearance profiles (0241)', () => {
  beforeEach(() => {
    localStorage.clear();
    for (const a of ['data-ui-density', 'data-ui-font-scale', 'data-ui-radius', 'data-ui-motion', 'data-ui-icon-style', 'data-ui-menu-style', 'data-ui-accent']) document.documentElement.removeAttribute(a);
  });

  it('sanitize keeps only known keys with allowed values', () => {
    expect(sanitizeAppearance({ density: 'compact', sparkle: 'lots', accent: 'violet', motion: 'fast', radius: 3 })).toEqual({ density: 'compact', accent: 'violet' });
    expect(sanitizeAppearance(null)).toEqual({});
    expect(sanitizeAppearance(['compact'])).toEqual({});
  });

  it('paint sets an attribute per non-standard dimension and none for the standard', () => {
    paint({ density: 'compact', accent: 'violet', radius: 'standard' });
    const el = document.documentElement;
    expect(el.getAttribute('data-ui-density')).toBe('compact');
    expect(el.getAttribute('data-ui-accent')).toBe('violet');
    expect(el.hasAttribute('data-ui-radius')).toBe(false);
    expect(el.hasAttribute('data-ui-motion')).toBe(false);
  });

  it('apply remembers the set and savedAppearance returns it; the standard set removes every attribute', () => {
    applyAppearance({ font_scale: 'large', icon_style: 'bold' });
    expect(savedAppearance()).toEqual({ font_scale: 'large', icon_style: 'bold' });
    applyAppearance({});
    expect(savedAppearance()).toEqual({});
    expect(document.documentElement.hasAttribute('data-ui-font-scale')).toBe(false);
  });

  it('every preset fills all seven dimensions', () => {
    for (const p of Object.values(APPEARANCE_PRESETS)) {
      // the look dimensions only: where the notification panel sits (inbox_*) is a working choice, not part of a look
      for (const k of Object.keys(APPEARANCE_DEFAULTS).filter((x) => !x.startsWith('inbox_') && x !== 'more_menu' && x !== 'settings_mode' && x !== 'motion_level' && x !== 'motion_speed' && x !== 'depth' && x !== 'colour_vision')) expect(p.prefs).toHaveProperty(k);
    }
    expect(APPEARANCE_PRESETS.night.theme).toBe('dark');
  });

  it('MO-6: level, speed and depth paint attributes; off also turns the motion kill-switch on; standard removes them', () => {
    const el = document.documentElement;
    applyAppearance({ motion_level: 'expressive', motion_speed: 'fast', depth: 'flat' });
    expect(el.getAttribute('data-ui-motion-level')).toBe('expressive');
    expect(el.getAttribute('data-ui-motion-speed')).toBe('fast');
    expect(el.getAttribute('data-ui-depth')).toBe('flat');
    expect(el.hasAttribute('data-motion')).toBe(false);
    applyAppearance({ motion_level: 'off' });
    expect(el.getAttribute('data-motion')).toBe('reduced');
    applyAppearance({ motion_level: 'standard', motion_speed: 'normal', depth: 'standard' });
    for (const a of ['data-ui-motion-level', 'data-ui-motion-speed', 'data-ui-depth', 'data-motion']) expect(el.hasAttribute(a)).toBe(false);
  });

  it('R2-4: colour_vision safe paints its attribute and standard removes it', () => {
    const el = document.documentElement;
    applyAppearance({ colour_vision: 'safe' });
    expect(el.getAttribute('data-ui-colour-vision')).toBe('safe');
    applyAppearance({ colour_vision: 'standard' });
    expect(el.hasAttribute('data-ui-colour-vision')).toBe(false);
  });
});
