/**
 * Point 28 (backup half): when the scheduled daily backup is due.
 * Catch-up, not minute-exact: at or after the scheduled hour, once a day on
 * success. A failed run is retried the same day after one hour, at most
 * three attempts a day in total, so a transient destination failure does not
 * silently skip the whole day and a broken destination is not hammered every
 * minute. The attempt count travels in last_run (executeBackup records it).
 */
export const BACKUP_MAX_ATTEMPTS_PER_DAY = 3;
export const BACKUP_RETRY_AFTER_MS = 60 * 60_000;

export interface BackupLastRun {
  at?: unknown;
  ok?: unknown;
  attempts?: unknown;
}

export function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

export function backupDue(input: {
  enabled: boolean;
  scheduleHour: number;
  lastRun: BackupLastRun | null | undefined;
  now: Date;
}): boolean {
  if (!input.enabled || input.now.getHours() < input.scheduleHour) return false;
  const lastAt = typeof input.lastRun?.at === 'string' ? new Date(input.lastRun.at) : null;
  if (!lastAt || Number.isNaN(lastAt.getTime()) || localDateKey(lastAt) !== localDateKey(input.now)) return true;
  if (input.lastRun?.ok === true) return false;
  const attempts = typeof input.lastRun?.attempts === 'number' ? input.lastRun.attempts : 1;
  if (attempts >= BACKUP_MAX_ATTEMPTS_PER_DAY) return false;
  return input.now.getTime() - lastAt.getTime() >= BACKUP_RETRY_AFTER_MS;
}

/** The attempt number a run starting now records in last_run. */
export function nextBackupAttempt(lastRun: BackupLastRun | null | undefined, now: Date): number {
  const lastAt = typeof lastRun?.at === 'string' ? new Date(lastRun.at) : null;
  if (!lastAt || Number.isNaN(lastAt.getTime()) || localDateKey(lastAt) !== localDateKey(now)) return 1;
  return (typeof lastRun?.attempts === 'number' ? lastRun.attempts : 1) + 1;
}
