import { exportRecordMemory } from './recordMemory';
import { legacyRecentFilters } from './recentFilters';
import { legacyOffToggles } from './toggles';
import type { ToggleKey } from './appearance';
import type { ServerMemory } from '@/api/userMemory';

/**
 * UX-13 phase 6 (owner-approved 2026-11-30, relayed by the reviewer): the payload and import helpers of the explicit,
 * ownership-confirmed migration choice. The decision state and the ownership gate live in lib/migrationState.
 * The unscoped legacy keys are read ONLY here, for the dialog the person explicitly answers, and they are never written
 * by anything (deletion stays deferred: they wait, untouched, until the separate cleanup decision).
 */
export { MIGRATION_DEFER_DAYS, markMigration, migrationDue, migrationMarker, setMigrationUser } from './migrationState';
export type { MigrationMarker } from './migrationState';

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
