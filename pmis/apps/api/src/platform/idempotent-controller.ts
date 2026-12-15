import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { fileFingerprint } from '../common/sha256';
import type { IdempotencyService } from '../db/idempotency.service';

/**
 * The idempotent upload controller shape (jscpd wave 3): run an
 * import once under its idempotency key with the file fingerprint,
 * and answer versioned bodies with their ETag.
 */
export abstract class IdempotentController {
  protected constructor(private readonly idem: IdempotencyService) {}

  protected runImport<T>(
    userId: string,
    action: string,
    key: string | undefined,
    file: { buffer: Buffer } | undefined,
    extra: Record<string, unknown>,
    run: () => Promise<T>,
  ): Promise<T> {
    return this.idem.run(userId, action, key, { ...extra, file: fileFingerprint(file) }, run);
  }

  protected runIdempotent<T>(
    userId: string,
    action: string,
    key: string | undefined,
    fingerprint: unknown,
    run: () => Promise<T>,
  ): Promise<T> {
    return this.idem.run(userId, action, key, fingerprint, run);
  }

  protected withEtag<T>(res: Response, version: number | string, body: T): T {
    res.setHeader('ETag', etagHeader(version));
    return body;
  }
}
