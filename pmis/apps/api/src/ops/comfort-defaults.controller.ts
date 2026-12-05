import { Body, Controller, Get, Headers, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import type { AuthContext } from '../auth/auth.types';
import { Auth } from '../auth/decorators';
import { etagHeader } from '../common/etag';
import { ComfortDefaultsDto, ComfortDefaultsService } from './comfort-defaults.service';

/** Contract `settings` (migration 1622): GET and PUT /settings/comfort-defaults, the admin default of the comfort switches. */
@Controller('settings/comfort-defaults')
export class ComfortDefaultsController {
  constructor(private readonly svc: ComfortDefaultsService) {}

  @Get()
  async get(@Res({ passthrough: true }) res: Response): Promise<ComfortDefaultsDto> {
    const r = await this.svc.get();
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }

  @Put()
  async set(@Auth() auth: AuthContext, @Headers('if-match') ifMatch: string | undefined, @Body() body: unknown, @Res({ passthrough: true }) res: Response): Promise<ComfortDefaultsDto> {
    const r = await this.svc.set(auth, ifMatch, body);
    res.setHeader('ETag', etagHeader(r.version));
    return r;
  }
}
