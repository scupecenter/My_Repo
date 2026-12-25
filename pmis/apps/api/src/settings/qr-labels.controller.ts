import { Body, Controller, Get, Headers, HttpCode, Param, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { problems } from '../common/problem';
import { uuidSchema } from '../common/zod';
import { QrLabelsService } from '../qr/qr-labels.service';

/** QR labels (Master item 178, migration 999685): off by default, token never grants access. */
@Controller()
export class QrLabelsController {
  constructor(private readonly svc: QrLabelsService) {}

  @Get('qr-labels')
  view() {
    return this.svc.publicView();
  }

  @Get('settings/qr-labels')
  async getSettings(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.getSettings();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/qr-labels')
  async putSettings(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined,
    @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.putSettings(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Post('qr-labels/ensure')
  @HttpCode(200)
  ensure(@Body() body: unknown) {
    return this.svc.ensure(body);
  }

  @Post('qr-labels/print-batch')
  @HttpCode(200)
  printBatch(@Body() body: unknown) {
    return this.svc.printBatch(body);
  }

  @Post('qr-labels/resolve')
  @HttpCode(200)
  resolve(@Body() body: unknown) {
    return this.svc.resolve(body);
  }

  @Post('qr-labels/:id/rotate')
  @HttpCode(200)
  rotate(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.rotate(id, body);
  }

  @Post('qr-labels/:id/revoke')
  @HttpCode(200)
  revoke(@Param('id') id: string, @Body() body: unknown) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.revoke(id, body);
  }

  @Get('qr-labels/:id/scans')
  scans(@Param('id') id: string) {
    if (!uuidSchema.safeParse(id).success) throw problems.notFound();
    return this.svc.scans(id);
  }
}
