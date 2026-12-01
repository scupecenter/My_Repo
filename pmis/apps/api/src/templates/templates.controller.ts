import { ExportAction } from '../security/export-lock';
import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, Req, Res, StreamableFile, UploadedFile as Upload, UseInterceptors } from '@nestjs/common';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { IdempotencyService } from '../common/idempotency.service';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { SiteLocksService } from '../sites/site-locks.service';
import { ImportService } from './import.service';
import { ImportWizardService } from './import-wizard.service';
import { TemplatesService, XLSX_MIME } from './templates.service';
import { importMaxBytes, importMaxRows, UploadInterceptor, type UploadedFile } from './upload.interceptor';

/** 0074: a batch handed to the background run (status `processing`) answers 202 Accepted; every other send or decision answers 200. */
function accepted(res: Response, dto: Record<string, unknown>): Record<string, unknown> {
  const { accepted: queued, ...out } = dto;
  if (queued) res.status(202);
  res.setHeader('ETag', etagHeader(out.version as number));
  return out;
}

/** Approved templates: the catalogue and the download of the current version (tag templates). */
@Controller('templates')
export class TemplatesController {
  constructor(private readonly templates: TemplatesService, private readonly wizard: ImportWizardService) {}

  @Get()
  list(@Auth() auth: AuthContext) {
    return this.templates.list(auth);
  }

  @Get(':templateId/changes')
  changes(@Auth() auth: AuthContext, @Param('templateId') templateId: string, @Query('from') from?: string, @Query('to') to?: string) {
    if (!/^TPL-[A-Z0-9_-]{2,40}$/.test(templateId)) throw problems.notFound('This template does not exist.');
    const n = (v?: string): number | null => (v !== undefined && /^[1-9][0-9]{0,5}$/.test(v) ? Number(v) : null);
    if ((from !== undefined && n(from) === null) || (to !== undefined && n(to) === null)) throw problems.validation([{ path: '/from', code: 'invalid', message: 'from and to are version numbers.' }]);
    return this.templates.changes(auth, templateId, n(from), n(to));
  }

  /**
   * FR-16 (register templates): the import wizard. `mode=analyse` answers the proposal (column mapping, small fixes, list matches) as JSON; `mode=file` answers the cleaned .xlsx in the
   * layout of the template. Nothing is stored and no batch is started: the cleaned file goes through the normal upload. Needs the right to import on templates, like the upload.
   */
  @Post(':templateId/wizard')
  @HttpCode(200)
  @UseInterceptors(UploadInterceptor)
  async runWizard(
    @Auth() auth: AuthContext, @Param('templateId') templateId: string, @Upload() file: UploadedFile | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response,
  ): Promise<unknown> {
    if (!/^TPL-[A-Z0-9_-]{2,40}$/.test(templateId)) throw problems.notFound('This template does not exist.');
    const mode = typeof body === 'object' && body !== null ? (body as { mode?: unknown }).mode : undefined;
    if (mode === 'file') {
      const { buffer, fileName } = await this.wizard.file(auth, templateId, file, body);
      res.setHeader('Content-Type', XLSX_MIME);
      res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return new StreamableFile(buffer);
    }
    return this.wizard.analyse(auth, templateId, file, body);
  }

  @ExportAction({ category: 'templates' })
  @Get(':templateId/download')
  async download(
    @Auth() auth: AuthContext, @Param('templateId') templateId: string, @Query() q: Record<string, unknown>, @Req() req: Request, @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    if (!/^TPL-[A-Z0-9_-]{2,40}$/.test(templateId)) throw problems.notFound('This template does not exist.');
    const { buffer, fileName } = await this.templates.download(auth, templateId, auth.ip ?? req.ip ?? null, q);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(buffer);
  }
}

/** Uploaded batches: stage a filled template, review the diff, send it into the normal flow, decide its rows (tag templates). */
@Controller('import-batches')
export class ImportBatchesController {
  constructor(
    private readonly imports: ImportService,
    private readonly idem: IdempotencyService,
    private readonly locks: SiteLocksService,
  ) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.imports.list(auth, q);
  }

  /** N-038: the size and row limits a template upload is checked against, so the dialog can show them before the file is chosen. */
  @Get('limits')
  limits() {
    return { max_bytes: importMaxBytes(), max_rows: importMaxRows() };
  }

  @Post()
  @HttpCode(202)
  @UseInterceptors(UploadInterceptor)
  async upload(
    @Auth() auth: AuthContext, @Upload() file: UploadedFile | undefined, @Body() body: unknown, @Req() req: Request & { id?: string },
    @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response,
  ) {
    const fp = { sha: file ? createHash('sha256').update(file.buffer).digest('hex') : null, body };
    const dto = await this.idem.run(auth.user.id, 'uploadImportBatch', key, fp, () => this.imports.upload(auth, file, body, req.id));
    res.setHeader('ETag', etagHeader(dto.version as number));
    return dto;
  }

  @Get(':id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    // 0083: also an upload of the caller while it is staged in the background (status parsing), then the batch(es) it produced
    const dto = await this.imports.getBatchOrUpload(auth, id);
    res.setHeader('ETag', etagHeader(dto.version as number));
    return dto;
  }

  /** P4 (0365): the refused rows of the batch as an .xlsx to correct and upload again; the reasons are on the sheet "Errors". */
  @Get(':id/error-report')
  async errorReport(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { buffer, fileName } = await this.imports.errorReport(auth, id);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${fileName.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(buffer);
  }

  @Get(':id/rows')
  rows(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.imports.listRows(auth, id, q);
  }

  /** Contract 0.15.4 (migration 0085): the status of every site of the batch (of the file, for a Master file), with its warnings and data gaps. */
  @Get(':id/sites')
  async sites(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    const b = await this.imports.getBatch(auth, id);
    return this.locks.statusPage({ kind: 'batch', id, groupId: (b.group_id as string | null) ?? null }, q);
  }

  @Post(':id/submit')
  @HttpCode(200)
  async submit(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Res({ passthrough: true }) res: Response) {
    const dto = await this.imports.submit(auth, id, ifMatch);
    return accepted(res, dto);
  }

  /** FR-9 (migration 1098): undo an applied register batch — the declared door of the contract (0.7.0), with a step-up; the loop of the one import pipeline closes. */
  @Post(':id/undo')
  @HttpCode(200)
  async undo(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response,
  ) {
    const dto = await this.idem.run(auth.user.id, `undoImportBatch:${id}`, key, body, () => this.imports.revert(auth, id, ifMatch, body));
    return accepted(res, dto);
  }

  @Post(':id/decisions')
  @HttpCode(200)
  async decide(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response,
  ) {
    const dto = await this.idem.run(auth.user.id, `decideImportBatch:${id}`, key, body, () => this.imports.decide(auth, id, ifMatch, body));
    return accepted(res, dto);
  }
}
