import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Observable } from 'rxjs';
import { ProblemException } from './problem';
import { capUploadBytes } from '../ops/ops-limits';

/**
 * The one shared upload size check (item 24, migration 1581): the setting upload.max_mb (Settings > Security > Limits) can LOWER the cap of any upload; 0 changes nothing.
 * Put it after the FileInterceptor of the route, so the file is already read (each route keeps its own hard cap in the reader).
 */
@Injectable()
export class UploadCapInterceptor implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const file = context.switchToHttp().getRequest<{ file?: { size?: number; buffer?: Buffer } }>().file;
    const size = file?.size ?? file?.buffer?.length ?? 0;
    const cap = capUploadBytes(Number.MAX_SAFE_INTEGER);
    if (file && size > cap) {
      throw new ProblemException(413, 'file_too_large', { detail: `The file is larger than ${Math.floor(cap / 1024 / 1024)} MB.` });
    }
    return next.handle();
  }
}
