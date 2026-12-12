/**
 * ConnectMobile offline briefcase contract: what the device keeps for
 * offline work and how the store behaves, storage-agnostic (the shell backs it
 * with encrypted SQLite; the key lives in the platform keystore, never in the
 * briefcase itself). Rules come from settings.offline: the briefcase exists
 * only when offline.enabled, holds at most briefcaseHorizonDays of records,
 * follows attachmentPolicy and maxBriefcaseMb, syncs on Wi-Fi only when asked,
 * and never carries approvals (sync.ts keeps them online-only).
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
