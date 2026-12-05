import { beforeEach, describe, expect, it } from 'vitest';
import { DASH_PREF_DEFAULTS, resetDashPrefs, sanitizeDashPrefs, setDashPrefs } from './dashPrefs';

beforeEach(() => localStorage.clear());
describe('dashboard view settings', () => {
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
