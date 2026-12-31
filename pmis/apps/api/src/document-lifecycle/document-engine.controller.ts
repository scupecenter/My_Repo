import { ExportAction } from '../security/export-lock';
import {
  Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Put, Query, Req, Res,
  StreamableFile, UploadedFile as Upload, UseInterceptors,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { problems } from '../common/problem';
import { IdempotencyService } from '../db/idempotency.service';
import { downloadHeaders } from '../documents/naming';
import { UploadInterceptor, type UploadedFile } from '../imports/upload.interceptor';
import { XLSX_MIME } from '../templates/templates.service';
import { DocumentEngineService } from './document-engine.service';
import { Prisma } from '../generated/prisma/client';
import { DbService } from '../db/db.service';

/**
 * Unified Document & Template Engine (item 05, migration 12703): one lifecycle
 * for every register — generate the system template, upload values only,
 * security check, preview/diff, approval, transactional apply, rollback,
 * export and scheduled export, with a unified job record and audit trail.
 * Each step delegates to the existing door that already owns it (templates,
 * import-batches, master-import, exports); those routes are unchanged.
 */
@Controller('document-engine')
export class DocumentEngineController {
  constructor(private readonly engine: DocumentEngineService,
              private readonly idem: IdempotencyService,
              private readonly db: DbService) {}

  @Get('catalogue')
  catalogue(@Auth() auth: AuthContext) {
    return this.engine.catalogue(auth);
  }

  @ExportAction({ category: 'templates' })
  @Get('templates/:templateId/download')
  async generate(
    @Auth() auth: AuthContext, @Param('templateId') templateId: string,
    @Query() q: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    if (!/^TPL-[A-Z0-9_-]{2,40}$/.test(templateId)) throw problems.notFound('This template does not exist.');
    const { buffer, fileName } = await this.engine.generateTemplate(auth, templateId, auth.ip ?? req.ip ?? null, q);
    downloadHeaders(res, { name: fileName, contentType: XLSX_MIME });
    return new StreamableFile(buffer);
  }

  @Post('imports')
  @HttpCode(202)
  @UseInterceptors(UploadInterceptor)
  async uploadImport(
    @Auth() auth: AuthContext, @Upload() file: UploadedFile | undefined, @Body() body: unknown,
    @Req() req: Request & { id?: string }, @Headers('idempotency-key') key: string | undefined,
  ) {
    const fp = { sha: file ? createHash('sha256').update(file.buffer).digest('hex') : null, body };
    return this.idem.run(auth.user.id, 'documentEngineUploadImport', key, fp,
      () => this.engine.uploadImport(auth, file, body, req.id));
  }

  @Get('imports/:id')
  previewImport(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.engine.previewImport(auth, id, q);
  }

  @Post('imports/:id/submit')
  @HttpCode(200)
  submitImport(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined) {
    return this.engine.submitImport(auth, id, ifMatch);
  }

  @Post('imports/:id/decisions')
  @HttpCode(200)
  decideImport(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.idem.run(auth.user.id, `documentEngineDecide:${id}`, key, body,
      () => this.engine.decideImport(auth, id, ifMatch, body));
  }

  @Post('imports/:id/rollback')
  @HttpCode(200)
  rollbackImport(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Headers('idempotency-key') key: string | undefined,
  ) {
    return this.idem.run(auth.user.id, `documentEngineRollback:${id}`, key, body,
      () => this.engine.rollbackImport(auth, id, ifMatch, body));
  }

  @Post('master-imports')
  @HttpCode(201)
  @UseInterceptors(UploadInterceptor)
  async uploadMaster(
    @Auth() auth: AuthContext, @Upload() file: UploadedFile | undefined,
    @Req() req: Request & { id?: string }, @Res({ passthrough: true }) res: Response,
  ) {
    const dto = await this.engine.uploadMaster(auth, file, req.id);
    if (dto.accepted) res.status(202);
    return dto;
  }

  @Get('master-imports/:id')
  masterRun(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.engine.masterRun(auth, id);
  }

  @Get('master-imports/:id/diffs')
  masterDiffs(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.engine.masterDiffs(auth, id, q);
  }

  @Post('master-imports/:id/apply')
  @HttpCode(200)
  async applyMaster(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ) {
    const dto = await this.engine.applyMaster(auth, id, ifMatch, body);
    if (dto.accepted) res.status(202);
    return dto;
  }

  @Post('mapping-preview')
  @HttpCode(200)
  mappingPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.engine.mappingPreview(auth, body);
  }

  @Post('cleanup-preview')
  @HttpCode(200)
  cleanupPreview(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.engine.cleanupPreview(auth, body);
  }

  /**
   * FR-16 import wizard (register templates): `mode=analyse` answers the
   * proposal (column mapping, small fixes, unmatched list values with
   * suggestions) as JSON; `mode=file` answers the cleaned .xlsx in the
   * approved template's own form, with the fix kinds the person selected.
   * Nothing is stored and no batch is started: the cleaned file goes through
   * the normal upload. Needs import on templates, like the upload; audited.
   */
  @Post('templates/:templateId/wizard')
  @HttpCode(200)
  @UseInterceptors(UploadInterceptor)
  async runWizard(
    @Auth() auth: AuthContext, @Param('templateId') templateId: string,
    @Upload() file: UploadedFile | undefined, @Body() body: unknown,
    @Req() req: Request & { id?: string }, @Res({ passthrough: true }) res: Response,
  ): Promise<unknown> {
    if (!/^TPL-[A-Z0-9_-]{2,40}$/.test(templateId)) throw problems.notFound('This template does not exist.');
    const mode = typeof body === 'object' && body !== null ? (body as { mode?: unknown }).mode : undefined;
    if (mode === 'file') {
      const { buffer, fileName } = await this.engine.wizardFile(auth, templateId, file, body, req.id);
      downloadHeaders(res, { name: fileName, contentType: XLSX_MIME });
      return new StreamableFile(buffer);
    }
    return this.engine.wizardAnalyse(auth, templateId, file, body, req.id);
  }

  @ExportAction()
  @Post('exports')
  async startExport(
    @Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined,
    @Req() req: Request & { id?: string }, @Res({ passthrough: true }) res: Response,
  ): Promise<unknown> {
    const r = await this.engine.startExport(auth, body, key, req.id, (go) => { res.once('finish', go); });
    if (r.mode === 'sync') {
      downloadHeaders(res, { name: r.file.name, contentType: r.file.contentType });
      return r.file.file instanceof StreamableFile ? r.file.file : new StreamableFile(r.file.file);
    }
    res.status(202);
    return r.job;
  }

  @Get('exports')
  listExports(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.engine.listExports(auth, q);
  }

  @ExportAction()
  @Get('exports/:id/download')
  async downloadExport(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.engine.downloadExport(auth, id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }

  @Get('schedules')
  listSchedules(@Auth() auth: AuthContext) {
    return this.engine.listSchedules(auth);
  }

  @Post('schedules')
  @HttpCode(201)
  createSchedule(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.engine.saveSchedule(auth, body);
  }

  @Put('schedules/:id')
  updateSchedule(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    const b = body && typeof body === 'object' && !Array.isArray(body) ? { ...(body as Record<string, unknown>), id } : body;
    return this.engine.saveSchedule(auth, b);
  }

  @Delete('schedules/:id')
  deleteSchedule(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.engine.deleteSchedule(auth, id);
  }

  @ExportAction()
  @Post('schedules/:id/run')
  @HttpCode(202)
  runSchedule(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    return this.engine.runScheduleNow(auth, id, (go) => { res.once('finish', go); });
  }

  @Get('jobs')
  listJobs(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.engine.listJobs(auth, q);
  }

  @Get('audit')
  listAudit(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.engine.listAudit(auth, q);
  }

  // DOM-27: route-fate proof, every engine route has a screen or is gone
  @Get('route-fates')
  async routeFates() {
    const r = await this.db.tx.$queryRaw<{ j: unknown }[]>(
      Prisma.sql`SELECT document_engine_route_fates_json() AS j`);
    return r[0]?.j;
  }
}
