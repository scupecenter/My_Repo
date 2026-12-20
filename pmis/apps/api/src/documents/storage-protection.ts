/**
 * The storage protection setting (file protection item 9, 2026-12-16):
 * signed download links and retention/auto-delete, one setting
 * (`storage.protection`) with full admin controls. Defaults keep today's
 * behaviour: links live 15 minutes and may be reused until they expire,
 * auto-delete is off and nothing is purged by age until an admin turns it on
 * with a retention period. The purge itself only ever removes objects no
 * record references (orphans, quarantined infected, stale pending scans) —
 * a referenced document file is never deleted by age, and a legal hold
 * always wins (the SQL selector enforces both).
 */
export interface StorageProtectionSettings {
  download_link_ttl_minutes: number;
  download_link_one_time: boolean;
  auto_delete_enabled: boolean;
  /** Days an unreferenced/quarantined object is kept before the purge may delete it; 0 = keep forever. */
  retention_days: number;
  purge_batch: number;
}

export const STORAGE_PROTECTION_DEFAULTS: StorageProtectionSettings = {
  download_link_ttl_minutes: 15,
  download_link_one_time: false,
  auto_delete_enabled: false,
  retention_days: 0,
  purge_batch: 200,
};

export const STORAGE_PROTECTION_RANGES = {
  download_link_ttl_minutes: [1, 1440],
  retention_days: [0, 3650],
  purge_batch: [1, 1000],
} as const;

let current: StorageProtectionSettings = { ...STORAGE_PROTECTION_DEFAULTS };

/** Replaces the cache with the values the database returned; out-of-range values keep the default. */
export function applyStorageProtectionSettings(values: Record<string, unknown>): void {
  const next = { ...STORAGE_PROTECTION_DEFAULTS };
  for (const k of Object.keys(STORAGE_PROTECTION_RANGES) as (keyof typeof STORAGE_PROTECTION_RANGES)[]) {
    const v = values[k];
    const [lo, hi] = STORAGE_PROTECTION_RANGES[k];
    if (typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi) next[k] = v;
  }
  if (typeof values.download_link_one_time === 'boolean') next.download_link_one_time = values.download_link_one_time;
  if (typeof values.auto_delete_enabled === 'boolean') next.auto_delete_enabled = values.auto_delete_enabled;
  current = next;
}

export function storageProtectionSettings(): StorageProtectionSettings {
  return current;
}

export function resetStorageProtectionSettings(): void {
  current = { ...STORAGE_PROTECTION_DEFAULTS };
}
