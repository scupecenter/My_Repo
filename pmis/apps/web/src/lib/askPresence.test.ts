import { describe, expect, it } from 'vitest';
import { clampPanelWidth, isAskExcluded, loadAskPresence, normalizeAskPresence, saveAskPresence } from './askPresence';

describe('Ask presence preferences (QAL-21)', () => {
  it('defaults to the full labelled presence with a 460px end panel', () => {
    expect(normalizeAskPresence(undefined)).toEqual({
      show: 'full', panelSide: 'end', panelWidth: 460, mobileEntry: 'fab', excludedSurfaces: [],
    });
  });
  it('clamps the panel width to the QAL-18 range', () => {
    expect(clampPanelWidth(200)).toBe(360);
    expect(clampPanelWidth(900)).toBe(560);
    expect(clampPanelWidth(Number.NaN)).toBe(460);
  });
  it('drops unknown modes and surfaces instead of trusting stored prefs', () => {
    const p = normalizeAskPresence({ show: 'loud' as never, excludedSurfaces: ['reports', 'nope', 'reports'] });
    expect(p.show).toBe('full');
    expect(p.excludedSurfaces).toEqual(['reports']);
  });
  it('an excluded surface hides only that surface; hidden hides all', () => {
    const p = normalizeAskPresence({ excludedSurfaces: ['tables'] });
    expect(isAskExcluded(p, 'tables')).toBe(true);
    expect(isAskExcluded(p, 'reports')).toBe(false);
    expect(isAskExcluded(normalizeAskPresence({ show: 'hidden' }), 'reports')).toBe(true);
  });
  it('saves and reloads the same prefs', () => {
    saveAskPresence({ show: 'commands', panelSide: 'start', panelWidth: 400, mobileEntry: 'hidden', excludedSurfaces: ['connect'] });
    expect(loadAskPresence()).toEqual({ show: 'commands', panelSide: 'start', panelWidth: 400, mobileEntry: 'hidden', excludedSurfaces: ['connect'] });
  });
});
