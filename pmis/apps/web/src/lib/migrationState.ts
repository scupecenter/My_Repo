import { loadPref, savePref } from './localPref';

/**
 * UX-13 phase 6: the decision state of the explicit migration choice, per account AND per browser. The marker key carries
 * the user id and lives only in this browser's storage; nothing about the decision is written to the server, so a "no" or
 * "not now" here never suppresses the same account's open choice on another device, and no device tracking is introduced.
 *
 * `legacyConfirmed()` is the single gate for every unscoped legacy key (`pmis.records.*`, `pmis.recentfilters.*`, the
 * toggle keys, `pmis.motion`, `pmis.nav.*`): only an account that confirmed ownership on THIS browser may read or write
 * them. For everyone else the app behaves as if those keys were not there (server state or defaults), so one account's
 * preferences can never surface in another account's session on a shared browser.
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

/** The account of the signed-in shell (null when signed out); bound by MigrationChoice while the shell is mounted. */
let currentUser: string | null = null;
export function setMigrationUser(id: string | null): void {
  currentUser = id;
}

/**
 * The ownership gate for every unscoped legacy key: true only when the bound account confirmed on THIS browser that the
 * legacy data is theirs (a completed import). False while signed out, before the answer, after a defer and after a decline.
 */
export function legacyConfirmed(): boolean {
  return currentUser !== null && migrationMarker(currentUser)?.state === 'imported';
}
