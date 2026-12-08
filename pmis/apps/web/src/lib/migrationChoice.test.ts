import { beforeEach, describe, expect, it } from 'vitest';
import {
  MIGRATION_DEFER_DAYS,
  legacyMigrationPayload,
  markMigration,
  migrationDue,
  migrationMarker,
  openMigrationChoice,
  setMigrationOpener,
  toggleImportPatch,
} from './migrationChoice';
import { recentLegacyKey } from './recentFilters';
import { TOGGLE_LEGACY } from './toggles';
import type { RecRef } from './recordMemory';

const ref: RecRef = { kind: 'site', id: 's1', code: 'S-1', name: 'Site One', path: '/sites/s1' };

beforeEach(() => { localStorage.clear(); setMigrationOpener(null); });

describe('migrationChoice markers (UX-13 phase 6)', () => {
  it('is per account: a decision of one account never suppresses the choice of another account on the same browser', () => {
    markMigration('a', { state: 'declined', at: Date.now() });
    expect(migrationDue('a')).toBe(false);
    expect(migrationDue('b')).toBe(true); // same browser, another account: still pending
    expect(migrationMarker('b')).toBeNull();
  });

  it('defers for the documented window and asks again once it ends', () => {
    const now = Date.now();
    markMigration('a', { state: 'deferred', until: now + MIGRATION_DEFER_DAYS * 86_400_000 });
    expect(migrationDue('a', now + 1000)).toBe(false);
    expect(migrationDue('a', now + MIGRATION_DEFER_DAYS * 86_400_000 + 1)).toBe(true);
  });

  it('stays quiet after an import or a decline, and never treats a stored marker of another shape as decided', () => {
    markMigration('a', { state: 'imported', at: Date.now() });
    expect(migrationDue('a')).toBe(false);
    localStorage.setItem('pmis.ux13.migration.c', JSON.stringify('garbage'));
    expect(migrationMarker('c')).toBeNull();
    expect(migrationDue('c')).toBe(true);
  });

  it('manual reopen goes through the registered opener and clears nothing', () => {
    let opened = 0;
    setMigrationOpener(() => { opened++; });
    openMigrationChoice();
    expect(opened).toBe(1);
    expect(migrationMarker('a')).toBeNull();
  });
});

describe('legacyMigrationPayload (UX-13 phase 6)', () => {
  it('is null on a clean browser', () => {
    expect(legacyMigrationPayload()).toBeNull();
  });

  it('collects the unscoped legacy record memory, recent filters and off toggles', () => {
    localStorage.setItem('pmis.records.pins', JSON.stringify([ref]));
    localStorage.setItem(recentLegacyKey('sites'), JSON.stringify([{ q: 'old' }]));
    localStorage.setItem(TOGGLE_LEGACY.celebrate, JSON.stringify(false));
    const p = legacyMigrationPayload();
    expect(p?.memory.records).toMatchObject({ pins: [ref] });
    expect(p?.memory['recent_filters.sites']).toEqual([{ q: 'old' }]);
    expect(p?.offToggles).toEqual(['celebrate']);
  });

  it('ignores empty legacy stores', () => {
    localStorage.setItem('pmis.records.pins', JSON.stringify([]));
    localStorage.setItem(recentLegacyKey('sites'), JSON.stringify([]));
    expect(legacyMigrationPayload()).toBeNull();
  });
});

describe('toggleImportPatch (server copy wins)', () => {
  it('offers only the dimensions the profile does not hold yet', () => {
    expect(toggleImportPatch(['celebrate', 'swipe'], { celebrate: 'on' })).toEqual({ swipe: 'off' });
    expect(toggleImportPatch(['celebrate'], { celebrate: 'off' })).toEqual({});
    expect(toggleImportPatch([], {})).toEqual({});
  });
});
