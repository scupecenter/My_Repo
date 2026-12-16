import { ProblemException } from './problem';
import { fileLimit } from '../file-limits/file-limits';

/**
 * File protection items 4+5 (Ahmed, 2026-12-16): one rate limit and one daily upload quota per
 * upload surface, read from Settings > Data > Files and exports limits (files.limits:
 * upload_rate_per_minute, upload_quota_mb_per_day). Every surface that receives file bytes into
 * memory calls checkUploadSurface() before the bytes are stored or parsed, with its own surface
 * name, so one surface cannot spend another surface's allowance and one person cannot flood a
 * surface. The counters are process-local sliding windows (the same shape as the Excel upload
 * gate); they are bounded so the map itself cannot grow forever.
 */
export type UploadSurface = 'connect-attachments' | 'company-documents';

interface SurfaceHits { times: number[]; day: string; bytes: number }

const WINDOW_MS = 60_000;
const MAX_KEYS = 10_000;
const hits = new Map<string, SurfaceHits>();

export function resetUploadSurfaceLimits(): void {
  hits.clear();
}

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

/**
 * Records one upload of `bytes` by `userId` on `surface` and refuses it (429) when the settings
 * rate (uploads per minute) or the daily quota (MB per day) for that surface would be exceeded.
 * A refused upload is not recorded. Returns the remaining allowance of the minute window.
 */
export function checkUploadSurface(
  userId: string,
  surface: UploadSurface,
  bytes: number,
  now: number = Date.now(),
  limits: { ratePerMinute: number; quotaMbPerDay: number } = {
    ratePerMinute: fileLimit('upload_rate_per_minute'),
    quotaMbPerDay: fileLimit('upload_quota_mb_per_day'),
  },
): { rateRemaining: number; quotaRemainingBytes: number } {
  const key = `${surface}:${userId}`;
  const today = dayOf(now);
  const cur = hits.get(key) ?? { times: [], day: today, bytes: 0 };
  if (cur.day !== today) { cur.day = today; cur.bytes = 0; }
  cur.times = cur.times.filter((t) => now - t < WINDOW_MS);
  if (limits.ratePerMinute > 0 && cur.times.length >= limits.ratePerMinute) {
    const retry = Math.max(1, Math.ceil((WINDOW_MS - (now - cur.times[0]!)) / 1000));
    hits.set(key, cur);
    throw new ProblemException(429, 'rate_limited', {
      detail: `Too many uploads on this surface: at most ${limits.ratePerMinute} per minute (Settings > Data > Files and exports limits). Try again in ${retry} seconds.`,
      extra: { reason: 'rate_limited', surface },
      headers: { 'Retry-After': String(retry) },
    });
  }
  const quotaBytes = limits.quotaMbPerDay * 1024 * 1024;
  if (limits.quotaMbPerDay > 0 && cur.bytes + bytes > quotaBytes) {
    hits.set(key, cur);
    throw new ProblemException(429, 'rate_limited', {
      detail: `The daily upload quota for this surface (${limits.quotaMbPerDay} MB per person, Settings > Data > Files and exports limits) is used up. Try again tomorrow.`,
      extra: { reason: 'upload_quota_exceeded', surface, quota_mb_per_day: limits.quotaMbPerDay },
      headers: { 'Retry-After': String(Math.max(60, Math.ceil((Date.parse(`${today}T00:00:00Z`) + 86_400_000 - now) / 1000))) },
    });
  }
  cur.times.push(now);
  cur.bytes += bytes;
  if (hits.size >= MAX_KEYS && !hits.has(key)) {
    for (const [k, v] of hits) if (v.day !== today && v.times.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
  }
  hits.set(key, cur);
  return {
    rateRemaining: limits.ratePerMinute > 0 ? limits.ratePerMinute - cur.times.length : Number.POSITIVE_INFINITY,
    quotaRemainingBytes: limits.quotaMbPerDay > 0 ? quotaBytes - cur.bytes : Number.POSITIVE_INFINITY,
  };
}
