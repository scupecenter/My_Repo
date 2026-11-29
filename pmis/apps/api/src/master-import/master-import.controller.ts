import { ExportAction } from '../security/export-lock';
import { Body, Controller, Get, Headers, HttpCode, Param, Patch, Post, Put, Query, Req, Res, StreamableFile, UploadedFile as Upload, UseInterceptors } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { XLSX_MIME } from '../templates/templates.service';
import { UploadInterceptor, type UploadedFile } from '../templates/upload.interceptor';
import { SiteLocksService } from '../sites/site-locks.service';
import { MappingService } from './mapping.service';
import { MasterImportService } from './master-import.service';

const safeName = (n: string): string => n.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'file.xlsx';

/** Q1 / Q211: the admin-only legacy Master import and the parallel-run comparison report (tag templates). */
@Controller('master-import')
export class MasterImportController {
  constructor(private readonly mi: MasterImportService, private readonly locks: SiteLocksService) {}

  @Get('runs')
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.mi.listRuns(auth, q);
  }

  @Post('runs')
  @HttpCode(201)
  @UseInterceptors(UploadInterceptor)
  async upload(@Auth() auth: AuthContext, @Upload() file: UploadedFile | undefined, @Req() req: Request & { id?: string }, @Res({ passthrough: true }) res: Response) {
    const { accepted, ...dto } = await this.mi.upload(auth, file, req.id);
    // 0083: a big Master is compared in the background: 202 with the run in status staging and its progress
    if (accepted) res.status(202);
    res.setHeader('ETag', etagHeader(dto.version as number));
    return dto;
  }

  @Get('runs/:id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const dto = await this.mi.getRun(auth, id);
    res.setHeader('ETag', etagHeader(dto.version as number));
    return dto;
  }

  /** Contract 0.15.4 (migration 0085): the status of every site of the file, with its warnings and data gaps (gaps=only: the incomplete sites). */
  @Get('runs/:id/sites')
  async sites(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    const run = await this.mi.getRun(auth, id);
    return this.locks.statusPage({ kind: 'run', id, groupId: (run.group_id as string | null) ?? null }, q);
  }

  @Get('runs/:id/diffs')
  diffs(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>) {
    return this.mi.listDiffs(auth, id, q);
  }

  @Post('runs/:id/apply')
  @HttpCode(200)
  async apply(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const { accepted, ...dto } = await this.mi.apply(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(dto.version as number));
    // 0075: some batches are sent in the background (progress in `progress`): 202 Accepted. 0086: or the whole apply of a big file (status applying)
    if (accepted) res.status(202);
    return dto;
  }

  @ExportAction()
  @Get('runs/:id/export')
  async export(@Auth() auth: AuthContext, @Param('id') id: string, @Query() q: Record<string, unknown>, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { buffer, name } = await this.mi.exportReport(auth, id, q);
    res.setHeader('Content-Type', XLSX_MIME);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName(name)}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(buffer);
  }

  @ExportAction({ category: 'uploaded_files' })
  @Get('runs/:id/file')
  async file(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const { file, name } = await this.mi.downloadFile(auth, id);
    res.setHeader('Content-Disposition', `attachment; filename="${safeName(name)}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return file;
  }

  @Patch('diffs/:id')
  resolve(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.mi.resolve(auth, id, body);
  }
}

/** Q207: the template mapping screen; Q8 / Q10: the import aliases (tag templates). */
@Controller()
export class TemplateMappingController {
  constructor(private readonly mapping: MappingService) {}

  @Get('template-mapping')
  get(@Auth() auth: AuthContext) {
    return this.mapping.get(auth);
  }

  @Post('template-mapping')
  @HttpCode(200)
  save(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mapping.save(auth, body);
  }

  @Get('import-aliases')
  aliases(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.mapping.aliases(auth, q);
  }

  @Put('import-aliases')
  saveAlias(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mapping.saveAlias(auth, body);
  }

  @Get('import-header-aliases')
  headerAliases(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.mapping.headerAliases(auth, q);
  }

  @Put('import-header-aliases')
  saveHeaderAlias(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mapping.saveHeaderAlias(auth, body);
  }

  @Get('import-intake')
  intakeQueue(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.mapping.intakeQueue(auth, q);
  }

  @Get('import-intake/duplicates')
  intakeDuplicates(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.mapping.intakeDuplicates(auth, q);
  }

  @Post('import-intake/stage')
  @HttpCode(200)
  intakeStage(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mapping.intakeStage(auth, body);
  }

  /** DI-7: a spreadsheet as the form field "file" (?dry=1 shows the plan only), classified by the rules of Settings, Imports and put in the review queue. */
  @Post('import-intake/inbox')
  @HttpCode(200)
  @UseInterceptors(UploadInterceptor)
  intakeInbox(@Auth() auth: AuthContext, @Upload() file: UploadedFile | undefined, @Query() q: Record<string, unknown>) {
    return this.mapping.intakeInbox(auth, file, q.dry === '1' || q.dry === 'true', typeof q.batch === 'string' ? q.batch.trim() || undefined : undefined);
  }

  @Post('import-intake/decide')
  @HttpCode(200)
  intakeDecide(@Auth() auth: AuthContext, @Body() body: unknown) {
    return this.mapping.intakeDecide(auth, body);
  }
}
