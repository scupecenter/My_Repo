import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyFileLimits, COMPANY_FILE_TYPES_DEFAULT, fileLimit, FILE_LIMIT_DEFAULTS, FILE_LIMIT_RANGES, resetFileLimits, type FileLimitKey } from '../src/file-limits/file-limits';
import { fileLimitsPutSchema } from '../src/file-limits/file-limits.schema';

/** Settings review item 5 (migration 2771): the files and exports limits. Pure checks, no database. */
const sql = readFileSync(join(__dirname, '..', 'prisma', 'migrations', '12245_upload_surface_limits', 'migration.sql'), 'utf8');
const keys = Object.keys(FILE_LIMIT_DEFAULTS) as FileLimitKey[];

describe('file limits', () => {
  afterEach(() => resetFileLimits());

  it('defaults are the former code values and the SQL defaults match the code', () => {
    expect(FILE_LIMIT_DEFAULTS).toEqual({
      company_file_max_mb: 25, media_export_max_items: 1000, presence_minutes: 5, finance_scan_max_rows: 200,
      upload_rate_per_minute: 30, upload_quota_mb_per_day: 1024,
    });
    const json = /d jsonb := '(\{[^']+\})'::jsonb/.exec(sql)![1]!;
    expect(JSON.parse(json)).toEqual({ ...FILE_LIMIT_DEFAULTS, company_file_allowed_types: COMPANY_FILE_TYPES_DEFAULT });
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
    const ok = {
      reason: 'Because', company_file_max_mb: 25, media_export_max_items: 1000, presence_minutes: 5, finance_scan_max_rows: 200,
      upload_rate_per_minute: 30, upload_quota_mb_per_day: 1024, company_file_allowed_types: ['pdf', 'png'],
    };
    expect(fileLimitsPutSchema.safeParse(ok).success).toBe(true);
    // 12245: a company file never exceeds 50 MB in memory, and a type outside the provable set is refused.
    expect(fileLimitsPutSchema.safeParse({ ...ok, company_file_max_mb: 51 }).success).toBe(false);
    expect(fileLimitsPutSchema.safeParse({ ...ok, company_file_allowed_types: ['exe'] }).success).toBe(false);
    expect(fileLimitsPutSchema.safeParse({ ...ok, company_file_allowed_types: [] }).success).toBe(false);
    expect(fileLimitsPutSchema.safeParse({ ...ok, presence_minutes: 0 }).success).toBe(false);
    expect(fileLimitsPutSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    const noReason: Record<string, unknown> = { ...ok };
    delete noReason.reason;
    expect(fileLimitsPutSchema.safeParse(noReason).success).toBe(false);
  });
});
