import { Body, Controller, Get, Headers, HttpCode, Param, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { etagHeader } from '../common/etag';
import { ShowIfService } from './show-if.service';

type Json = Record<string, unknown>;

/** UX-4 (contract 0.15.1004): the display-only show-if rules of the Site Master columns (by order) and the site custom fields (by id). The database decides who may write. */
@Controller('show-if')
export class ShowIfController {
  constructor(private readonly svc: ShowIfService) {}

  private tag(res: Response, r: Json): Json {
    if (typeof r.version === 'number') res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get()
  rules() {
    return this.svc.rules();
  }

  @Put('master/:ord')
  @HttpCode(200)
  async setMaster(@Param('ord') ord: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.svc.setMaster(ord, ifMatch, body));
  }

  @Put('custom/:id')
  @HttpCode(200)
  async setCustom(@Param('id') id: string, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<Json> {
    return this.tag(res, await this.svc.setCustom(id, ifMatch, body));
  }
}
