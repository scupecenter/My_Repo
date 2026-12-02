/**
 * Job lateness limits (migration 2778, setting jobs.late_after): hours without a good run after which Settings > Data > Schedules shows a job as late.
 * The same defaults are in job_late_after_json() in SQL; a test compares them. The check only reports; it sends nothing and stops nothing.
 */
export const JOB_LATE_DEFAULTS = {
  daily: 26,
  notification_policy: 3,
  storage_purge: 26,
  malware_rescan: 26,
  integrity: 26,
} as const;

export type JobLateKey = keyof typeof JOB_LATE_DEFAULTS;
export const JOB_LATE_KEYS = Object.keys(JOB_LATE_DEFAULTS) as JobLateKey[];
export const JOB_LATE_MIN = 1;
export const JOB_LATE_MAX = 168;
export type JobLateState = 'ok' | 'late' | 'never' | 'switched_off';
