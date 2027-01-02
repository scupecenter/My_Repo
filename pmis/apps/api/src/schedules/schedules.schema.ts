import { z } from 'zod';
import { RUN_NOW_CODES } from '../common/job-hours';

const h = z.number().int().min(0).max(23);

/** PUT /settings/schedules body (contract 0.15.2772). The database checks the same range again. */
export const jobHoursPutSchema = z
  .object({ reason: z.string().trim().min(3).max(1000), daily: h, storage_purge: h, malware_rescan: h, integrity: h })
  .strict();

/** POST /settings/schedules/run-now body. */
export const runNowSchema = z.object({ code: z.enum(RUN_NOW_CODES), reason: z.string().trim().min(3).max(1000) }).strict();
