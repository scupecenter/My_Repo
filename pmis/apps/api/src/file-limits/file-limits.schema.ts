import { z } from 'zod';
import { FILE_LIMIT_RANGES } from './file-limits';

const n = (k: keyof typeof FILE_LIMIT_RANGES) => z.number().int().min(FILE_LIMIT_RANGES[k][0]).max(FILE_LIMIT_RANGES[k][1]);

/** PUT /settings/file-limits body (contract 0.15.2771; ARCH46-24 keys optional so an older client keeps the saved values). The database checks the same ranges again. */
export const fileLimitsPutSchema = z
  .object({
    reason: z.string().trim().min(3).max(1000),
    company_file_max_mb: n('company_file_max_mb'),
    media_export_max_items: n('media_export_max_items'),
    presence_minutes: n('presence_minutes'),
    finance_scan_max_rows: n('finance_scan_max_rows'),
    upload_max_mb: n('upload_max_mb').optional(),
    upload_concurrent_max: n('upload_concurrent_max').optional(),
    upload_inflight_max_mb: n('upload_inflight_max_mb').optional(),
    json_body_max_kb: n('json_body_max_kb').optional(),
    ai_doc_json_max_mb: n('ai_doc_json_max_mb').optional(),
    ai_visual_json_max_mb: n('ai_visual_json_max_mb').optional(),
    ai_concurrent_max: n('ai_concurrent_max').optional(),
  })
  .strict();
