/**
 * CON-14: file storage, malware scan and backup destinations are set by an
 * admin in Settings — never environment only. A destination declares its
 * driver and non-secret config; keys are sealed in the vault and only a
 * sealed reference is stored, never returned. Switching the active storage
 * driver runs a background copy with checksum verification and cuts over
 * only when every object is copied and verified, so switching from disk to
 * MinIO keeps every file readable. Backup destinations (S3 or SFTP) carry
 * an encryption key id, schedule, retention lock, Test and last restore
 * test. The host agent reads its target through a one-time token.
 */
export type DestinationKind = 'storage' | 'backup' | 'scan';
export type DestinationDriver = 'local' | 's3' | 'sftp' | 'clamd';

export interface StorageDestination {
  id: string;
  kind: DestinationKind;
  driver: DestinationDriver;
  name: string;
  config: Record<string, unknown>;
  /** Sealed vault reference; the secret itself is never stored or returned. */
  secret_ref: string | null;
  encryption_key_id: string | null;
  schedule: string | null;
  retention_lock_days: number | null;
  is_active: boolean;
  last_test_at: string | null;
  last_test_status: string | null;
  last_restore_test_at: string | null;
  last_restore_test_status: string | null;
}

const DRIVERS: Record<DestinationKind, DestinationDriver[]> = {
  storage: ['local', 's3'],
  backup: ['s3', 'sftp'],
  scan: ['clamd'],
};

const REQUIRED: Partial<Record<DestinationDriver, string[]>> = {
  local: ['directory'],
  s3: ['endpoint', 'bucket', 'access_key_id'],
  sftp: ['host', 'username', 'remote_path'],
  clamd: ['host', 'port'],
};

/** Plain validation errors (empty = valid); secrets never required in config. */
export function validateDestination(d: {
  kind: DestinationKind; driver: DestinationDriver;
  config: Record<string, unknown>; encryption_key_id?: string | null;
  retention_lock_days?: number | null;
}): string[] {
  const errors: string[] = [];
  if (!DRIVERS[d.kind]?.includes(d.driver)) {
    errors.push(`${d.driver} is not a ${d.kind} driver`);
    return errors;
  }
  for (const field of REQUIRED[d.driver] ?? []) {
    const v = d.config[field];
    if (v === undefined || v === null || String(v).trim() === '') {
      errors.push(`${field} is required`);
    }
  }
  if (d.driver === 's3') {
    const endpoint = String(d.config.endpoint ?? '');
    if (endpoint && !/^https?:\/\/[^/\s]+/.test(endpoint)) {
      errors.push('endpoint must be an http(s) URL (MinIO/S3)');
    }
  }
  for (const k of Object.keys(d.config)) {
    if (/secret|password|private_key/i.test(k)) {
      errors.push(`${k} must be sealed in the vault, not stored in config`);
    }
  }
  if (d.kind === 'backup') {
    if (!d.encryption_key_id) errors.push('encryption_key_id is required for backup');
    if (d.retention_lock_days != null
      && (!Number.isInteger(d.retention_lock_days) || d.retention_lock_days < 0)) {
      errors.push('retention_lock_days must be a non-negative integer');
    }
  }
  return errors;
}

export interface CutoverState {
  total_objects: number;
  copied_objects: number;
  checksum_mismatches: number;
  failed_objects: number;
}

/** Cut-over only when the background copy is complete and verified. */
export function cutoverReady(s: CutoverState): boolean {
  return s.total_objects >= 0
    && s.copied_objects >= s.total_objects
    && s.checksum_mismatches === 0
    && s.failed_objects === 0;
}

export function cutoverProgress(s: CutoverState): number {
  if (s.total_objects === 0) return 100;
  return Math.min(100, Math.floor((s.copied_objects / s.total_objects) * 100));
}

/** Next copy batch keys (background copy, resumable, never all at once). */
export function nextCopyBatch<T>(pending: T[], batchSize = 100): T[] {
  return pending.slice(0, Math.max(1, batchSize));
}

/** Retention lock: a locked backup cannot be deleted before its lock ends. */
export function retentionLocked(
  createdAt: string, retentionLockDays: number | null, now: Date = new Date(),
): boolean {
  if (!retentionLockDays) return false;
  const until = new Date(createdAt).getTime() + retentionLockDays * 24 * 60 * 60 * 1000;
  return now.getTime() < until;
}

/** Schedule due check for daily/weekly backup schedules. */
export function backupDue(
  schedule: string | null, lastRunAt: string | null, now: Date = new Date(),
): boolean {
  if (!schedule) return false;
  if (!lastRunAt) return true;
  const ageMs = now.getTime() - new Date(lastRunAt).getTime();
  if (schedule === 'daily') return ageMs >= 24 * 60 * 60 * 1000;
  if (schedule === 'weekly') return ageMs >= 7 * 24 * 60 * 60 * 1000;
  return false;
}

/** Activation requires a passed Test under 24 hours old (same rule as CON-16). */
export function destinationActivatable(d: StorageDestination, now: Date = new Date()): boolean {
  if (d.last_test_status !== 'ok' || !d.last_test_at) return false;
  const age = now.getTime() - new Date(d.last_test_at).getTime();
  return age >= 0 && age < 24 * 60 * 60 * 1000;
}
