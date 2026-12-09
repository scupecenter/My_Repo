import { beforeEach, describe, expect, it } from 'vitest';
import { DASH_PREF_DEFAULTS, nextRotationTab, resetDashPrefs, sanitizeDashPrefs, setDashPrefs } from './dashPrefs';

beforeEach(() => localStorage.clear());
describe('dashboard view settings', () => {
  it('TV mode: rotation is off by default, the zoom and the seconds are checked, the next tab wraps', () => {
    expect(DASH_PREF_DEFAULTS.tv_rotate).toBe(false);
    expect(sanitizeDashPrefs({ tv_zoom: 'xlarge', tv_rotate: true, tv_rotate_seconds: 60 })).toMatchObject({ tv_zoom: 'xlarge', tv_rotate: true, tv_rotate_seconds: 60 });
    expect(sanitizeDashPrefs({ tv_zoom: 'giant', tv_rotate: 'yes', tv_rotate_seconds: 7 })).toMatchObject({ tv_zoom: 'standard', tv_rotate: false, tv_rotate_seconds: 30 });
    expect(nextRotationTab(['pmo', 'cw', 'te'], 'pmo')).toBe('cw');
    expect(nextRotationTab(['pmo', 'cw', 'te'], 'te')).toBe('pmo');
    expect(nextRotationTab(['pmo', 'cw'], 'xx')).toBe('pmo');
    expect(nextRotationTab([], 'pmo')).toBeUndefined();
  });
  it('falls back to the defaults for anything unknown', () => {
    expect(sanitizeDashPrefs(null)).toEqual(DASH_PREF_DEFAULTS);
    expect(sanitizeDashPrefs({ density: 'huge' })).toEqual(DASH_PREF_DEFAULTS);
    expect(sanitizeDashPrefs({ density: 'compact' }).density).toBe('compact');
    expect(sanitizeDashPrefs({ number_size: 'xlarge' }).number_size).toBe('xlarge');
    expect(sanitizeDashPrefs({ number_size: 'tiny' }).number_size).toBe('standard');
  });
  it('saves a change and resets to the defaults', () => {
    setDashPrefs({ density: 'compact' });
    expect(JSON.parse(localStorage.getItem('dash.prefs')!).density).toBe('compact');
    resetDashPrefs();
    expect(JSON.parse(localStorage.getItem('dash.prefs')!).density).toBe('comfortable');
  });
});
