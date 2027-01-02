import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyMotion, currentMotion, motionReduced } from './motion';
import { setTogglePush } from './toggles';
import { markMigration, setMigrationUser } from './migrationState';

afterEach(() => { localStorage.clear(); setTogglePush(null); setMigrationUser(null); document.documentElement.removeAttribute('data-motion'); });

describe('motion preference', () => {
  it('defaults to auto; a saved choice goes to the profile, and the browser key is written alongside only after confirmed ownership', () => {
    const push = vi.fn();
    setTogglePush(push);
    localStorage.setItem('pmis.appearance.user', 'u1'); // the signed-in shell binds the account before any choice is made
    expect(currentMotion()).toBe('auto');
    applyMotion('reduced', true);
    expect(currentMotion()).toBe('reduced'); // the optimistic appearance cache carries it
    expect(push).toHaveBeenCalledWith('motion', 'reduced');
    expect(localStorage.getItem('pmis.motion')).toBeNull(); // no write into the shared key before confirmation
    expect(document.documentElement.getAttribute('data-motion')).toBe('reduced');
    expect(motionReduced()).toBe(true);
    setMigrationUser('u1');
    markMigration('u1', { state: 'imported', at: Date.now() });
    applyMotion('auto', true);
    expect(push).toHaveBeenLastCalledWith('motion', 'full');
    expect(localStorage.getItem('pmis.motion')).toBe('auto'); // dual-write resumes for the confirmed account
    expect(document.documentElement.hasAttribute('data-motion')).toBe(false);
  });
  it('the old browser key is honored only for the account that confirmed ownership on this browser, and is never deleted', () => {
    localStorage.setItem('pmis.motion', 'reduced');
    expect(currentMotion()).toBe('auto'); // unconfirmed: the key could be anyone's on a shared browser
    setMigrationUser('u1');
    markMigration('u1', { state: 'deferred', until: Date.now() + 1000 });
    expect(currentMotion()).toBe('auto'); // a defer is not a confirmation
    markMigration('u1', { state: 'imported', at: Date.now() });
    expect(currentMotion()).toBe('reduced');
    expect(localStorage.getItem('pmis.motion')).toBe('reduced');
    localStorage.setItem('pmis.appearance.u1', JSON.stringify({ motion: 'reduced' }));
    localStorage.setItem('pmis.appearance.user', 'u1');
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
