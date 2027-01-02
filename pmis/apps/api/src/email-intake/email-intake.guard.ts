import { CallHandler, CanActivate, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import multer from 'multer';
import type { Observable } from 'rxjs';
import { RateLimiter } from '../auth/rate-limiter';
import { ProblemException, problems } from '../common/problem';

/**
 * The public email-in door, verified before any file is read (Strix 2026-12-18): guards run
 * before interceptors in Nest, so the rate limit, the declared-size cap and the multipart
 * shape are judged before multer touches the body. The mailbox attachment ceiling is 50 MB
 * (settings max), so a larger declared body is refused unread.
 */
export const EMAIL_INTAKE_MAX_BYTES = 50 * 1024 * 1024;
const PER_MINUTE = 30;

@Injectable()
export class EmailIntakePreGuard implements CanActivate {
  constructor(private readonly limiter: RateLimiter) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<Request>();
    const wait = await this.limiter.hit(`email-inbox:${req.ip ?? 'unknown'}`, PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    const type = String(req.headers['content-type'] ?? '');
    if (!/^multipart\/form-data\b/i.test(type)) {
      throw new ProblemException(422, 'validation_failed', { detail: 'The mail gateway posts a multipart form.' });
    }
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > EMAIL_INTAKE_MAX_BYTES + 1024 * 1024) {
      throw new ProblemException(413, 'payload_too_large', { detail: 'The attachment is larger than the allowed size.' });
    }
    return true;
  }
}

export interface StagedUpload {
  originalname: string;
  size: number;
  /** Temp file on disk; the controller deletes it after the receive, whatever the outcome. */
  path: string;
}

/**
 * Streams the one attachment to a temp file instead of memory: an unauthenticated caller can
 * no longer force a 50 MB RAM allocation per request before the gateway token is checked.
 * The bytes are read into memory only after the token/allowlist gate passes in the service.
 */
@Injectable()
export class EmailIntakeUploadInterceptor implements NestInterceptor {
  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { file?: StagedUpload }>();
    const res = http.getResponse<Response>();
    const handler = multer({
      storage: multer.diskStorage({
        destination: tmpdir(),
        filename: (_req, _file, cb) => cb(null, `email-in-${randomUUID()}`),
      }),
      limits: { fileSize: EMAIL_INTAKE_MAX_BYTES, files: 1, fields: 10, parts: 12, fieldSize: 4096, headerPairs: 40 },
    }).single('file');
    try {
      await new Promise<void>((resolve, reject) => handler(req, res, (err: unknown) => (err ? reject(err as Error) : resolve())));
    } catch (e) {
      const code = (e as { code?: string }).code;
      throw new ProblemException(code === 'LIMIT_FILE_SIZE' ? 413 : 422, code === 'LIMIT_FILE_SIZE' ? 'payload_too_large' : 'validation_failed', {
        detail: code === 'LIMIT_FILE_SIZE' ? 'The attachment is larger than the allowed size.' : 'The upload is not a valid single-file form.',
      });
    }
    return next.handle();
  }
}
