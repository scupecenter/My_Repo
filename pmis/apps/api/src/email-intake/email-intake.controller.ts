import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Req, Res, UploadedFile as Upload, UseInterceptors } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth, Public } from '../auth/decorators';
import { RateLimiter } from '../auth/rate-limiter';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import type { UploadedFile } from '../templates/upload.interceptor';
import { UploadInterceptor } from '../templates/upload.interceptor';
import { EmailIntakeService, EmailInboxSettingsDto } from '../intake/intake.service';

const PER_MINUTE = 30;

/** Contract `settings` (C5-7, migration 10520): email as an inbox source — the gateway door, the setting, the log and the preview. */
@Controller()
export class EmailIntakeController {
  constructor(private readonly svc: EmailIntakeService, private readonly limiter: RateLimiter) {}

  /**
   * The mail gateway of the dedicated intake mailbox posts each forwarded mail with its spreadsheet attachment here
   * (multipart: the fields plus one `file`). Public on purpose (the caller is the gateway, not a signed-in user; it
   * authenticates with the shared token of mail.email_in and the sender must be on the intake allowlist). Rate limited
   * per address like the other public doors. Disabled by default; the database checks everything again.
   */
  @Public()
  @Post('import-intake/email-in')
  @HttpCode(200)
  @UseInterceptors(UploadInterceptor)
  async receive(@Req() req: Request, @Body() body: unknown, @Upload() file: UploadedFile | undefined) {
    const wait = await this.limiter.hit(`email-inbox:${req.ip ?? 'unknown'}`, PER_MINUTE);
    if (wait) throw problems.rateLimited(wait);
    return this.svc.receive(body, file);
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
