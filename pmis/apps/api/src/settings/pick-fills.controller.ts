import { Body, Controller, Get, Headers, Param, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { PickFillsService } from './pick-fills.service';

/** Fill on pick (contract tag `settings`, migration 8013). */
@Controller()
export class PickFillsController {
  constructor(private readonly svc: PickFillsService) {}

  @Get('settings/pick-fills')
  async get(@Auth() auth: AuthContext, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.get(auth);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put('settings/pick-fills')
  async put(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response) {
    const r = await this.svc.put(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Get('registers/:key/pick-fill/:field')
  values(@Auth() auth: AuthContext, @Param('key') key: string, @Param('field') field: string, @Query() q: Record<string, unknown>) {
    return this.svc.values(auth, key, field, q);
  }
}
