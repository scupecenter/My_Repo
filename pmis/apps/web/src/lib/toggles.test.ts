// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { legacyOffToggles, setToggle, setTogglePush, toggleOn } from './toggles';
import { celebrateOn, setCelebrate } from './celebrate';
import { getExtra, setExtra } from './uiExtras';

afterEach(() => { localStorage.clear(); setTogglePush(null); });

describe('UX-13 phase 4: display toggles in the appearance frame', () => {
  it('is on by default, the server value (cached appearance) decides, and the old browser key is never a fallback', () => {
    expect(toggleOn('swipe')).toBe(true);
    localStorage.setItem('pmis.swipe', 'false');
    expect(toggleOn('swipe')).toBe(true); // the key carries no user id: reading it would expose one account's switch to another
    localStorage.setItem('pmis.appearance', JSON.stringify({ swipe: 'on' }));
    expect(toggleOn('swipe')).toBe(true);
    localStorage.setItem('pmis.appearance', JSON.stringify({ swipe: 'off' }));
    expect(toggleOn('swipe')).toBe(false);
  });
  it('a change applies at once and is pushed to the profile, without writing the shared legacy key', () => {
    const push = vi.fn();
    setTogglePush(push);
    setToggle('celebrate', false);
    expect(toggleOn('celebrate')).toBe(false);
    expect(localStorage.getItem('pmis.celebrate')).toBeNull(); // never written: it waits for the explicit migration choice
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
