import { Controller, Get, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { downloadHeaders } from '../documents/naming';
import { SettingsAuditService } from './settings-audit.service';

/**
 * C2-5: export/print of the general settings audit log (contract tag `settings`, 0.15.10360,
 * migration 10360). One engine with the Audit Log export: the file is the settings rows of the
 * audit log (entity_type `setting`) with the actor/date/setting/section filters; above the export
 * cap the answer is a job (202, no section filter) or a refusal (422, with a section filter).
 * The print view is the Configuration changes page itself. A System Admin, or the `export` grant
 * on `audit` — the same door as `POST /audit-log/exports`.
 */
@Controller('settings/audit')
export class SettingsAuditController {
  constructor(private readonly audit: SettingsAuditService) {}

  @Get('export')
  async export(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>, @Res({ passthrough: true }) res: Response) {
    const r = (await this.audit.export(auth, q, (go) => res.once('finish', go))) as
      | { body: Buffer; contentType: string; filename: string }
      | { job: unknown; download: string; async: true }
      | { row_count: number; max_rows: number; async_required: boolean; section_narrowed: boolean };
    if ('body' in r && 'filename' in r) {
      downloadHeaders(res, { name: r.filename, contentType: r.contentType });
      return new StreamableFile(r.body, { length: r.body.length });
    }
    if ('async' in r) {
      res.status(202);
      return r;
    }
    return r;
  }
}
