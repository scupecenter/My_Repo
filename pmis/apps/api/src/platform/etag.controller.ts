import type { Response } from "express";
import { etagHeader } from "../common/etag";
/**
 * ETag base for versioned-setting and plain-route controllers: answers
 * carry the stored version as the ETag. It lives in platform/ (platform
 * layer plumbing) so dashboard controllers can extend it without
 * importing settings/; the settings-confined VersionedSettingController
 * base stays under settings/.
 */
export abstract class EtagController<S> {
  protected constructor(protected readonly svc: S) {}

  protected async withEtag<T extends { version: number }>(
    res: Response,
    result: Promise<T>,
  ): Promise<T> {
    const r = await result;
    res.setHeader("ETag", etagHeader(r.version));
    return r;
  }
}
