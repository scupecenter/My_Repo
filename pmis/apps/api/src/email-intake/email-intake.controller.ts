import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Req, Res, UploadedFile as Upload, UseGuards, UseInterceptors } from '@nestjs/common';
import { readFile, unlink } from 'node:fs/promises';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { EmailIntakePreGuard, EmailIntakeUploadInterceptor, type StagedUpload } from './email-intake.guard';
import { EmailIntakeService, EmailInboxSettingsDto } from '../intake/intake.service';

/** Contract `settings` (C5-7, migration 10520): email as an inbox source — the gateway door, the setting, the log and the preview. */
@Controller()
export class EmailIntakeController {
  constructor(private readonly svc: EmailIntakeService) {}

  /**
   * The mail gateway of the dedicated intake mailbox posts each forwarded mail with its spreadsheet attachment here
   * (multipart: the fields plus one `file`). Public on purpose (the caller is the gateway, not a signed-in user; it
   * authenticates with the shared token of mail.email_in and the sender must be on the intake allowlist). Rate limited
   * per address like the other public doors. Disabled by default; the database checks everything again.
   */
  @Public()
  @Post('import-intake/email-in')
  @HttpCode(200)
  // Verified before the file is read (Strix 2026-12-18): the guard rate-limits and caps the
  // declared size before multer runs, and the interceptor streams to a temp file, not memory.
  // The bytes enter memory only after the gateway token and sender allowlist pass.
  @UseGuards(EmailIntakePreGuard)
  @UseInterceptors(EmailIntakeUploadInterceptor)
  async receive(@Req() _req: Request, @Body() body: unknown, @Upload() file: StagedUpload | undefined) {
    try {
      return await this.svc.receive(body, file && {
        originalname: file.originalname, size: file.size,
        load: () => readFile(file.path),
      });
    } finally {
      if (file) await unlink(file.path).catch((err: unknown) => { console.warn('[p1] swallowed error in email-intake.controller.ts:', err instanceof Error ? err.name : 'unknown'); return undefined; });
    }
  }

  @Get('settings/imports/email-inbox')
  async getSettings(@Res({ passthrough: true }) res: Response): Promise<EmailInboxSettingsDto> {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/imports/email-inbox')
  async setSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<EmailInboxSettingsDto> {
    const r = await this.svc.setSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('import-intake/email/log')
  log(@Query('result') result: string | undefined, @Query('sender') sender: string | undefined, @Query('limit') limit?: string) {
    const n = limit === undefined ? undefined : Number.parseInt(limit, 10);
    return this.svc.log(result, sender, Number.isFinite(n) ? n : undefined);
  }

  @Get('import-intake/email/previews/:id')
  preview(@Param('id') id: string) {
    return this.svc.preview(id);
  }

  @Post('import-intake/email/previews/:id/sheet')
  chooseSheet(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.chooseSheet(id, body);
  }

  @Post('import-intake/email/previews/:id/stage')
  stagePreview(@Param('id') id: string, @Body() body: unknown) {
    return this.svc.stagePreview(id, body);
  }
}
