import { ExportAction } from '../security/export-lock';
import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Query, Res, UploadedFile, UseInterceptors, Patch } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { DocumentsService, HARD_MAX_BYTES } from './documents.service';
import { LibraryService } from './library.service';
import { ZipService } from './zip.service';

const upload = () => FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: HARD_MAX_BYTES, files: 1, fields: 10, parts: 12 } });
type Uploaded = { buffer: Buffer; originalname: string } | undefined;

@Controller()
export class DocumentsController {
  constructor(
    private readonly docs: DocumentsService,
    private readonly zip: ZipService,
  ) {}

  @Get('tasks/:id/slots')
  async slots(@Auth() auth: AuthContext, @Param('id') id: string) {
    return { items: await this.docs.slotsOf(auth, id) };
  }

  @Post('tasks/:id/slots')
  @HttpCode(201)
  addSlot(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.docs.addSlot(auth, id, body);
  }

  @Post('tasks/:id/slots/suggest')
  @HttpCode(200)
  suggest(@Auth() auth: AuthContext, @Param('id') id: string, @Body() body: unknown) {
    return this.docs.suggest(auth, id, body);
  }

  @Post('tasks/:id/slots/:slotId/files')
  @HttpCode(201)
  @UseInterceptors(upload())
  uploadFile(@Auth() auth: AuthContext, @Param('id') id: string, @Param('slotId') slotId: string, @UploadedFile() file: Uploaded, @Body() body: Record<string, unknown> | undefined) {
    return this.docs.upload(auth, id, slotId, file, body);
  }

  @Delete('tasks/:id/slots/:slotId/files/:fileId')
  withdraw(@Auth() auth: AuthContext, @Param('id') id: string, @Param('slotId') slotId: string, @Param('fileId') fileId: string) {
    return this.docs.withdraw(auth, id, slotId, fileId);
  }

  // Q131: the document slots of a register record (keyed on its logical record; the same checks as a task's slots)
  @Get('registers/:key/records/:id/slots')
  recordSlots(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string) {
    return this.docs.recordSlots(auth, key, id);
  }

  @Post('registers/:key/records/:id/slots')
  @HttpCode(201)
  addRecordSlot(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Body() body: unknown) {
    return this.docs.addRecordSlot(auth, key, id, body);
  }

  @Post('registers/:key/records/:id/slots/:slotId/files')
  @HttpCode(201)
  @UseInterceptors(upload())
  uploadRecordFile(
    @Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Param('slotId') slotId: string, @UploadedFile() file: Uploaded,
    @Body() body: Record<string, unknown> | undefined,
  ) {
    return this.docs.uploadRecord(auth, key, id, slotId, file, body);
  }

  @Delete('registers/:key/records/:id/slots/:slotId/files/:fileId')
  withdrawRecordFile(@Auth() auth: AuthContext, @Param('key') key: string, @Param('id') id: string, @Param('slotId') slotId: string, @Param('fileId') fileId: string) {
    return this.docs.withdrawRecord(auth, key, id, slotId, fileId);
  }

  // photo fields of the Daily Plan and of Status Updates (0473)
  @Get('photo-slots/daily-plan')
  dailyPlanPhotos(@Query('region_id') region: string, @Query('date') date: string) {
    return this.docs.dailyPlanPhotos(region, date);
  }

  @Post('photo-slots/daily-plan/files')
  @HttpCode(201)
  @UseInterceptors(upload())
  uploadDailyPlanPhoto(@UploadedFile() file: Uploaded, @Body() body: Record<string, unknown> | undefined) {
    return this.docs.uploadDailyPlanPhoto(file, body);
  }

  @Delete('photo-slots/daily-plan/:slotId/files/:fileId')
  withdrawDailyPlanPhoto(@Param('slotId') slotId: string, @Param('fileId') fileId: string) {
    return this.docs.withdrawPhoto('daily_plan', slotId, fileId);
  }

  @Get('photo-slots/status-update')
  statusUpdatePhotos(@Query('update_id') id: string) {
    return this.docs.statusUpdatePhotos(id);
  }

  @Post('photo-slots/status-update/files')
  @HttpCode(201)
  @UseInterceptors(upload())
  uploadStatusUpdatePhoto(@UploadedFile() file: Uploaded, @Body() body: Record<string, unknown> | undefined) {
    return this.docs.uploadStatusUpdatePhoto(file, body);
  }

  @Delete('photo-slots/status-update/:slotId/files/:fileId')
  withdrawStatusUpdatePhoto(@Param('slotId') slotId: string, @Param('fileId') fileId: string) {
    return this.docs.withdrawPhoto('status_update', slotId, fileId);
  }

  @Get('documents')
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.docs.list(auth, q);
  }

  @ExportAction({ category: 'uploaded_files' })
  @Get('files/:id/download')
  async download(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.docs.download(auth, id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }

  /** A short signed download link for one file (file protection item 9); creation needs the download right. */
  @Post('files/:id/download-link')
  @HttpCode(201)
  async downloadLink(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.docs.createDownloadLink(auth, id);
  }

  /** Redeems a signed download link; the token (HMAC + expiry + recorded nonce) is the authority, no session. */
  @Public()
  @Get('files/download')
  async downloadByLink(@Query('token') token: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.docs.downloadByLink(token ?? '');
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }

  @ExportAction()
  @Post('exports/zip')
  @HttpCode(202)
  startZip(@Auth() auth: AuthContext, @Body() body: unknown, @Headers('idempotency-key') key: string | undefined, @Res({ passthrough: true }) res: Response) {
    return this.zip.start(auth, body, key, (go) => {
      // after the response is sent the request transaction has committed: the worker can see the job
      res.once('finish', go);
    });
  }

  @ExportAction()
  @Get('exports/zip/:id/download')
  async downloadZip(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.zip.download(auth, id);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }

  @Get('jobs/:id')
  job(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.zip.job(auth, id);
  }
}

@Controller('document-library')
export class LibraryController {
  constructor(
    private readonly lib: LibraryService,
    private readonly docs: DocumentsService,
  ) {}

  @Get()
  list(@Auth() auth: AuthContext, @Query() q: Record<string, unknown>) {
    return this.lib.list(auth, q);
  }

  @Post()
  @HttpCode(201)
  async create(@Auth() auth: AuthContext, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.lib.create(auth, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r.body;
  }

  @Get(':id')
  async get(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    const r = await this.lib.get(auth, id);
    res.setHeader('ETag', etagHeader(r.version));
    return r.body;
  }

  @Patch(':id')
  async update(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.lib.update(auth, id, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r.body;
  }

  @Post(':id/publish')
  @HttpCode(200)
  publish(@Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown) {
    return this.lib.publish(auth, id, ifMatch, body);
  }

  @Get(':id/versions')
  versions(@Auth() auth: AuthContext, @Param('id') id: string) {
    return this.lib.versions(auth, id);
  }

  @Get(':id/blank-form')
  async blank(@Auth() auth: AuthContext, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    // The blank form's gate is the Documents download right (downloadBlank enforces it again
    // and audits), checked before the id is looked up so ids cannot be enumerated. Library
    // read is not required: a slot offers the blank form to download-right holders. No
    // swallowed library read here — a failure must never pass silently.
    await this.docs.downloadRegions();
    const fileId = await this.docs.blankFormId(id);
    const r = await this.docs.download(auth, fileId);
    for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
    return r.file;
  }

  @Post(':id/blank-form')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 21 * 1024 * 1024, files: 1, fields: 5, parts: 7 } }))
  async attachBlank(
    @Auth() auth: AuthContext, @Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @UploadedFile() file: Uploaded,
    @Body() body: Record<string, unknown> | undefined, @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.lib.attachBlankForm(auth, id, ifMatch, file, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r.body;
  }
}
