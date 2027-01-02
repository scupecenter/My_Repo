import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyFileLimits, fileLimit, FILE_LIMIT_DEFAULTS, FILE_LIMIT_RANGES, resetFileLimits, type FileLimitKey } from '../src/file-limits/file-limits';
import { fileLimitsPutSchema } from '../src/file-limits/file-limits.schema';

/** Settings review item 5 (migration 2771) + ARCH46-24 (migration 12624): the files, exports, upload and AI limits. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '202701021208_upload_ai_streaming_limits', 'migration.sql'), 'utf8');
const keys = Object.keys(FILE_LIMIT_DEFAULTS) as FileLimitKey[];

describe('file limits', () => {
  afterEach(() => resetFileLimits());

  it('defaults are the former code values and the SQL defaults match the code', () => {
    expect(FILE_LIMIT_DEFAULTS).toEqual({ company_file_max_mb: 25, media_export_max_items: 1000, presence_minutes: 5, finance_scan_max_rows: 200, upload_max_mb: 200, upload_concurrent_max: 8, upload_inflight_max_mb: 512, json_body_max_kb: 100, ai_doc_json_max_mb: 15, ai_visual_json_max_mb: 56, ai_concurrent_max: 4 });
    const json = /d jsonb := '(\{[^']+\})'::jsonb/.exec(sql)![1]!;
    expect(JSON.parse(json)).toEqual(FILE_LIMIT_DEFAULTS);
  });

  it('the SQL ranges match the code ranges', () => {
    for (const k of keys) {
      const [lo, hi] = FILE_LIMIT_RANGES[k];
      const re = new RegExp(`(?:WHEN '${k}' THEN|ELSE) (\\d+)`, 'g');
      const found = [...sql.matchAll(re)].map((m) => Number(m[1]));
      expect(found, k).toContain(lo);
      expect(found, k).toContain(hi);
    }
  });

  it('reads the default until a value is applied, ignores a value out of range, and resets', () => {
    expect(fileLimit('company_file_max_mb')).toBe(25);
    applyFileLimits({ company_file_max_mb: 40, presence_minutes: 90, media_export_max_items: 'x', finance_scan_max_rows: 300 });
    expect(fileLimit('company_file_max_mb')).toBe(40);
    expect(fileLimit('presence_minutes')).toBe(5);
    expect(fileLimit('media_export_max_items')).toBe(1000);
    expect(fileLimit('finance_scan_max_rows')).toBe(300);
    resetFileLimits();
    expect(fileLimit('company_file_max_mb')).toBe(25);
  });

  it('the PUT body is strict: every key, whole numbers inside the range, a reason', () => {
    const ok = { reason: 'Because', company_file_max_mb: 25, media_export_max_items: 1000, presence_minutes: 5, finance_scan_max_rows: 200, upload_max_mb: 200, upload_concurrent_max: 8, upload_inflight_max_mb: 512, json_body_max_kb: 100, ai_doc_json_max_mb: 15, ai_visual_json_max_mb: 56, ai_concurrent_max: 4 };
    expect(fileLimitsPutSchema.safeParse(ok).success).toBe(true);
    expect(fileLimitsPutSchema.safeParse({ ...ok, company_file_max_mb: 201 }).success).toBe(false);
    expect(fileLimitsPutSchema.safeParse({ ...ok, presence_minutes: 0 }).success).toBe(false);
    expect(fileLimitsPutSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    // ARCH46-24: 0 removes a limit without switching its feature off; the keys may be omitted (saved values kept)
    expect(fileLimitsPutSchema.safeParse({ ...ok, upload_max_mb: 0, upload_concurrent_max: 0, upload_inflight_max_mb: 0, ai_concurrent_max: 0 }).success).toBe(true);
    expect(fileLimitsPutSchema.safeParse({ ...ok, upload_max_mb: 1025 }).success).toBe(false);
    expect(fileLimitsPutSchema.safeParse({ ...ok, json_body_max_kb: 15 }).success).toBe(false);
    const olderClient: Record<string, unknown> = { ...ok };
    delete olderClient.upload_max_mb;
    delete olderClient.ai_concurrent_max;
    expect(fileLimitsPutSchema.safeParse(olderClient).success).toBe(true);
    const noReason: Record<string, unknown> = { ...ok };
    delete noReason.reason;
    expect(fileLimitsPutSchema.safeParse(noReason).success).toBe(false);
  });
});
