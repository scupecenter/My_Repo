import { ProblemException } from './problem';
import { fileLimit } from '../file-limits/file-limits';
import type { RateLimiter, UploadHitVerdict } from '../auth/rate-limiter';

/**
 * File protection item 5 (Ahmed, 2026-12-16; audit decision 335): one rate limit and one daily
 * upload quota per upload surface, per person, read from Settings > Data > Files and exports
 * limits (files.limits: upload_rate_per_minute, upload_quota_mb_per_day). Every surface that
 * receives file bytes into memory is checked before the bytes are stored or parsed, each under
 * its own surface name, so one surface cannot spend another surface's allowance and one person
 * cannot flood a surface.
 *
 * The counters are durable and shared: they live in the PostgreSQL rate-limit store of migration
 * 1380, extended by 12247 (rl_upload_hit), so a restart does not reset them and several API
 * processes enforce one allowance together. A refused upload is not recorded.
 *
 * The surfaces are the multipart routes of the API: Connect attachments, company documents,
 * document slots and photo fields, the document library blank form, library templates, QC snag
 * photos, the login-page background, the identity logo, and every template import route (named
 * imports-<route> by the import interceptor, so each import kind keeps its own allowance).
 */
export const UPLOAD_SURFACES = [
  'connect-attachments',
  'company-documents',
  'documents',
  'document-library',
  'library-templates',
  'qc-photos',
  'login-page',
  'ui-identity',
] as const;
export type UploadSurface = (typeof UPLOAD_SURFACES)[number] | `imports-${string}`;

export interface UploadSurfaceLimits { ratePerMinute: number; quotaMbPerDay: number }

export const uploadSurfaceLimits = (): UploadSurfaceLimits => ({
  ratePerMinute: fileLimit('upload_rate_per_minute'),
  quotaMbPerDay: fileLimit('upload_quota_mb_per_day'),
});

/** The store key of one person's allowance on one surface. */
export const uploadSurfaceKey = (surface: UploadSurface, userId: string): string => `upload:${surface}:${userId}`;

/** Turns a refused verdict into the 429 the caller answers; an allowed verdict passes. */
export function refuseUploadSurface(surface: UploadSurface, limits: UploadSurfaceLimits, verdict: UploadHitVerdict): void {
  if (verdict.allowed) return;
  if (verdict.reason === 'upload_quota_exceeded') {
    throw new ProblemException(429, 'rate_limited', {
      detail: `The daily upload quota for this surface (${limits.quotaMbPerDay} MB per person, Settings > Data > Files and exports limits) is used up. Try again tomorrow.`,
      extra: { reason: 'upload_quota_exceeded', surface, quota_mb_per_day: limits.quotaMbPerDay },
      headers: { 'Retry-After': String(Math.max(60, verdict.retry_after)) },
    });
  }
  throw new ProblemException(429, 'rate_limited', {
    detail: `Too many uploads on this surface: at most ${limits.ratePerMinute} per minute (Settings > Data > Files and exports limits). Try again in ${Math.max(1, verdict.retry_after)} seconds.`,
    extra: { reason: 'rate_limited', surface },
    headers: { 'Retry-After': String(Math.max(1, verdict.retry_after)) },
  });
}

/**
 * Records one upload of `bytes` by `userId` on `surface` in the durable store and refuses it
 * (429) when the settings rate or the daily quota for that surface would be exceeded.
 */
export async function checkUploadSurface(
  limiter: RateLimiter,
  userId: string,
  surface: UploadSurface,
  bytes: number,
  limits: UploadSurfaceLimits = uploadSurfaceLimits(),
): Promise<{ rateRemaining: number; quotaRemainingBytes: number }> {
  const verdict = await limiter.uploadHit(
    uploadSurfaceKey(surface, userId), bytes, limits.ratePerMinute, limits.quotaMbPerDay * 1024 * 1024,
  );
  refuseUploadSurface(surface, limits, verdict);
  return {
    rateRemaining: verdict.rate_remaining ?? Number.POSITIVE_INFINITY,
    quotaRemainingBytes: verdict.quota_remaining_bytes ?? Number.POSITIVE_INFINITY,
  };
}
