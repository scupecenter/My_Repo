import { afterEach, describe, expect, it } from 'vitest';
import { checkUploadSurface, refuseUploadSurface, UPLOAD_SURFACES, uploadSurfaceKey } from '../src/common/upload-surface-limits';
import { applyFileLimits, companyFileAllowedTypes, resetFileLimits } from '../src/file-limits/file-limits';
import { COMPANY_FILE_MAX_BYTES } from '../src/contractors/company-records.service';
import type { RateLimiter, UploadHitVerdict } from '../src/auth/rate-limiter';

/**
 * File protection item 5 (12245+12247): the per-surface rate and daily quota of every upload
 * surface, counted in the durable store. The counting itself is proven against PostgreSQL in
 * rate-limiter-db.test.ts (rl_upload_hit); here the wiring is proven: the right key, the right
 * settings numbers, and the 429 each refusal becomes.
 */
describe('upload surface limits', () => {
  afterEach(() => { resetFileLimits(); });

  it('the company in-memory receive ceiling is 50 MB, below the old 200 MB', () => {
    expect(COMPANY_FILE_MAX_BYTES).toBe(50 * 1024 * 1024);
  });

  it('every upload surface has its own allowance key per person', () => {
    expect(UPLOAD_SURFACES).toEqual([
      'connect-attachments', 'company-documents', 'documents', 'document-library',
      'library-templates', 'qc-photos', 'login-page', 'ui-identity',
    ]);
    const keys = UPLOAD_SURFACES.map((s) => uploadSurfaceKey(s, 'u1'));
    expect(new Set(keys).size).toBe(UPLOAD_SURFACES.length);
    expect(uploadSurfaceKey('documents', 'u1')).not.toBe(uploadSurfaceKey('documents', 'u2'));
    expect(uploadSurfaceKey('imports-templates', 'u1')).toBe('upload:imports-templates:u1');
  });

  it('checkUploadSurface asks the durable store with the settings rate and quota', async () => {
    const calls: unknown[][] = [];
    const limiter = {
      uploadHit: async (...args: unknown[]): Promise<UploadHitVerdict> => {
        calls.push(args);
        return { allowed: true, reason: null, retry_after: 0, rate_remaining: 29, quota_remaining_bytes: 1024 * 1024 * 1024 - 10 };
      },
    } as unknown as RateLimiter;
    const left = await checkUploadSurface(limiter, 'u1', 'documents', 10);
    expect(calls).toEqual([['upload:documents:u1', 10, 30, 1024 * 1024 * 1024]]);
    expect(left.rateRemaining).toBe(29);
    expect(left.quotaRemainingBytes).toBe(1024 * 1024 * 1024 - 10);
  });

  it('a rate refusal is a 429 that names the surface and the wait', () => {
    const verdict: UploadHitVerdict = { allowed: false, reason: 'rate_limited', retry_after: 42, rate_remaining: 0, quota_remaining_bytes: 5 };
    expect(() => refuseUploadSurface('qc-photos', { ratePerMinute: 30, quotaMbPerDay: 1024 }, verdict))
      .toThrowError(/at most 30 per minute.*Try again in 42 seconds/);
  });

  it('a quota refusal is a 429 that names the daily quota', () => {
    const verdict: UploadHitVerdict = { allowed: false, reason: 'upload_quota_exceeded', retry_after: 3600, rate_remaining: 3, quota_remaining_bytes: 0 };
    expect(() => refuseUploadSurface('company-documents', { ratePerMinute: 30, quotaMbPerDay: 1024 }, verdict))
      .toThrowError(/daily upload quota for this surface \(1024 MB per person/);
  });

  it('an allowed verdict never refuses', () => {
    const verdict: UploadHitVerdict = { allowed: true, reason: null, retry_after: 0, rate_remaining: 1, quota_remaining_bytes: 1 };
    expect(() => refuseUploadSurface('documents', { ratePerMinute: 30, quotaMbPerDay: 1024 }, verdict)).not.toThrow();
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
