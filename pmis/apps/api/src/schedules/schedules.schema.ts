import { z } from 'zod';
import { RUN_NOW_CODES } from '../common/job-hours';
import { JOB_LATE_MAX, JOB_LATE_MIN } from './job-late';

const h = z.number().int().min(0).max(23);

/** PUT /settings/schedules body (contract 0.15.2772). The database checks the same range again. */
export const jobHoursPutSchema = z
  .object({ reason: z.string().trim().min(3).max(1000), daily: h, storage_purge: h, malware_rescan: h, integrity: h })
  .strict();

/** POST /settings/schedules/run-now body. */
export const runNowSchema = z.object({ code: z.enum(RUN_NOW_CODES), reason: z.string().trim().min(3).max(1000) }).strict();

const late = z.number().int().min(JOB_LATE_MIN).max(JOB_LATE_MAX);

/** PUT /settings/schedules/late-after body (contract 0.15.2778). Hours 1 to 168; the database checks the same range again. */
export const jobLatePutSchema = z
  .object({ reason: z.string().trim().min(3).max(1000), daily: late, notification_policy: late, storage_purge: late, malware_rescan: late, integrity: late })
  .strict();
