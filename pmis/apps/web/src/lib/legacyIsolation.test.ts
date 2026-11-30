// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { legacyConfirmed, markMigration, setMigrationUser } from './migrationState';
import { legacyOffToggles, setToggle, setTogglePush, toggleOn } from './toggles';
import { applyMotion, currentMotion } from './motion';
import { exportRecordMemory, resetRecordMemory, visitRecord, type RecRef } from './recordMemory';
import { clearAppearanceUser } from './appearance';

const ref: RecRef = { kind: 'site', id: 's1', code: 'S-1', name: 'Site One', path: '/sites/s1' };
const foreign: RecRef = { kind: 'site', id: 'x9', code: 'X-9', name: 'Not Yours', path: '/sites/x9' };

/** The legacy keys a shared browser may hold, written by whoever used it before (they carry no user id). */
const seedLegacy = () => {
  localStorage.setItem('pmis.records.pins', JSON.stringify([foreign]));
  localStorage.setItem('pmis.celebrate', 'false');
  localStorage.setItem('pmis.motion', 'reduced');
  localStorage.setItem('pmis.nav.icons', 'true');
};

afterEach(() => { localStorage.clear(); setMigrationUser(null); setTogglePush(null); resetRecordMemory(); document.documentElement.removeAttribute('data-motion'); });

describe('shared-browser isolation (UX-13 phase 6 hardening)', () => {
  it('before confirmation the legacy keys are invisible to live state and nothing writes them', () => {
    seedLegacy();
    setMigrationUser('a');
    expect(legacyConfirmed()).toBe(false);
    expect(toggleOn('celebrate')).toBe(true); // the off switch of whoever was here before does not apply
    expect(currentMotion()).toBe('auto'); // nor their reduced motion
    const push = vi.fn();
    setTogglePush(push);
    setToggle('role_meaning', false);
    expect(push).toHaveBeenCalledWith('role_meaning', 'off'); // current writes go to the profile
    expect(localStorage.getItem('pmis.roleMeaning')).toBeNull(); // never into the shared keys
    visitRecord(ref, 'sig');
    expect(localStorage.getItem('pmis.records.pins')).toBe(JSON.stringify([foreign])); // byte-identical
    expect(localStorage.getItem('pmis.records.recent')).toBeNull(); // live visits do not touch the shared keys
    expect(localStorage.getItem('pmis.motion')).toBe('reduced');
  });

  it('two accounts, one browser: the confirmed account keeps its legacy motion; the other account never sees it, before or after a sign-out', () => {
    seedLegacy();
    setMigrationUser('a');
    localStorage.setItem('pmis.appearance.user', 'a'); // the shell binds the signed-in account (applies its server set)
    expect(currentMotion()).toBe('auto'); // a has not answered yet
    markMigration('a', { state: 'imported', at: Date.now() });
    expect(legacyConfirmed()).toBe(true);
    expect(currentMotion()).toBe('reduced'); // a confirmed: the legacy data is theirs
    setMigrationUser(null); // a signs out
    clearAppearanceUser(); // the shell drops the cache binding on sign-out
    expect(legacyConfirmed()).toBe(false);
    expect(currentMotion()).toBe('auto');
    setMigrationUser('b'); // b signs in on the same browser
    localStorage.setItem('pmis.appearance.user', 'b'); // the shell binds b
    expect(legacyConfirmed()).toBe(false); // a's confirmation never transfers
    expect(currentMotion()).toBe('auto');
    expect(toggleOn('celebrate')).toBe(true);
    applyMotion('reduced', true); // b's own choice goes to b's profile, not into the shared key
    expect(localStorage.getItem('pmis.motion')).toBe('reduced'); // unchanged: still the pre-feature value
    expect(currentMotion()).toBe('reduced'); // via b's own (cached) profile value, not the legacy key
    markMigration('b', { state: 'declined', at: Date.now() });
    setMigrationUser('a'); // a comes back: the confirmation on this browser still holds
    expect(legacyConfirmed()).toBe(true);
  });

  it('the explicit choice can still read the legacy data for an import while live state ignores it', () => {
    seedLegacy();
    setMigrationUser('b');
    expect(legacyConfirmed()).toBe(false);
    expect(exportRecordMemory()?.pins).toEqual([foreign]); // the dialog's only read path
    expect(legacyOffToggles()).toEqual(['celebrate']);
    expect(toggleOn('celebrate')).toBe(true);
  });
});
