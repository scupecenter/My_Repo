import { loadPref, savePref } from './localPref';
import { exportRecordMemory } from './recordMemory';
import { legacyRecentFilters } from './recentFilters';
import { legacyOffToggles } from './toggles';
import type { ToggleKey } from './appearance';
import type { ServerMemory } from '@/api/userMemory';

/**
 * UX-13 phase 6 (owner-approved 2026-11-30, relayed by the reviewer): the explicit, ownership-confirmed migration choice for
 * the legacy browser keys that carry no user id (`pmis.records.*`, `pmis.recentfilters.*`, the toggle keys). They are offered
 * to the signed-in person once, imported only after they confirm the data is theirs, and otherwise left exactly as they are.
 *
 * Decision markers are per account AND per browser: the key carries the user id and lives only in this browser's storage.
 * Nothing is written to the server profile about the decision itself, so a "no" or "not now" here never suppresses the
 * unresolved choice of the same account on another device, and no device tracking is introduced. Deletion of the legacy keys
 * stays deferred (a separate decision); nothing here removes a key.
 */
export type MigrationMarker =
  | { state: 'deferred'; until: number }
  | { state: 'declined'; at: number }
  | { state: 'imported'; at: number };

/** Documented product convenience of phase 6 (a proposed default, not a standing user rule): "Not now" asks again after this many days. */
export const MIGRATION_DEFER_DAYS = 7;

const key = (userId: string) => `pmis.ux13.migration.${userId}`;

/** The stored decision of this account on this browser; null when it was never asked. */
export function migrationMarker(userId: string): MigrationMarker | null {
  const m = loadPref<MigrationMarker | null>(key(userId), null);
  if (!m || typeof m !== 'object' || typeof (m as MigrationMarker).state !== 'string') return null;
  return m;
}

export function markMigration(userId: string, m: MigrationMarker): void {
  savePref(key(userId), m);
}

/** True when this account on this browser should see the choice now: never asked, or the defer window has ended. */
export function migrationDue(userId: string, now = Date.now()): boolean {
  const m = migrationMarker(userId);
  if (!m) return true;
  return m.state === 'deferred' && typeof m.until === 'number' && m.until <= now;
}

export type LegacyMigrationPayload = { memory: ServerMemory; offToggles: ToggleKey[] };

/**
 * The unscoped legacy data this browser still holds, shaped for an explicit import; null when there is nothing to offer.
 * Reads only the unscoped legacy keys - never another account's user-scoped stores.
 */
export function legacyMigrationPayload(): LegacyMigrationPayload | null {
  const memory: ServerMemory = {};
  const records = exportRecordMemory();
  if (records) memory.records = records;
  Object.assign(memory, legacyRecentFilters());
  const offToggles = legacyOffToggles();
  return Object.keys(memory).length || offToggles.length ? { memory, offToggles } : null;
}

/**
 * The toggle part of an import: a legacy "off" is offered only for a dimension the profile does not hold yet, so a value
 * already on the server always wins (the server copy is never overwritten).
 */
export function toggleImportPatch(offToggles: ToggleKey[], uiPrefs: Record<string, unknown>): Record<string, string> {
  const patch: Record<string, string> = {};
  for (const k of offToggles) if (!(k in (uiPrefs ?? {}))) patch[k] = 'off';
  return patch;
}

/** Manual reopen (Profile > Appearance): the signed-in shell registers its dialog here. Reopening never clears a marker. */
let opener: (() => void) | null = null;
export function setMigrationOpener(fn: (() => void) | null): void {
  opener = fn;
}
export function openMigrationChoice(): void {
  opener?.();
}
