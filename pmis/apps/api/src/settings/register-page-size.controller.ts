import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { RegisterPageSizeService } from './register-page-size.service';

/** The page size of the register record lists (contract tag `settings`, 0.15.4070). */
@Controller()
export class RegisterPageSizeController {
  constructor(private readonly svc: RegisterPageSizeService) {}

  @Get('settings/register-page-size')
  async get(@Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/register-page-size')
  async put(@Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
