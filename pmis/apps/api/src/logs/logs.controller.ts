import { ExportAction } from '../security/export-lock';
import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { problems } from '../common/problem';
import { oneParam } from '../common/query';
import { downloadHeaders } from '../documents/naming';
import { IntegrityService } from './integrity.service';
import { LogsService } from './logs.service';

type Q = Record<string, unknown>;

/** Audit Log, field changes, integrity and exports (contract tag `audit`, 0.10.0). */
@Controller('audit-log')
export class AuditLogController {
  constructor(private readonly logs: LogsService) {}

  @Get()
  list(@Query() q: Q) {
    // SEC27-07 unified security+audit stream rides this door: ?view=unified.
    if (q.view === 'unified') { const { view: _view, ...rest } = q; void _view; return this.logs.unifiedList(rest); }
    return this.logs.auditList(q);
  }

  @Get('archive')
  archive(@Query() q: Q) {
    return this.logs.archiveList(q);
  }

  /** Migration 1845: the file export of the archived prefix; System Admin only, start/completion/download audited like every log export. */
  @ExportAction()
  @Post('archive/exports')
  @HttpCode(202)
  exportArchive(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.logs.startExport(auth, 'audit_archive_export', body ?? {}, key, (go) => res.once('finish', go));
  }

  @ExportAction()
  @Get('archive/exports/:id/download')
  async downloadArchive(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.logs.downloadExport(auth, 'audit_archive_export', id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }

  @Get('field-changes')
  fieldChanges(@Query() q: Q) {
    return this.logs.fieldChanges(q);
  }

  @Get('field-history')
  fieldHistory(@Query() q: Q) {
    return this.logs.fieldHistory(q);
  }

  @Get('integrity')
  integrity(@Query() q: Q) {
    return this.logs.integrity('audit', q);
  }

  @ExportAction()
  @Post('exports')
  @HttpCode(202)
  export(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    // SEC27-07 sealed unified-log export/verify ride this door instead of new routes.
    const b = (typeof body === 'object' && body !== null && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    if ('unified_export' in b) { res.status(200); return this.logs.unifiedExportSealed(auth, b.unified_export ?? {}); }
    if ('unified_verify' in b) { res.status(200); return this.logs.unifiedVerifySealed(b.unified_verify); }
    return this.logs.startExport(auth, 'audit_export', body ?? {}, key, (go) => res.once('finish', go));
  }

  @ExportAction()
  @Get('exports/:id/download')
  async download(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.logs.downloadExport(auth, 'audit_export', id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }
}

/** Sign-in and security log (contract tag `security`). */
@Controller('security-log')
export class SecurityLogController {
  constructor(private readonly logs: LogsService) {}

  @Get()
  list(@Query() q: Q) {
    return this.logs.securityList(q);
  }

  @Get('integrity')
  integrity(@Query() q: Q) {
    return this.logs.integrity('security', q);
  }

  @ExportAction()
  @Post('exports')
  @HttpCode(202)
  export(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.logs.startExport(auth, 'security_export', body ?? {}, key, (go) => res.once('finish', go));
  }

  @ExportAction()
  @Get('exports/:id/download')
  async download(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.logs.downloadExport(auth, 'security_export', id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }
}

/** System Log, sessions, admin log screens, log settings and the activity report. */
@Controller()
export class LogsAdminController {
  constructor(private readonly logs: LogsService, private readonly integrityJobs: IntegrityService) {}

  @Get('system-log')
  systemLog(@Query() q: Q) {
    return this.logs.systemList(q);
  }

  @Get('sessions/active')
  active(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.logs.activeSessions(auth, q);
  }

  @Post('sessions/:id/revoke')
  @HttpCode(200)
  revoke(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.logs.endSession(auth, id, body);
  }

  @Post('users/:id/sessions/revoke')
  @HttpCode(200)
  revokeUser(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.logs.endUserSessions(auth, id, body);
  }

  @Get('admin/sessions')
  adminSessions(@Auth() auth: AuthContext, @Query() q: Q) {
    return this.logs.adminSessions(auth, q);
  }

  @Post('admin/sessions/:id/end')
  @HttpCode(200)
  end(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.logs.endSession(auth, id, body);
  }

  @Get('admin/job-runs')
  jobRuns(@Query() q: Q) {
    return this.logs.jobRuns(q);
  }

  @Get('admin/deployments')
  deployments(@Query() q: Q) {
    return this.logs.deployments(q);
  }

  @Get('admin/security-alerts')
  alerts(@Query() q: Q) {
    return this.logs.alerts(q);
  }

  @Post('admin/security-alerts/:id/ack')
  @HttpCode(200)
  ack(@Param('id') id: string, @Body() body: unknown) {
    return this.logs.ack(id, body);
  }

  /** JSON by default; `format=xlsx` (0.12.3, Q169) answers the workbook. */
  @ExportAction({ whenQuery: { name: 'format', value: 'xlsx' } })
  @Get('reports/activity')
  async activity(@Auth() auth: AuthContext, @Query() q: Q, @Res({ passthrough: true }) res: Response) {
    const format = oneParam(q, 'format') ?? 'json';
    if (format !== 'json' && format !== 'xlsx') throw problems.validation([{ path: '/format', code: 'invalid', message: 'format is json or xlsx.' }]);
    if (format === 'json') return this.logs.activity(q);
    const f = await this.logs.activityXlsx(auth, q);
    downloadHeaders(res, { name: f.filename, contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    return new StreamableFile(f.body, { length: f.body.length });
  }

  // Q171 (0.12.3): the integrity check as a job with progress
  @Post('admin/log-integrity/runs')
  @HttpCode(202)
  startIntegrity(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    return this.integrityJobs.startManual(auth, body ?? {}, (go) => res.once('finish', go));
  }

  @Get('admin/log-integrity/runs')
  integrityRuns(@Query() q: Q) {
    return this.integrityJobs.list(q);
  }

  @Get('admin/log-integrity/runs/:id')
  integrityRun(@Param('id') id: string) {
    return this.integrityJobs.get(id);
  }
}
