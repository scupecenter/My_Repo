import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request, Response } from 'express';
import multer from 'multer';
import type { Observable } from 'rxjs';
import type { AuthContext } from '../auth/auth.types';
import { SyslogService } from '../auth/syslog.service';
import { ProblemException } from '../common/problem';
import { limit } from '../common/ops-limits';
import { sniff } from '../documents/sniff';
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
    // content type: every route behind this interceptor takes an Excel
    // template, so anything that does not sniff as a macro-free xlsx
    // workbook is refused here, before any service or parser sees it.
    const file = req.file;
    if (file) {
      const kind = sniff(file.buffer, file.originalname);
      if (!kind.ok || kind.ext !== 'xlsx') {
        const audit = req.auth ? excelAuditContext('rejected',
          { reason: 'not_xlsx', sniff: kind.ok ? kind.ext : kind.reason, size: file.size }) : null;
        if (req.auth && audit) {
          await this.syslog.write('warn', 'template upload rejected: not_xlsx',
            audit, req.auth.user.id, req.id, 'template-check');
        }
        throw new ProblemException(422, 'template_rejected', {
          detail: 'The file is not accepted: upload the issued Excel template (.xlsx).',
          extra: { reason: 'not_xlsx' },
          commit: true,
        });
      }
    }
    return next.handle();
  }
}
