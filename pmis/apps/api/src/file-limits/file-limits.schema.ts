import { z } from 'zod';
import { COMPANY_FILE_TYPE_CHOICES, FILE_LIMIT_RANGES } from './file-limits';

const n = (k: keyof typeof FILE_LIMIT_RANGES) => z.number().int().min(FILE_LIMIT_RANGES[k][0]).max(FILE_LIMIT_RANGES[k][1]);

/** PUT /settings/file-limits body (contract 0.15.2771). The database checks the same ranges again. */
export const fileLimitsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    company_file_max_mb: n('company_file_max_mb'),
    media_export_max_items: n('media_export_max_items'),
    presence_minutes: n('presence_minutes'),
    finance_scan_max_rows: n('finance_scan_max_rows'),
    upload_rate_per_minute: n('upload_rate_per_minute').optional(),
    upload_quota_mb_per_day: n('upload_quota_mb_per_day').optional(),
    company_file_allowed_types: z.array(z.enum(COMPANY_FILE_TYPE_CHOICES)).min(1).max(COMPANY_FILE_TYPE_CHOICES.length).optional(),
  })
  .strict();
