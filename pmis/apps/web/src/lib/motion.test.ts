import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMotion, currentMotion, motionReduced } from './motion';
import { setTogglePush } from './toggles';

afterEach(() => { localStorage.clear(); setTogglePush(null); document.documentElement.removeAttribute('data-motion'); });

describe('motion preference', () => {
  it('defaults to auto; a saved choice is the motion dimension of the appearance frame, sent to the profile and kept in the browser key (dual-write)', () => {
    const push = vi.fn();
    setTogglePush(push);
    expect(currentMotion()).toBe('auto');
    applyMotion('reduced', true);
    expect(currentMotion()).toBe('reduced');
    expect(push).toHaveBeenCalledWith('motion', 'reduced');
    expect(localStorage.getItem('pmis.motion')).toBe('reduced'); // dual-write during the migration window
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduced');
    expect(motionReduced()).toBe(true);
    applyMotion('auto', true);
    expect(push).toHaveBeenLastCalledWith('motion', 'full');
    expect(localStorage.getItem('pmis.motion')).toBe('auto');
    expect(document.documentElement.hasAttribute('data-motion')).toBe(false);
  });
  it('honors reduced from the old browser key when the appearance frame has none, and never deletes the key', () => {
    localStorage.setItem('pmis.motion', 'reduced');
    expect(currentMotion()).toBe('reduced');
    expect(localStorage.getItem('pmis.motion')).toBe('reduced');
    localStorage.setItem('pmis.appearance', JSON.stringify({ motion: 'reduced' }));
    expect(currentMotion()).toBe('reduced');
  });
  it('applying without save only paints the page (the boot path writes nothing)', () => {
    const push = vi.fn();
    setTogglePush(push);
    applyMotion('reduced');
    expect(push).not.toHaveBeenCalled();
    expect(localStorage.getItem('pmis.motion')).toBeNull();
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduced');
  });
});
