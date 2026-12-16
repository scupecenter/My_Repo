import { CallHandler, ExecutionContext, Injectable, mixin, NestInterceptor, Type } from '@nestjs/common';
import type { Request } from 'express';
import type { Observable } from 'rxjs';
import { RateLimiter } from '../auth/rate-limiter';
import type { AuthContext } from '../auth/auth.types';
import { checkUploadSurface, type UploadSurface } from './upload-surface-limits';

/**
 * The per-surface upload rate and daily quota (file protection item 5, 12245+12247) as a route
 * interceptor: `@UseInterceptors(UploadSurfaceLimit('documents'), upload())`. It runs after the
 * session guard, so the person is known, and judges the upload by the file bytes when the
 * multipart parser already ran, otherwise by the declared Content-Length, so an over-limit
 * upload is refused before its bytes are stored or parsed either way. The counters are the
 * durable shared store (rl_upload_hit); a refusal is a 429 with Retry-After and records nothing.
 * A request without a signed-in person is left to the guard and the handler, as before.
 */
export function UploadSurfaceLimit(surface: UploadSurface): Type<NestInterceptor> {
  @Injectable()
  class UploadSurfaceLimitInterceptor implements NestInterceptor {
    constructor(private readonly limiter: RateLimiter) {}

    async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
      const req = context.switchToHttp().getRequest<Request & { auth?: AuthContext; file?: { buffer: Buffer } }>();
      if (req.auth) {
        const declared = Number(req.headers['content-length']);
        const bytes = req.file?.buffer.length ?? (Number.isFinite(declared) && declared > 0 ? declared : 0);
        await checkUploadSurface(this.limiter, req.auth.user.id, surface, bytes);
      }
      return next.handle();
    }
  }
  return mixin(UploadSurfaceLimitInterceptor);
}
