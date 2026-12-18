import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import { etagHeader } from '../common/etag';
import { SCREENSHOT_MAX_BYTES, SupportTicketsService } from './support-tickets.service';

/** Support tickets (contract tag `support`, 0.15.3400, migration 3400). */
@Controller()
export class SupportTicketsController {
  constructor(private readonly svc: SupportTicketsService) {}

  @Get('settings/support-tickets-module')
  async getModule(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getModule();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/support-tickets-module')
  async putModule(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putModule(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  // Authenticated (Strix 2026-12-18): no @Public here, so the global SessionGuard
  // (APP_GUARD in app.module) runs before this upload interceptor; the screenshot is
  // read only for a signed-in user, capped at SCREENSHOT_MAX_BYTES.
  @Post('support-tickets')
  @HttpCode(201)
  @UseInterceptors(FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: SCREENSHOT_MAX_BYTES + 1, files: 1, fields: 6, parts: 8 } }))
  submit(@Body() body: Record<string, unknown>, @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined) {
    return this.svc.submit({ ...body }, file);
  }

  @Get('support-tickets')
  list(@Query() q: Record<string, unknown>) {
    return this.svc.list({ ...q });
  }

  @Get('support-tickets/:id')
  get(@Param('id') id: string) {
    return this.svc.get(id);
  }

  @Put('support-tickets/:id')
  async set(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = (await this.svc.set(id, ifMatch, body)) as { version: number };
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
