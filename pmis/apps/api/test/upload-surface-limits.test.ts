import { afterEach, describe, expect, it } from 'vitest';
import { checkUploadSurface, resetUploadSurfaceLimits } from '../src/common/upload-surface-limits';
import { applyFileLimits, companyFileAllowedTypes, resetFileLimits } from '../src/file-limits/file-limits';
import { COMPANY_FILE_MAX_BYTES } from '../src/contractors/company-records.service';

/** File protection items 4+5 (12245): the per-surface rate and daily quota, and the company type list. Pure checks, no database. */
describe('upload surface limits', () => {
  afterEach(() => { resetUploadSurfaceLimits(); resetFileLimits(); });

  it('the company in-memory receive ceiling is 50 MB, below the old 200 MB', () => {
    expect(COMPANY_FILE_MAX_BYTES).toBe(50 * 1024 * 1024);
  });

  it('the rate limit refuses past the settings number, per person and per surface, and frees after a minute', () => {
    const limits = { ratePerMinute: 2, quotaMbPerDay: 1024 };
    const t0 = Date.parse('2026-12-16T10:00:00Z');
    expect(checkUploadSurface('u1', 'connect-attachments', 10, t0, limits).rateRemaining).toBe(1);
    expect(checkUploadSurface('u1', 'connect-attachments', 10, t0 + 1000, limits).rateRemaining).toBe(0);
    expect(() => checkUploadSurface('u1', 'connect-attachments', 10, t0 + 2000, limits)).toThrowError(/at most 2 per minute/);
    // Another surface and another person keep their own allowance.
    expect(checkUploadSurface('u1', 'company-documents', 10, t0 + 2000, limits).rateRemaining).toBe(1);
    expect(checkUploadSurface('u2', 'connect-attachments', 10, t0 + 2000, limits).rateRemaining).toBe(1);
    expect(checkUploadSurface('u1', 'connect-attachments', 10, t0 + 61_000, limits).rateRemaining).toBe(1);
  });

  it('the daily quota refuses the upload that would pass it and does not record the refusal', () => {
    const limits = { ratePerMinute: 100, quotaMbPerDay: 1 };
    const t0 = Date.parse('2026-12-16T10:00:00Z');
    const left = checkUploadSurface('u1', 'company-documents', 600 * 1024, t0, limits);
    expect(left.quotaRemainingBytes).toBe(1024 * 1024 - 600 * 1024);
    expect(() => checkUploadSurface('u1', 'company-documents', 600 * 1024, t0 + 1000, limits)).toThrowError(/daily upload quota/);
    // The refused bytes were not spent: a file that fits the remainder still passes.
    expect(checkUploadSurface('u1', 'company-documents', 400 * 1024, t0 + 2000, limits).quotaRemainingBytes).toBe(24 * 1024);
    // The next day the quota is whole again.
    expect(checkUploadSurface('u1', 'company-documents', 600 * 1024, t0 + 86_400_000, limits).quotaRemainingBytes).toBe(424 * 1024);
  });

  it('the company type list comes from the settings cache and never leaves the provable set', () => {
    expect(companyFileAllowedTypes()).toContain('pdf');
    expect(companyFileAllowedTypes()).not.toContain('mp4');
    applyFileLimits({ company_file_allowed_types: ['pdf', 'png'] });
    expect(companyFileAllowedTypes()).toEqual(['pdf', 'png']);
    applyFileLimits({ company_file_allowed_types: ['pdf', 'exe'] });
    expect(companyFileAllowedTypes()).toContain('docx'); // invalid list ignored, default stands
    resetFileLimits();
    expect(companyFileAllowedTypes()).toContain('xlsx');
  });
});
