import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, currentTheme, setThemeFollowsDevice, themeFollowsDevice } from '@/i18n';

const media = (dark: boolean) => vi.stubGlobal('matchMedia', () => ({ matches: dark, addEventListener: () => undefined, removeEventListener: () => undefined }));

describe('theme follows the device (N-009)', () => {
  afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); document.documentElement.removeAttribute('data-theme'); });

  it('paints dark when the device is dark, and an explicit choice ends the following', () => {
    media(true);
    setThemeFollowsDevice(true);
    expect(themeFollowsDevice()).toBe(true);
    expect(currentTheme()).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    applyTheme('light');
    expect(themeFollowsDevice()).toBe(false);
    expect(currentTheme()).toBe('light');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('paints light when the device is light', () => {
    media(false);
    setThemeFollowsDevice(true);
    expect(currentTheme()).toBe('light');
  });
});
