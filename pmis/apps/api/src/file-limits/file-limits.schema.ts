import { z } from 'zod';
import { FILE_LIMIT_RANGES } from './file-limits';

const n = (k: keyof typeof FILE_LIMIT_RANGES) => z.number().int().min(FILE_LIMIT_RANGES[k][0]).max(FILE_LIMIT_RANGES[k][1]);

/** PUT /settings/file-limits body (contract 0.15.2771). The database checks the same ranges again. */
export const fileLimitsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    company_file_max_mb: n('company_file_max_mb'),
    media_export_max_items: n('media_export_max_items'),
    presence_minutes: n('presence_minutes'),
    finance_scan_max_rows: n('finance_scan_max_rows'),
    export_link_days: n('export_link_days'),
    import_max_chunk_failures: n('import_max_chunk_failures'),
  })
  .strict();
