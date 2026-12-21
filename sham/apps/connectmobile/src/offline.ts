/**
 * ConnectMobile offline briefcase contract: what the device keeps for
 * offline work and how the store behaves, storage-agnostic (the shell backs it
 * with encrypted SQLite; the key lives in the platform keystore, never in the
 * briefcase itself). Rules come from settings.offline: the briefcase exists
 * only when offline.enabled, holds at most briefcaseHorizonDays of records,
 * follows attachmentPolicy and maxBriefcaseMb, syncs on Wi-Fi only when asked,
 * never carries approvals (sync.ts keeps them online-only), and settles a
 * sync conflict by settings.offline.conflictRule (manual review by default;
 * automatic resolution only when an admin enables it).
 */
import type { ConnectMobileSettings } from './settings.js';

export interface BriefcaseEntry {
  /** Register key or entity kind (site, document, dashboard answer, ...). */
  kind: string;
  id: string;
  /** Server version at fetch; a write is refused when the server moved on (If-Match, same as web). */
  version: string;
  /** ISO time the entry was fetched; eviction is measured against this. */
  fetchedAt: string;
  sizeBytes: number;
  attachmentLevel: 'none' | 'thumbnails' | 'full';
}

export interface BriefcaseState {
  entries: readonly BriefcaseEntry[];
  totalBytes: number;
}

/** What a new fetch may store under the settings; approvals and security doors are never briefcase content. */
export function mayStore(
  settings: ConnectMobileSettings,
  entry: BriefcaseEntry,
  state: BriefcaseState,
): { ok: true } | { ok: false; reason: 'offline_off' | 'attachments_off' | 'over_budget' } {
  if (!settings.enabled || !settings.offline.enabled) return { ok: false, reason: 'offline_off' };
  if (settings.offline.attachmentPolicy === 'none' && entry.attachmentLevel !== 'none')
    return { ok: false, reason: 'attachments_off' };
  if (settings.offline.attachmentPolicy === 'thumbnails' && entry.attachmentLevel === 'full')
    return { ok: false, reason: 'attachments_off' };
  if (state.totalBytes + entry.sizeBytes > settings.offline.maxBriefcaseMb * 1024 * 1024)
    return { ok: false, reason: 'over_budget' };
  return { ok: true };
}

/** Entries past the horizon, oldest fetch first; the shell deletes these on every sync pass. */
export function evictable(settings: ConnectMobileSettings, state: BriefcaseState, now: string): BriefcaseEntry[] {
  const cutoff = Date.parse(now) - settings.offline.briefcaseHorizonDays * 86_400_000;
  return state.entries
    .filter((e) => Date.parse(e.fetchedAt) < cutoff)
    .sort((a, b) => (a.fetchedAt < b.fetchedAt ? -1 : 1));
}

/** Wi-Fi-only rule: a sync pass starts only when the network allows it under the settings. */
export function syncAllowedOn(settings: ConnectMobileSettings, network: 'wifi' | 'cellular' | 'none'): boolean {
  if (network === 'none') return false;
  if (settings.offline.wifiOnlySync && network !== 'wifi') return false;
  return true;
}

/** Kill-switch rule: the switch stops sync and sign-in but the briefcase and the queue are preserved. */
export function onKillSwitch(state: BriefcaseState): BriefcaseState {
  return { ...state };
}

/** One side of a sync conflict: the version identity and when that side last changed. */
export interface OfflineConflictSide {
  version: string;
  /** ISO time this side was last written; compared only by the last_write_wins rule. */
  updatedAt: string;
}

export interface OfflineConflictResolution {
  /** The rule that settled (or holds) the conflict. */
  decision: 'manual_review' | 'server_wins' | 'client_wins' | 'last_write_wins';
  /** The winning side, or null while the conflict waits for manual review. */
  winner: 'local' | 'server' | null;
  /** Keep the losing (or both, while under review) versions instead of discarding one. */
  keepBothVersions: boolean;
  /** Tell the user a conflict happened (central notifications unit topics/methods). */
  notify: boolean;
  autoResolved: boolean;
}

/**
 * Settle a sync conflict under settings.offline.conflictRule. The safe default
 * is manual review: nothing is overwritten, both versions are kept and the
 * user is notified. Automatic resolution happens only when an admin turned
 * autoResolve on AND chose a non-manual rule; last_write_wins falls back to
 * manual review on a tie or an unreadable timestamp, so a conflict is never
 * settled by guessing. Approvals never reach here (online-only).
 */
export function resolveConflict(
  settings: ConnectMobileSettings,
  local: OfflineConflictSide,
  server: OfflineConflictSide,
): OfflineConflictResolution {
  const c = settings.offline.conflictRule;
  const manual: OfflineConflictResolution = {
    decision: 'manual_review',
    winner: null,
    keepBothVersions: true,
    notify: c.notifyOnConflict,
    autoResolved: false,
  };
  if (!c.autoResolve || c.rule === 'manual_review') return manual;
  const auto = (decision: OfflineConflictResolution['decision'], winner: 'local' | 'server'): OfflineConflictResolution => ({
    decision,
    winner,
    keepBothVersions: c.keepBothVersions,
    notify: c.notifyOnConflict,
    autoResolved: true,
  });
  if (c.rule === 'server_wins') return auto('server_wins', 'server');
  if (c.rule === 'client_wins') return auto('client_wins', 'local');
  const localAt = Date.parse(local.updatedAt);
  const serverAt = Date.parse(server.updatedAt);
  if (!Number.isFinite(localAt) || !Number.isFinite(serverAt) || localAt === serverAt) return manual;
  return auto('last_write_wins', localAt > serverAt ? 'local' : 'server');
}
