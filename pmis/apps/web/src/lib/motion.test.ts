import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMotion, currentMotion, motionReduced } from './motion';
import { setTogglePush } from './toggles';

afterEach(() => { localStorage.clear(); setTogglePush(null); document.documentElement.removeAttribute('data-motion'); });

describe('motion preference', () => {
  it('defaults to auto; a saved choice is the motion dimension of the appearance frame, sent to the profile', () => {
    const push = vi.fn();
    setTogglePush(push);
    expect(currentMotion()).toBe('auto');
    applyMotion('reduced', true);
    expect(currentMotion()).toBe('reduced');
    expect(push).toHaveBeenCalledWith('motion', 'reduced');
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduced');
    expect(motionReduced()).toBe(true);
    expect(localStorage.getItem('pmis.motion')).toBeNull(); // the duplicate browser key is gone
    applyMotion('auto', true);
    expect(push).toHaveBeenLastCalledWith('motion', 'full');
    expect(document.documentElement.hasAttribute('data-motion')).toBe(false);
  });
});
