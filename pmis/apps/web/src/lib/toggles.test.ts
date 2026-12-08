// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { legacyOffToggles, setToggle, setTogglePush, toggleOn } from './toggles';
import { celebrateOn, setCelebrate } from './celebrate';
import { getExtra, setExtra } from './uiExtras';

afterEach(() => { localStorage.clear(); setTogglePush(null); });

describe('UX-13 phase 4: display toggles in the appearance frame', () => {
  it('is on by default, and the server value (cached appearance) wins over the old browser key', () => {
    expect(toggleOn('swipe')).toBe(true);
    localStorage.setItem('pmis.swipe', 'false');
    expect(toggleOn('swipe')).toBe(false);
    localStorage.setItem('pmis.appearance', JSON.stringify({ swipe: 'on' }));
    expect(toggleOn('swipe')).toBe(true);
    localStorage.setItem('pmis.appearance', JSON.stringify({ swipe: 'off' }));
    expect(toggleOn('swipe')).toBe(false);
  });
  it('a change applies at once, keeps the old key as fallback (dual-write) and is pushed to the profile', () => {
    const push = vi.fn();
    setTogglePush(push);
    setToggle('celebrate', false);
    expect(toggleOn('celebrate')).toBe(false);
    expect(localStorage.getItem('pmis.celebrate')).toBe('false'); // dual-write during the migration window
    expect(push).toHaveBeenCalledWith('celebrate', 'off');
    setCelebrate(true);
    expect(celebrateOn()).toBe(true);
    setExtra('copy_link', false);
    expect(getExtra('copy_link')).toBe(false);
    expect(push).toHaveBeenLastCalledWith('copy_link', 'off');
  });
  it('lists only the switches this browser holds as off', () => {
    localStorage.setItem('pmis.celebrate', 'false');
    localStorage.setItem('pmis.extra.peek_keys', 'false');
    localStorage.setItem('pmis.swipe', 'true');
    expect(legacyOffToggles().sort()).toEqual(['celebrate', 'peek_keys']);
  });
});
