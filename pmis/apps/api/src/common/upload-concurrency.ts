import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { finalize, type Observable } from 'rxjs';
import { readEnvWithFallback } from './env-fallback';
import { ProblemException } from './problem';

/**
 * Memory bound for large in-memory uploads (security slice item 24): the large-file
 * routes buffer the whole file in RAM (multer memoryStorage, up to 200 MiB each), so
 * unbounded concurrency is a memory-exhaustion door even though every single file is
 * size-limited. At most `uploadMaxConcurrent()` large uploads run at once per API
 * process; the next one is refused at once with 429 (never queued holding a socket),
 * and the slot is released when the handler finishes, fails, or the client leaves.
 * The bound is an installer setting: SHAM_UPLOAD_MAX_CONCURRENT (default 4, 0 removes
 * the bound, values are clamped to 1..64 when positive).
 */
export function uploadMaxConcurrent(): number {
  const raw = readEnvWithFallback('SHAM_UPLOAD_MAX_CONCURRENT', 'PMIS_UPLOAD_MAX_CONCURRENT');
  if (raw === undefined || raw.trim() === '') return 4;
  const v = Number(raw);
  if (!Number.isFinite(v)) return 4;
  if (v <= 0) return 0;
  return Math.min(64, Math.max(1, Math.floor(v)));
}

/** Pure slot counter, unit-tested without Nest or HTTP. */
export class UploadSlots {
  private active = 0;

  constructor(private readonly max: () => number) {}

  get inUse(): number {
    return this.active;
  }

  /** Takes a slot or returns null when the bound is reached. Release is idempotent. */
  acquire(): (() => void) | null {
    const max = this.max();
    if (max > 0 && this.active >= max) return null;
    this.active += 1;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      this.active = Math.max(0, this.active - 1);
    };
  }
}

const largeUploadSlots = new UploadSlots(uploadMaxConcurrent);

/** Runs before the multer FileInterceptor of a large-upload route (list it first). */
@Injectable()
export class UploadConcurrencyInterceptor implements NestInterceptor {
  intercept(_context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const release = largeUploadSlots.acquire();
    if (!release) {
      throw new ProblemException(429, 'rate_limited', {
        detail: 'Too many large uploads are in progress. Try again shortly.',
        headers: { 'Retry-After': '5' },
      });
    }
    return next.handle().pipe(finalize(release));
  }
}
