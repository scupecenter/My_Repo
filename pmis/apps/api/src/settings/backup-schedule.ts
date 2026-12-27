/**
 * Point 28 (backup half): when the scheduled daily backup is due.
 * Catch-up, not minute-exact: at or after the scheduled hour, once a day on
 * success. A failed run is retried the same day after one hour, at most
 * three attempts a day in total, so a transient destination failure does not
 * silently skip the whole day and a broken destination is not hammered every
 * minute. The attempt count travels in last_run (executeBackup records it)
 * and counts scheduled attempts only: a manual run-now neither spends nor
 * resets the day's scheduled retries (it preserves the count it found).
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

function lastAtOf(lastRun: BackupLastRun | null | undefined): Date | null {
  const d = typeof lastRun?.at === 'string' ? new Date(lastRun.at) : null;
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

/** A stored count that is not a non-negative integer counts as one attempt;
 * an explicit 0 is a manual run before any scheduled attempt today. */
function attemptsOf(lastRun: BackupLastRun | null | undefined): number {
  const a = lastRun?.attempts;
  return typeof a === 'number' && Number.isInteger(a) && a >= 0 ? a : 1;
}

export function backupDue(input: {
  enabled: boolean;
  scheduleHour: number;
  lastRun: BackupLastRun | null | undefined;
  now: Date;
}): boolean {
  if (!input.enabled || input.now.getHours() < input.scheduleHour) return false;
  const lastAt = lastAtOf(input.lastRun);
  if (!lastAt || localDateKey(lastAt) !== localDateKey(input.now)) return true;
  if (input.lastRun?.ok === true) return false;
  const attempts = attemptsOf(input.lastRun);
  if (attempts >= BACKUP_MAX_ATTEMPTS_PER_DAY) return false;
  return input.now.getTime() - lastAt.getTime() >= BACKUP_RETRY_AFTER_MS;
}

/** The attempt number a scheduled run starting now records in last_run. */
export function nextBackupAttempt(lastRun: BackupLastRun | null | undefined, now: Date): number {
  const lastAt = lastAtOf(lastRun);
  if (!lastAt || localDateKey(lastAt) !== localDateKey(now)) return 1;
  return attemptsOf(lastRun) + 1;
}

/**
 * The attempt count a manual run-now records: today's scheduled count,
 * preserved unchanged, or 0 when no scheduled attempt ran today. A manual
 * failure therefore never exhausts the scheduled retries, and the retry
 * clock still runs from the manual failure recorded in last_run.
 */
export function preservedBackupAttempts(lastRun: BackupLastRun | null | undefined, now: Date): number {
  const lastAt = lastAtOf(lastRun);
  if (!lastAt || localDateKey(lastAt) !== localDateKey(now)) return 0;
  return typeof lastRun?.attempts === 'number' && Number.isInteger(lastRun.attempts) && lastRun.attempts >= 0
    ? lastRun.attempts : 1;
}

/** Latest recorded run among the enabled screen copies, or null. */
export function latestBackupRun(
  runs: readonly (BackupLastRun | null | undefined)[],
): BackupLastRun | null {
  let latest: BackupLastRun | null = null;
  let latestAt = -1;
  for (const run of runs) {
    const at = lastAtOf(run)?.getTime() ?? -1;
    if (run && at >= latestAt) { latest = run; latestAt = at; }
  }
  return latest;
}

/**
 * Due state for the screen copies together (pg_dump, pgBackRest, restic):
 * due at/after the hour while any enabled copy has no success today, except
 * that a failure today imposes the shared one-hour retry delay and the
 * three-attempt daily budget, so enabling another copy after a failure does
 * not hammer a broken destination every minute.
 */
export function screenBackupDue(input: {
  scheduleHour: number;
  now: Date;
  runs: readonly (BackupLastRun | null | undefined)[];
}): boolean {
  if (!input.runs.length || input.now.getHours() < input.scheduleHour) return false;
  const today = input.runs.map((run) => {
    const at = lastAtOf(run);
    return at && localDateKey(at) === localDateKey(input.now) ? run : null;
  });
  if (today.every((run) => run?.ok === true)) return false;
  const failures = today.filter((run) => run && run.ok !== true);
  if (!failures.length) return true;
  const latestFailure = latestBackupRun(failures);
  const failedAt = lastAtOf(latestFailure);
  if (!latestFailure || !failedAt) return true;
  if (attemptsOf(latestFailure) >= BACKUP_MAX_ATTEMPTS_PER_DAY) return false;
  return input.now.getTime() - failedAt.getTime() >= BACKUP_RETRY_AFTER_MS;
}
