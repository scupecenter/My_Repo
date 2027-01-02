import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import { downloadHeaders } from '../documents/naming';
import type { DoorFile } from './export-door.service';

/**
 * The one export-start answer (duplication ruling, clone 2): a sync kind
 * answers 200 with the file and the download headers, an async kind 202
 * with its job. The export door and the document engine share this exact
 * mapping instead of repeating it in both controllers.
 */
export function exportStartResponse(
  res: Response,
  r: { mode: 'async'; job: unknown } | { mode: 'sync'; file: DoorFile },
): StreamableFile | unknown {
  if (r.mode === 'sync') {
    downloadHeaders(res, { name: r.file.name, contentType: r.file.contentType });
    return r.file.file instanceof StreamableFile ? r.file.file : new StreamableFile(r.file.file);
  }
  res.status(202);
  return r.job;
}
