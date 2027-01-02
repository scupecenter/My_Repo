import { ExportAction } from '../security/export-lock';
import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { downloadHeaders } from '../documents/naming';
import { ZipService } from '../documents/zip.service';
import { LibraryMenuService } from './library.service';
import { FORM_CSP } from './render';

/** W5 (contract 0.15.70, migration 0151): Library > Forms and Archive, Settings > Documents > Form templates and Archive. The database checks the rights. */
@Controller()
export class LibraryMenuController {
  constructor(
    private readonly lib: LibraryMenuService,
    private readonly zip: ZipService,
  ) {}

  @Get('library/forms')
  forms(@Query() q: Record<string, unknown>) {
    return this.lib.forms(q);
  }

  @Post('library/forms/:id/preview')
  @HttpCode(200)
  preview(@Param('id') id: string, @Body() body: unknown) {
    return this.lib.preview(id, body);
  }

  /** One generate door (routes net-zero at 3260): no action generates one
   * document (201); {action:"readiness",site_ids} answers per site whether
   * the form may be generated now and why not (nothing written, 200);
   * {action:"bulk",site_ids,remarks} generates for 1-100 sites (200). */
  @Post('library/forms/:id/generate')
  @HttpCode(201)
  generate(@Param('id') id: string, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const b = (body ?? {}) as Record<string, unknown>;
    if (b.action === 'readiness') { res.status(200); return this.lib.readiness(id, { site_ids: b.site_ids }); }
    if (b.action === 'bulk') { res.status(200); return this.lib.generateBulk(id, { site_ids: b.site_ids, ...(b.remarks !== undefined ? { remarks: b.remarks } : {}) }); }
    return this.lib.generate(id, body);
  }

  @ExportAction({ category: 'generated_documents', exceptQuery: { name: 'purpose', values: ['view'] } })
  @Get('library/generated/:id/download')
  async download(@Param('id') id: string, @Query('purpose') purpose: string | undefined, @Query('format') format: string | undefined, @Res({ passthrough: true }) res: Response) {
    const r = await this.lib.downloadAs(id, purpose, format);
    downloadHeaders(res, { name: r.name, contentType: r.contentType, inline: !(purpose === 'download' || purpose === undefined) });
    res.setHeader('Content-Security-Policy', FORM_CSP);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    return typeof r.body === 'string' ? r.body : new StreamableFile(r.body);
  }

  @ExportAction({ category: 'generated_documents' })
  @Post('library/generated/zip')
  @HttpCode(200)
  async zipGenerated(@Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.lib.zipGenerated(body);
    downloadHeaders(res, { name: r.name, contentType: 'application/zip' });
    return new StreamableFile(r.body);
  }

  @Post('library/generated/:id/void')
  @HttpCode(200)
  voidDoc(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.lib.voidDoc(auth, id, body);
  }

  /** ?view=rows answers the archive rows page (routes net-zero at 3260). */
  @Get('library/archive')
  archive(@Query() q: Record<string, unknown>) {
    if (q.view === 'rows') { const { view: _view, ...rest } = q; return this.lib.rows(rest); }
    return this.lib.archive(q);
  }

  @ExportAction()
  @Post('library/archive/zip')
  @HttpCode(202)
  async startZip(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    const ids = await this.lib.zipFileIds(body);
    return this.zip.start(auth, { file_ids: ids, include_superseded: true, naming: 'archive' }, key, (go) => {
      // after the response is sent the request transaction has committed: the worker can see the job
      res.once('finish', go);
    });
  }

  @Get('library/form-templates')
  templates() {
    return this.lib.templates();
  }

  /** multipart/form-data: the HTML file in `file` (3 MB at most), the other fields as text, `bindings` as JSON text. */
  @Post('library/form-templates')
  @HttpCode(201)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 3_000_000, files: 1, fields: 18, parts: 20, fieldSize: 20_000 } }))
  saveTemplate(@UploadedFile() file: { buffer: Buffer; originalname: string } | undefined, @Body() body: Record<string, unknown> | undefined) {
    return this.lib.saveTemplateUpload(file, body);
  }

  @Get('library/form-templates/:id/html')
  templateHtml(@Param('id') id: string) {
    return this.lib.templateHtml(id);
  }

  @Post('library/form-templates/:id/approve')
  @HttpCode(200)
  approve(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.lib.approveTemplate(auth, id, body);
  }

  @Post('library/form-templates/:id/retire')
  @HttpCode(200)
  retire(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.lib.retireTemplate(auth, id, body);
  }

}
