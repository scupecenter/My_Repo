import { Body, Controller, Get, Headers, HttpCode, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { downloadHeaders } from '../documents/naming';
import { ExportAction } from '../security/export-lock';
import { ReportContactsService, type UploadedBlob } from './report-contacts.service';

const fileUpload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 + 1024, files: 1, fields: 8, parts: 10 } });

/** m166 (migration 1873): reports to company contacts. See docs/plans/specs/m166-reports-to-company-contacts.md. */
@Controller()
export class ReportContactsController {
  constructor(private readonly svc: ReportContactsService) {}

  @Get('settings/report-contacts')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/report-contacts')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('reports/company-contacts/options')
  options(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.svc.options(auth, q);
  }

  @Post('reports/company-contacts/preview')
  @HttpCode(200)
  @UseInterceptors(fileUpload())
  preview(@Auth() auth: AuthContext, @Body() body: unknown, @UploadedFile() file?: UploadedBlob) {
    return this.svc.preview(auth, body, file);
  }

  @Post('reports/company-contacts/send')
  @HttpCode(200)
  @ExportAction()
  @UseInterceptors(fileUpload())
  send(@Auth() auth: AuthContext, @Body() body: unknown, @UploadedFile() file?: UploadedBlob) {
    return this.svc.send(auth, body, file);
  }

  @Post('reports/company-contacts/preview-file')
  @HttpCode(200)
  @ExportAction()
  async previewFile(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const f = await this.svc.previewFile(auth, body);
    // P-L25: only a PDF opens inline (type from the file's bytes, allowlisted); a workbook downloads. The response is sandboxed and never sniffed.
    downloadHeaders(res, { name: f.filename, contentType: f.mime, inline: f.mime === 'application/pdf', cacheControl: 'no-store' });
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    return new StreamableFile(f.buffer);
  }
}
