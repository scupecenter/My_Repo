import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import multer from 'multer';
import type { Observable } from 'rxjs';
import type { AuthContext } from '../auth/auth.types';
import { SyslogService } from '../auth/syslog.service';
import { ProblemException } from '../common/problem';
import { limit } from '../common/ops-limits';
import { sniff } from '../documents/sniff';
import { fileLimit } from '../file-limits/file-limits';
import { declaredOverCap, uploadGate } from '../common/upload-gate';
import { excelAuditContext, excelSecuritySettings } from './excel-security';

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** Largest accepted Excel file: the Excel security setting (item 8, Settings > Data > Imports > Excel security), read per request so a saved change applies to the next upload. */
export const importMaxBytes = (): number => excelSecuritySettings().max_file_bytes;
/** Setting import.max_rows (Settings > Security > Limits); SHAM_IMPORT_MAX_ROWS is only its default. */
export const importMaxRows = (): number => limit('import.max_rows');

/**
 * Reads one multipart file into memory with a size limit. It runs inside the request transaction (after the session guard), so a refused file is
 * written to the System Log and the log row is kept (the problem commits the transaction first).
 */
@Injectable()
export class UploadInterceptor implements NestInterceptor {
  constructor(private readonly syslog: SyslogService) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { file?: UploadedFile; auth?: AuthContext; id?: string }>();
    const res = http.getResponse<Response>();
    const max = importMaxBytes();
    // ARCH46-24 (12624): the workbook parser needs the bytes, so this door keeps a bounded in-memory read, but
    // under the same gate as every upload: a declared oversize is refused unread and the concurrency/in-flight
    // budget bounds the aggregate memory. The per-file cap itself is the Excel security setting, as before.
    if (declaredOverCap(req.headers['content-length'], max)) {
      throw new ProblemException(413, 'file_too_large', { detail: `The file is larger than ${Math.round(max / 1024 / 1024)} MB.`, extra: { reason: 'size_or_rows_exceeded' }, commit: true });
    }
    const declared = Number(req.headers['content-length'] ?? 0);
    const slot = uploadGate.tryAcquire(declared > 0 ? declared : max, {
      maxConcurrent: fileLimit('upload_concurrent_max'),
      maxInflightBytes: fileLimit('upload_inflight_max_mb') * 1024 * 1024,
    });
    if ('refusal' in slot) {
      throw new ProblemException(429, 'rate_limited', {
        detail: 'Too many large uploads are in progress right now: wait a moment and try again. An admin can raise the limit in Settings > Data > Files and exports limits.',
        extra: { reason: slot.refusal }, commit: true,
      });
    }
    res.once('close', slot.release);
    const handler = multer({ storage: multer.memoryStorage(), limits: { fileSize: max, files: 1, fields: 10, parts: 12, fieldSize: 4096, headerPairs: 40 } }).single('file');
    try {
      await new Promise<void>((resolve, reject) => handler(req, res, (err: unknown) => (err ? reject(err as Error) : resolve())));
    } catch (e) {
      const code = (e as { code?: string }).code;
      const detail = code === 'LIMIT_FILE_SIZE' ? `The file is larger than ${Math.round(max / 1024 / 1024)} MB.` : 'The upload is not a valid single-file form.';
      const audit = req.auth ? excelAuditContext('rejected',
        { reason: code === 'LIMIT_FILE_SIZE' ? 'size_or_rows_exceeded' : 'not_xlsx', multer: code ?? null, max_bytes: max }) : null;
      if (req.auth && audit) {
        await this.syslog.write('warn', `template upload rejected: ${code === 'LIMIT_FILE_SIZE' ? 'size_or_rows_exceeded' : 'not_xlsx'}`,
          audit, req.auth.user.id, req.id, 'template-check');
      }
      throw new ProblemException(code === 'LIMIT_FILE_SIZE' ? 413 : 422, code === 'LIMIT_FILE_SIZE' ? 'validation_failed' : 'template_rejected', {
        detail,
        extra: { reason: code === 'LIMIT_FILE_SIZE' ? 'size_or_rows_exceeded' : 'not_xlsx' },
        commit: true,
      });
    }
    // Type is decided from the bytes, never the name or the declared
    // content type: a workbook carrying macros (or another executable
    // payload) is refused here, before any service or parser sees it, with
    // the same macros_not_allowed reason the package guard answers. Any
    // other non-xlsx file (a CSV, a text file, another document) passes to
    // the importer, whose guard refuses it as not_xlsx and logs it under
    // that importer's own source (holidays-import, template-check, ...).
    const file = req.file;
    if (file) {
      const kind = sniff(file.buffer, file.originalname);
      if (!kind.ok && (kind.reason === 'macro' || kind.reason === 'executable' || kind.reason === 'script')) {
        const audit = req.auth ? excelAuditContext('rejected',
          { reason: 'macros_not_allowed', sniff: kind.reason, size: file.size }) : null;
        if (req.auth && audit) {
          await this.syslog.write('warn', 'template upload rejected: macros_not_allowed',
            audit, req.auth.user.id, req.id, 'template-check');
        }
        throw new ProblemException(422, 'template_rejected', {
          detail: 'Only plain .xlsx workbooks made from Workspace template are accepted (no macros, no .xls, .xlsb or .xlsm).',
          extra: { reason: 'macros_not_allowed' },
          commit: true,
        });
      }
    }
    return next.handle();
  }
}
